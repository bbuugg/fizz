/**
 * 基础助手：会话现场的读写、模型目标的校验与记忆、会话参数持久化、队列与服务端同步。
 *
 * 刻意不依赖流式运行时（`run-loop`）—— 这条分层由依赖分析保证，改动时别打破，
 * 否则两者就成环、又只能合回一个文件。
 */
import type {
  AgentBackend,
  AgentChatMessage,
  ConversationQueueOperation,
  AiReasoningEffort,
} from "@fizz/contracts/agent-api";
import type { AiModelEntry, QueuedMessage } from "@fizz/contracts/types";
import { isContainerWorkspace, isRemoteWorkspace } from "@fizz/contracts/types";
import { type BrowserSettings } from "@fizz/contracts";
import { loadLastTarget } from "@fizz/agent-kit/shared/lib/last-target";
import { draftAcpPermissionMode } from "@fizz/agent-kit/shared/lib/permission";
import { pruneAcpOptionValues } from "@fizz/agent-kit/shared/lib/acp-options";
import {
  getCachedAcpCapabilities,
  setCachedAcpCapabilities,
} from "@fizz/agent-kit/shared/lib/acp-capability-cache";
import { errorMessage } from "@fizz/agent-kit/shared/lib/stores/shared";
import type { AcpProbeResult } from "@fizz/acp";
import { emptySlice, SLICE_KEEP } from "../state";
import type { ConvSlice, ScopedSettings, DraftAcpState, AcpDraftScope } from "../types";
import type { ConvDeps } from "./context";
import { saveQueue, saveQueuePaused } from "../storage";
import { itemById } from '@fizz/agent-kit/shared/lib/list-index';

export function createConversationCore(deps: ConvDeps) {
  const { set, get, api } = deps;

  /**
   * 把动作的 `scope` 解析成真正的会话 id。**每一个会话级动作都从这里取 id**。
   *
   * - `undefined` → 活跃会话（旧行为，UI 焦点）；
   * - `null` → 「没有会话」（新对话页 → 建新会话，明确不回落焦点会话）；
   * - 有值 → 就是那条（分屏时视图层传自己标签的 id）。
   *
   * ## 为什么要收口成一个函数
   *
   * 「按活跃会话走」这个隐含默认值曾经散在 20 多个 action 里，分屏（两个标签同时可见）
   * 一上线就集体变成 bug：在非焦点标签发消息 / 换模型 / 删消息全作用到焦点会话上。
   * 现在默认值的解析只在这里——`scripts/check-conversation-scope.mjs` 会拦住
   * `actions/` 里任何一处裸读 `activeConversationId`，新写的动作没法再漏。
   */
  const resolveConvId = (scope: string | null | undefined): string | null =>
    scope === undefined ? get().activeConversationId : scope;

  /** 这条会话是不是**焦点**会话（唯一需要拿「焦点」做判断的地方：全局那份镜像归谁） */
  const isFocus = (conversationId: string | null): boolean =>
    !!conversationId && conversationId === get().activeConversationId;

  const readSlice = (conversationId: string | null): ConvSlice =>
    (conversationId && get().slices[conversationId]) || emptySlice();

  const queueMutationChains = new Map<string, Promise<void>>();
  const pendingQueueOperations = new Map<string, ConversationQueueOperation[]>();
  const queueLocalRevisions = new Map<string, number>();
  const queueRefreshTokens = new Map<string, object>();
  const queueTransitions = new Map<string, Set<object>>();
  const deferredQueueRefresh = new Set<string>();

  /** 登出 / 删除会话同时撤销尚未发送的意图；旧请求返回也不能认领新现场的队列。 */
  const clearQueueSyncState = (conversationId?: string): void => {
    for (const map of [queueMutationChains, pendingQueueOperations, queueLocalRevisions, queueRefreshTokens, queueTransitions, deferredQueueRefresh]) {
      if (conversationId === undefined) map.clear();
      else map.delete(conversationId);
    }
  };

  /**
   * 写某个会话的现场：patch 拿旧现场返回新现场。从 `get()` 的最新值出发计算，
   * 同一帧多次写同会话链式正确。
   */

  const writeSlice = (
    conversationId: string,
    patch: (s: ConvSlice) => ConvSlice,
  ): void => {
    const next = patch(get().slices[conversationId] ?? emptySlice());
    set((state) => ({ slices: { ...state.slices, [conversationId]: next } }));
  };

  /** 整个丢掉一个会话的现场（删除会话 / 断开连接用） */

  const dropSlice = (conversationId: string): void => {
    clearQueueSyncState(conversationId);
    if (!(conversationId in get().slices)) return;
    set((state) => {
      const next = { ...state.slices };
      delete next[conversationId];
      return { slices: next };
    });
  };

  const pruneSlices = (keepId: string | null): void => {
    const entries = Object.entries(get().slices);
    if (entries.length <= SLICE_KEEP) return;
    const keep = new Set<string>();
    if (keepId) keep.add(keepId);
    for (const [id, s] of entries) {
      if (s.streaming || s.preparingSend || s.request || s.recoveryPhase || get().runningConversations[id])
        keep.add(id);
    }
    const rest = entries
      .filter(([id]) => !keep.has(id))
      .sort((a, b) => b[1].touchedAt - a[1].touchedAt);
    for (const [id] of rest.slice(0, Math.max(0, SLICE_KEEP - keep.size)))
      keep.add(id);
    const next: Record<string, ConvSlice> = {};
    for (const [id, s] of entries) if (keep.has(id)) next[id] = s;
    set({ slices: next });
  };

  /** 一份模型配置下可选的模型清单（老数据没有 models 时退回单个 model） */

  const catalogOf = (config: { models: AiModelEntry[] }): string[] =>
    config.models.map((model) => model.id);

  /**
   * 这个目标现在还能不能用：
   * - 内置：配置还在，且 `modelId` 仍在这份配置的模型清单里；
   * - acp：agent 还在（模型值由 agent 自己广告，本地清单里查不到也放行）。
   *
   * 「配置在但记的那个模型下架了」**不算还活着** —— 界面据此显示「选择模型」，
   * 而不是替用户挑一个清单里的别的模型。
   */

  const isTargetAlive = (
    target:
      | { backend: AgentBackend; configId?: string; modelId?: string }
      | null
      | undefined,
  ): boolean => {
    if (!target?.configId) return false;
    const { models, acpAgents } = get();
    if (target.backend === "acp")
      return acpAgents.some((a) => a.id === target.configId);
    const config = models.find((m) => m.id === target.configId);
    if (!config || !target.modelId) return false;
    return catalogOf(config).includes(target.modelId);
  };

  /**
   * 从会话记录里取出「它自己记住的模型」并校验：配置 / ACP agent 被删、模型下架
   * 一律返回 null（界面显示「选择模型」）—— **绝不回退到清单第一个**，
   * 那会让用户看到一个自己从没选过的模型。
   */

  const targetFromConversation = (conversation?: {
    backend?: AgentBackend;
    configId?: string;
    modelId?: string;
  }): { backend: AgentBackend; configId: string; modelId?: string } | null => {
    if (!conversation?.backend || !conversation.configId) return null;
    const target = {
      backend: conversation.backend,
      configId: conversation.configId,
      ...(conversation.modelId ? { modelId: conversation.modelId } : {}),
    };
    return isTargetAlive(target) ? target : null;
  };

  /**
   * 某个会话「自己的现场」：模型 / 思考强度 / MCP / 浏览器偏好。
   *
   * ## 为什么是「派生」，而不是「一份状态」
   *
   * 这四项以前是 store 上的四个裸字段，语义是「焦点会话的现场」——`openConversation`
   * 每开一个会话都按那个会话重写一遍。单标签时没问题（焦点即视图），主区域**分屏**时
   * 两个标签同时可见：非焦点那个的 composer 读的也是这份，于是点一下标签，两个标签的
   * 模型 pill（以及 MCP / 浏览器开关 / 思考强度）就一起变（用户报的 bug）。
   *
   * 现在**没有那份状态了**：会话的现场就是**会话清单项**上的字段 —— `persist*` 一律
   * 「先乐观改清单项、再发请求」，「刚改完还没落地」的中间态因此本来就在清单里，这里
   * 只是把它拆成 composer 要的形状。要写就写清单（`persistTarget` 等），没有第二份。
   *
   * ## 规则
   *
   * - `null`（新对话页）→ `draftSettings`：还没有会话，那份待定选择只活在内存里；
   * - 会话 → 清单项派生；清单里还没有它（刚建出来、清单没刷到）时同样退回草稿 ——
   *   那份选择正是建它用的，第一轮不能因为「清单慢半拍」变成「请先选择模型」。
   */
  const scopedSettingsOf = (conversationId: string | null, draftTabKey?: string): ScopedSettings => {
    const s = get();
    if (!conversationId && draftTabKey) return s.conversationDrafts[draftTabKey]?.settings ?? s.draftSettings;
    const conv = conversationId
      ? itemById(s.conversations, conversationId)
      : undefined;
    if (!conv) return { ...s.draftSettings };
    const slice = s.slices[conv.id];
    const chatTarget = targetFromConversation(slice?.nextAgentTarget ?? conv);
    const draft = slice?.nextAcp;
    const matches = draft && chatTarget?.backend === 'acp' && draft.agentId === chatTarget.configId && draft.modelId === chatTarget.modelId;
    return {
      chatTarget,
      ...(matches && (draft.mode || draft.thought || Object.keys(draft.optionValues).length) ? {
        acpOverrides: {
          ...(draft.mode ? { modeId: draft.mode } : {}),
          ...(draft.thought ? { thoughtLevel: draft.thought } : {}),
          ...(Object.keys(draft.optionValues).length ? { configOptionValues: { ...draft.optionValues } } : {}),
        },
      } : {}),
      reasoningEffort: conv.reasoningEffort ?? null,
      contextWindow: conv.contextWindow ?? null,
      mcpServerIds: conv.mcpServerIds ?? [],
      browserSettings: conv.browserSettings ?? null,
      collaborationEnabled: conv.collaborationEnabled ?? null,
    };
  };

  const writeDraftSettings = (patch: Partial<ScopedSettings>, tabKey?: string): void => {
    set((s) => {
      if (!tabKey) return { draftSettings: { ...s.draftSettings, ...patch } };
      const draft = s.conversationDrafts[tabKey];
      return draft ? { conversationDrafts: { ...s.conversationDrafts, [tabKey]: {
        ...draft, settings: { ...draft.settings, ...patch },
      } } } : s;
    });
  };
  const draftAcpOf = (tabKey?: AcpDraftScope): DraftAcpState | null =>
    typeof tabKey === 'object' ? readSlice(tabKey.conversationId).nextAcp ?? null :
    tabKey ? get().conversationDrafts[tabKey]?.acp ?? null : get().draftAcp;
  const writeDraftAcp = (update: (acp: DraftAcpState | null) => DraftAcpState | null, tabKey?: AcpDraftScope): void => {
    if (typeof tabKey === 'object') {
      writeSlice(tabKey.conversationId, (slice) => ({ ...slice, nextAcp: update(slice.nextAcp ?? null) }));
      return;
    }
    set((s) => {
      if (!tabKey) return { draftAcp: update(s.draftAcp) };
      const draft = s.conversationDrafts[tabKey];
      return draft ? { conversationDrafts: { ...s.conversationDrafts, [tabKey]: {
        ...draft, acp: update(draft.acp),
      } } } : s;
    });
  };

  /**
   * 当前工作区能不能跑 ACP：远端 / 容器型项目不能（要在服务端本机 spawn 进程，
   * 判据与 `ModelSelect` 的下拉、`selectWorkspace` 的清场、服务端建会话的拒绝同一套）。
   */
  const acpDraftAllowed = (workspaceId: string | null): boolean => {
    const workspace = get().workspaces.find(
      (w) => w.id === workspaceId,
    );
    return !isRemoteWorkspace(workspace) && !isContainerWorkspace(workspace);
  };

  /**
   * 新会话（空白页）的预选目标：只认「上次选过 / 用过的那个」（localStorage，
   * 见 `lib/last-target.ts`）。没存过 / 校验不过就**什么都不选**，界面显示「选择模型」。
   *
   * **ACP 也照样预选**（以前刻意排除，理由是「开新页就要起一个进程探档位」）：
   * 用户每次新会话都要把外部 Agent 重新点一遍，代价比一次探测大得多。探测现在挪到
   * **模型选择器的「选项」列真正显示时**（`AcpOptionsPanel` 的懒触发），而且按
   * agent+模型缓存，所以这里只写一个目标、不起任何进程。远端 / 容器型工作区里 ACP
   * 根本不可选，这种工作区下仍然什么都不预选。
   */

  const preferredTarget = (workspaceId = get().activeWorkspaceId): {
    backend: AgentBackend;
    configId: string;
    modelId?: string;
  } | null => {
    const last = loadLastTarget();
    if (!last) return null;
    if (last.backend === "acp" && !acpDraftAllowed(workspaceId)) return null;
    return isTargetAlive(last) ? last : null;
  };

  /**
   * ACP 档位探针的进程内缓存：agentId → 探到的能力（或上次失败的原因）。
   *
   * ## 为什么需要
   *
   * 档位（模式 / 思考档）只有起一次 agent 进程问 `session/new` 才拿得到，一次几秒。
   * 原来只认 `draftAcp` 这一个槽位、且只判「同一个 agent 才复用」，所以**在几个外部
   * Agent 之间来回切每次都要重新转圈几秒**。缓存按 agent + 模型分开存，避免把一个
   * 模型的思考档挂到另一个模型上；切回已经探过的模型时仍然即时命中。
   *
   * ## 边界
   *
   * - **成功的条目永久有效**（本次会话内）：agent 的档位清单来自它自己的命令行参数 /
   *   配置文件，改完本来就得重启它；真要重问有 `reloadModels` 那条路。
   * - **失败的条目有 TTL**：agent 起不来常常是暂时性的（命令刚装上、端口刚腾出来），
   *   永久记住失败会让用户被迫重开整个页面。
   * - **正在飞的条目复用同一个 Promise**：连点两次下拉不会起两个进程。
   * - 不落盘：档位跟进程 / 环境走，跨启动未必还成立。
   */

  const draftAcpCache = new Map<
    string,
    | { ok: true; value: AcpProbeResult }
    | { ok: false; reason: string; at: number }
    | Promise<AcpProbeResult>
  >();
  /** 失败条目多久后允许自动重试（也是用户「再点一次」能触发重探的时间） */

  const DRAFT_ACP_FAIL_TTL_MS = 60_000;

  /**
   * 探一次 ACP agent 的档位（模式 / 思考档）—— 新任务页在**建会话之前**就要把 pill 画出来。
   *
   * 幂等且**跨 agent 缓存**（见 `draftAcpCache`）：探过的 agent 再切回来立刻出数据，
   * 不重新起进程；正在探的复用同一个请求。失败只写 `error`，界面退化成「默认档」，
   * 不挡发送；失败的条目过了 TTL 才会重试。
   */

  const probeDraftAcp = async (agentId: string, modelId?: string, draftTabKey?: AcpDraftScope): Promise<void> => {
    const current = draftAcpOf(draftTabKey);
    const sameAgent = current?.agentId === agentId;
    const same = sameAgent && current.modelId === modelId;
    const key = JSON.stringify([agentId, modelId ?? null]);
    const matches = (draft: typeof current): boolean => draft?.agentId === agentId && draft.modelId === modelId;
    const seed = {
      agentId, ...(modelId ? { modelId } : {}), loading: true, error: null,
      modes: sameAgent ? current.modes : null,
      thoughtLevel: sameAgent ? current.thoughtLevel : null,
      options: sameAgent ? current.options : [],
      mode: sameAgent ? current.mode : null,
      thought: sameAgent ? current.thought : null,
      // 用户改过的其它配置项：换模型重探仍保留（值是否还有效由 fill 里收敛）
      optionValues: sameAgent ? current.optionValues ?? {} : {},
      // 同 Agent 换模型保留草稿选择；新草稿 / 切换 Agent 则读该 Agent 上次选的权限。
      permissionMode: draftAcpPermissionMode(agentId, current),
    };
    /** 只写仍在看这个 agent + 模型的草稿；迟到的旧响应不能覆盖新选择。 */
    const fill = (probe: AcpProbeResult): void => {
      writeDraftAcp((draft) => matches(draft) && draft ? {
        ...draft, loading: false, error: null,
        modes: probe.modes, thoughtLevel: probe.thoughtLevel,
        // 旧服务端可能不返回 options：按「没有其它配置项」处理，别让界面拿到 undefined
        options: probe.options ?? [],
        mode: probe.modes?.available.some((o) => o.id === draft.mode) ? draft.mode : null,
        thought: probe.thoughtLevel?.options.some((o) => o.value === draft.thought) ? draft.thought : null,
        optionValues: pruneAcpOptionValues(probe.options, draft.optionValues),
      } : draft, draftTabKey);
    };
    const fail = (reason: string): void => {
      writeDraftAcp((draft) => matches(draft) && draft ? { ...draft, loading: false, error: reason } : draft, draftTabKey);
    };

    // 已绑定的模型在回复期间直接复用会话能力，不与正在运行的进程争用连接。
    if (typeof draftTabKey === 'object') {
      const conv = itemById(get().conversations, draftTabKey.conversationId);
      const binding = conv?.backend === 'acp' && conv.configId === agentId
        ? { modelId: conv.modelId, modes: conv.acpModes, thoughtLevel: conv.acpThoughtLevel, options: conv.acpOptions }
        : conv?.acpBindings?.find((entry) => entry.agentId === agentId);
      if (binding && binding.modelId === modelId && (binding.modes || binding.thoughtLevel || binding.options)) {
        writeDraftAcp(() => ({ ...seed, loading: false, modes: binding.modes ?? null,
          thoughtLevel: binding.thoughtLevel ?? null, options: binding.options?.options ?? [] }), draftTabKey);
        return;
      }
    }
    const hit = draftAcpCache.get(key);
    if (!same) writeDraftAcp(() => seed, draftTabKey);
    /**
     * 模型清单那次探针（`loadAcpModels` 走 `/capabilities`）顺带拿到的能力：
     * 直接填，不再为「选中同一个 agent」起第二个进程。
     */
    const cached = getCachedAcpCapabilities(agentId, modelId);
    if (cached) {
      draftAcpCache.set(key, { ok: true, value: cached });
      fill(cached);
      return;
    }
    if (hit && !(hit instanceof Promise)) {
      if (hit.ok) {
        fill(hit.value);
        return;
      }
      // 失败缓存还在 TTL 内：不重新起进程，直接把上次的原因摆出来
      if (Date.now() - hit.at < DRAFT_ACP_FAIL_TTL_MS) {
        fail(hit.reason);
        return;
      }
      draftAcpCache.delete(key);
    }
    // 已经在飞 / 槽里已经是这个 agent 的成功结果：不必重探
    if (hit instanceof Promise) {
      // 能力探测可以共用，但每颗草稿都要合并结果，不能只填发起探测的第一颗。
      try { fill(await hit); } catch (err) { fail(errorMessage(err)); }
      return;
    }
    if (same && !current.loading && !current.error) return;

    writeDraftAcp(() => seed, draftTabKey);
    const api = get().getApi();
    if (!api) {
      draftAcpCache.set(key, {
        ok: false,
        reason: "未连接服务端",
        at: Date.now(),
      });
      fail("未连接服务端");
      return;
    }
    /**
     * 把「这次探测」登记进缓存：成功存值、失败存原因 + 时间。同时在飞的 Promise 也占住
     * 槽位 —— 连点两次下拉时第二次直接返回，不重复起进程。
     */
    const run = (async (): Promise<AcpProbeResult> => {
      try {
        const res = await api.probeAcpCapabilities(agentId, modelId);
        draftAcpCache.set(key, { ok: true, value: res });
        // 反向也存一份：下次模型清单加载（或另一颗草稿）可以直接复用
        setCachedAcpCapabilities(agentId, modelId, res);
        return res;
      } catch (err) {
        const reason = errorMessage(err);
        draftAcpCache.set(key, { ok: false, reason, at: Date.now() });
        throw err;
      }
    })();
    draftAcpCache.set(key, run);
    try { fill(await run); } catch (err) { fail(errorMessage(err)); }
  };

  /** 标记某个会话「在跑 / 跑完」：侧栏转圈的唯一真源 */

  const markRunning = (conversationId: string, running: boolean): void => {
    set((state) => {
      if (running === !!state.runningConversations[conversationId])
        return state;
      const next = { ...state.runningConversations };
      if (running) next[conversationId] = true;
      else delete next[conversationId];
      return { runningConversations: next };
    });
  };

  const targetWrites = new Map<string, Promise<unknown>>();
  const targetRequests = new Map<string, symbol>();
  const switchingTargets = new Set<string>();

  /**
   * 把模型选择持久化到会话；ACP 同步回传的能力，并在模型卡内报告失败。
   * 同时同步本地列表项 —— 会话摘要里带着 backend / configId / modelId，打开会话时要用来恢复。
   *
   * **清单先改、请求后发**（乐观）：分屏时非焦点标签的 pill 与「这一轮用哪个模型」都读
   * 清单里这条（`scopedSettingsOf` 派生），等往返回来再改会有一瞬按旧模型发送。
   */
  const persistTarget = (
    conversationId: string,
    target: {
      backend: AgentBackend;
      configId?: string;
      modelId?: string;
    } | null,
    contextWindow?: number,
  ): void => {
    const api = get().getApi();
    if (!api) return;
    // 切 Agent 的握手期间冻结目标；同 Agent 的快速换模型仍走下方串行队列。
    if (switchingTargets.has(conversationId)) return;
    const before = get().conversations.find((conversation) => conversation.id === conversationId);
    // 中间切模可能被跳过，但它乐观收窄的窗口已是最终选择的一部分，必须随最后一笔落盘。
    const nextContextWindow = contextWindow ?? before?.contextWindow;
    const switching = !!before && (before.backend !== target?.backend ||
      (target?.backend === 'acp' && before.configId !== target.configId));
    const slice = readSlice(conversationId);
    if (slice.nextAcp && (target?.backend !== 'acp' || target.configId !== slice.nextAcp.agentId || target.modelId !== slice.nextAcp.modelId)) {
      writeSlice(conversationId, (s) => ({ ...s, nextAcp: null }));
    }
    if (switching && target && (slice.streaming || get().runningConversations[conversationId])) {
      // 保留本轮的 ACP 绑定、审批和历史。下一条消息已有完整目标，服务端在启动时切换。
      writeSlice(conversationId, (s) => ({ ...s, nextAgentTarget: target }));
      return;
    }
    if (slice.nextAgentTarget) {
      writeSlice(conversationId, (s) => ({ ...s, nextAgentTarget: undefined }));
      if (before && before.backend === target?.backend && before.configId === target?.configId &&
          before.modelId === target?.modelId) return;
    }
    const request = Symbol();
    targetRequests.set(conversationId, request);
    if (switching) {
      switchingTargets.add(conversationId);
      writeSlice(conversationId, (slice) => ({ ...slice, preparingSend: true, loadGen: slice.loadGen + 1 }));
    }
    if (target?.backend === 'acp') {
      writeSlice(conversationId, (slice) => ({ ...slice, acpConfigLoading: true, acpConfigError: null }));
    }
    const applyLocal = (): void => {
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === conversationId
            ? {
                ...c,
                backend: target?.backend,
                configId: target?.configId,
                modelId: target?.modelId,
                ...(switching ? { acpModes: undefined, acpThoughtLevel: undefined, acpOptions: undefined, acpSessionId: undefined, acpContextUsage: undefined } : {}),
                ...(contextWindow !== undefined ? { contextWindow } : {}),
              }
            : c,
        ),
      }));
    };
    applyLocal();
    const send = () => {
      /**
       * 排队期间已经被更新的一笔覆盖（用户连点几个模型）→ 直接跳过：不为中间那次选择
       * 白跑一次探测（ACP 要起进程）。第一笔已经在飞、取消不了，但它回来的结果同样会被
       * `targetRequests` 判成过期而丢弃，最终落定的只有用户最后一次选择。
       */
      if (targetRequests.get(conversationId) !== request) return Promise.resolve(null);
      return api.setConversationTarget(
        conversationId,
        target
          ? {
              backend: target.backend,
              configId: target.configId ?? null,
              modelId: target.modelId ?? null,
              ...(nextContextWindow !== undefined ? { contextWindow: nextContextWindow } : {}),
            }
          : { backend: null, configId: null, modelId: null },
      );
    };
    // 同一会话的快速切换串行发出，服务端最终模型必须是用户最后一次选择。
    const previous = targetWrites.get(conversationId);
    const save = previous ? previous.then(send, send) : send();
    targetWrites.set(conversationId, save);
    void save
      .then(async (result) => {
        if (targetRequests.get(conversationId) !== request) return;
        if (result?.conversation) {
          const conversation = result.conversation;
          const { messages, ...summary } = conversation;
          set((state) => ({ conversations: state.conversations.map((c) => c.id === conversationId
            ? { ...c, ...summary, messageCount: messages.length }
            : c) }));
          writeSlice(conversationId, (slice) => slice.streaming || slice.request
            ? slice : { ...slice, messages });
        }
        let snapshot = result?.acpSessionState;
        // 切 Agent 只保存绑定，不激活正式会话。用模型探针补齐右栏，保留绑定中已有的选择。
        const bound = result?.conversation;
        if (switching && !snapshot && bound?.backend === 'acp' && bound.configId && bound.modelId) {
          // 握手已结束，读取选项期间允许继续切模型，不让下一笔写入等待探针。
          switchingTargets.delete(conversationId);
          writeSlice(conversationId, (slice) => ({ ...slice, preparingSend: false }));
          try {
            const probe = getCachedAcpCapabilities(bound.configId, bound.modelId) ??
              await api.probeAcpCapabilities(bound.configId, bound.modelId);
            if (targetRequests.get(conversationId) !== request) return;
            setCachedAcpCapabilities(bound.configId, bound.modelId, probe);
            const binding = bound.acpBindings?.find((item) => item.agentId === bound.configId);
            const restored = binding?.modelId === bound.modelId ? bound : undefined;
            snapshot = {
              modes: restored?.acpModes ?? probe.modes,
              thoughtLevel: restored?.acpThoughtLevel ?? probe.thoughtLevel,
              options: restored?.acpOptions ?? { options: probe.options ?? [] },
            };
          } catch (error) {
            // 目标已经保存成功，探测失败只提示配置错误，不能回滚目标。
            if (targetRequests.get(conversationId) === request) {
              writeSlice(conversationId, (slice) => ({ ...slice, acpConfigError: errorMessage(error) }));
            }
            return;
          }
        }
        if (snapshot) {
          set((state) => ({ conversations: state.conversations.map((c) =>
            c.id === conversationId && c.backend === target?.backend && c.configId === target?.configId && c.modelId === target?.modelId
              ? { ...c, acpModes: snapshot.modes ?? undefined, acpThoughtLevel: snapshot.thoughtLevel ?? undefined,
                  ...(snapshot.options !== undefined ? { acpOptions: snapshot.options ?? undefined } : {}) }
              : c
          ) }));
        }
      })
      .catch((error) => {
        if (targetRequests.get(conversationId) === request && switching && before) {
          set((state) => ({ conversations: state.conversations.map((c) => c.id === conversationId ? before : c) }));
          writeSlice(conversationId, (slice) => ({ ...slice, error: errorMessage(error) }));
        }
        if (targetRequests.get(conversationId) === request && target?.backend === 'acp') {
          writeSlice(conversationId, (slice) => ({ ...slice, acpConfigError: errorMessage(error) }));
        }
      })
      .finally(() => {
        if (targetRequests.get(conversationId) !== request) return;
        targetRequests.delete(conversationId);
        if (switching && switchingTargets.delete(conversationId)) {
          writeSlice(conversationId, (slice) => ({ ...slice, preparingSend: false }));
        }
        if (targetWrites.get(conversationId) === save) targetWrites.delete(conversationId);
        if (get().slices[conversationId]?.acpConfigLoading) {
          writeSlice(conversationId, (slice) => ({ ...slice, acpConfigLoading: false }));
        }
      });
  };

  /** 把会话的思考强度持久化（fire-and-forget，同 persistTarget 的约定） */

  const persistReasoningEffort = (
    conversationId: string,
    effort: AiReasoningEffort | null,
  ): void => {
    const api = get().getApi();
    if (!api) return;
    const applyLocal = (): void => {
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === conversationId
            ? {
                ...c,
                ...(effort
                  ? { reasoningEffort: effort }
                  : { reasoningEffort: undefined }),
              }
            : c,
        ),
      }));
    };
    applyLocal();
    void api
      .setConversationTarget(conversationId, { reasoningEffort: effort })
      .then(applyLocal)
      .catch(() => undefined);
  };

  /** 把本会话上下文窗口覆盖值同步到清单，并与模型切换共用串行写队列。 */
  const persistContextWindow = (
    conversationId: string,
    contextWindow: number | null,
  ): void => {
    const api = get().getApi();
    if (!api) return;
    const applyLocal = (): void => {
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === conversationId
            ? { ...c, contextWindow: contextWindow ?? undefined }
            : c,
        ),
      }));
    };
    applyLocal();
    const send = () => api.setConversationTarget(conversationId, { contextWindow });
    const previous = targetWrites.get(conversationId);
    let write: Promise<unknown>;
    write = (previous ? previous.then(send, send) : send())
      .catch(() => undefined)
      .finally(() => {
        if (targetWrites.get(conversationId) === write) targetWrites.delete(conversationId);
      });
    targetWrites.set(conversationId, write);
  };

  /**
   * 把「这个会话允许用哪些 MCP」持久化（fire-and-forget，与 persistTarget 同一套约定：
   * 失败不打扰，刷新时以服务端为准）。同时同步本地列表项 —— 会话摘要里带着 mcpServerIds，
   * 打开会话时要用来恢复。
   */

  const persistMcp = (conversationId: string, ids: string[]): void => {
    const api = get().getApi();
    if (!api) return;
    const applyLocal = (): void => {
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === conversationId ? { ...c, mcpServerIds: ids } : c,
        ),
      }));
    };
    applyLocal();
    void api
      .setConversationTarget(conversationId, { mcpServerIds: ids })
      .then(applyLocal)
      .catch(() => undefined);
  };

  /**
   * 把「这个会话的浏览器偏好」持久化（fire-and-forget，与 persistMcp 同一套约定：
   * 失败不打扰，刷新时以服务端为准）。同时同步本地列表项 —— 会话摘要里带着
   * `browserSettings`，切换会话 / 刷新后要用来恢复。
   *
   * 始终写**完整对象**（服务端 target 契约是整体语义）。
   */

  const persistBrowserSettings = (
    conversationId: string,
    settings: BrowserSettings,
  ): void => {
    const api = get().getApi();
    if (!api) return;
    const applyLocal = (): void => {
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === conversationId ? { ...c, browserSettings: settings } : c,
        ),
      }));
    };
    applyLocal();
    void api
      .setConversationTarget(conversationId, { browserSettings: settings })
      .then(applyLocal)
      .catch(() => undefined);
  };

  /** 协作开关持久化（与 persistBrowserSettings 同一套：乐观更新本地会话 + fire-and-forget）。 */
  const persistCollaborationEnabled = (conversationId: string, enabled: boolean): void => {
    const api = get().getApi();
    if (!api) return;
    const applyLocal = (): void => {
      set((state) => ({
        conversations: state.conversations.map((c) =>
          c.id === conversationId ? { ...c, collaborationEnabled: enabled } : c,
        ),
      }));
    };
    applyLocal();
    void api
      .setConversationTarget(conversationId, { collaborationEnabled: enabled })
      .then(applyLocal)
      .catch(() => undefined);
  };

  /** 串行提交意图；只有成功确认的前缀才能移除，失败后保留供下一次修改 / 显式派发重试。 */
  const submitQueueOperations = (conversationId: string): Promise<void> => {
    const previous = queueMutationChains.get(conversationId) ?? Promise.resolve();
    const pending = pendingQueueOperations.get(conversationId);
    const write = previous.catch(() => undefined).then(async () => {
      if (!pending?.length || pendingQueueOperations.get(conversationId) !== pending) return;
      const batch = pending.slice();
      const api = get().getApi();
      if (!api) throw new Error("未连接服务端");
      await api.mutateConversationQueue(conversationId, batch);
      if (pendingQueueOperations.get(conversationId) !== pending) return;
      pending.splice(0, batch.length);
      if (!pending.length) pendingQueueOperations.delete(conversationId);
    });
    queueMutationChains.set(conversationId, write);
    const cleanup = (): void => {
      if (queueMutationChains.get(conversationId) === write) queueMutationChains.delete(conversationId);
    };
    // 后台同步失败不弹错；派发入口会等待同一 Promise 并报告失败，不能发送旧需求。
    void write.then(cleanup, cleanup);
    return write;
  };

  const flushQueueWrites = async (conversationId: string): Promise<void> => {
    let write = queueMutationChains.get(conversationId);
    if (!write && pendingQueueOperations.get(conversationId)?.length) write = submitQueueOperations(conversationId);
    while (write) {
      await write;
      const next = queueMutationChains.get(conversationId);
      if (next === write) break;
      write = next;
    }
  };

  /** await 返回调用方前仍可能追加操作；派发必须在同一同步段现查，再调用 API。 */
  const hasPendingQueueWrites = (conversationId: string): boolean =>
    !!pendingQueueOperations.get(conversationId)?.length;

  /** 队列↔插话的 HTTP 应答落地前，不让先到的 WS 回读把同一条消息删空或画成两条。 */
  const beginQueueTransition = (conversationId: string): (() => void) => {
    const locks = queueTransitions.get(conversationId) ?? new Set<object>();
    const lock = {};
    locks.add(lock);
    queueTransitions.set(conversationId, locks);
    if (queueRefreshTokens.has(conversationId)) deferredQueueRefresh.add(conversationId);
    queueRefreshTokens.delete(conversationId);
    return () => {
      if (queueTransitions.get(conversationId) !== locks) return;
      locks.delete(lock);
      if (locks.size) return;
      queueTransitions.delete(conversationId);
      if (deferredQueueRefresh.delete(conversationId)) void refreshConversationQueue(conversationId);
    };
  };

  /** 乐观修改先落缓存，再按会话串行提交；失败的意图不能被 WS 权威快照抹掉。 */

  const syncQueueToServer = (
    conversationId: string,
    items: QueuedMessage[],
    previous: QueuedMessage[] = [],
    extra: ConversationQueueOperation[] = [],
  ): void => {
    const before = new Map(previous.map((item) => [item.id, item]));
    const after = new Map(items.map((item) => [item.id, item]));
    const operations: ConversationQueueOperation[] = [];
    for (const item of previous) {
      if (!after.has(item.id)) operations.push({ type: 'remove', id: item.id });
    }
    for (const item of items) {
      const old = before.get(item.id);
      if (!old) operations.push({ type: 'enqueue', item });
      else if (JSON.stringify(old) !== JSON.stringify(item)) operations.push({ type: 'update', item });
    }
    if (items.map((item) => item.id).join('\0') !== previous.map((item) => item.id).join('\0')) {
      operations.push({ type: 'reorder', ids: items.map((item) => item.id) });
    }
    operations.push(...extra);
    if (operations.length === 0) return;
    const pending = pendingQueueOperations.get(conversationId) ?? [];
    pending.push(...operations);
    pendingQueueOperations.set(conversationId, pending);
    queueLocalRevisions.set(conversationId, (queueLocalRevisions.get(conversationId) ?? 0) + 1);
    void submitQueueOperations(conversationId);
  };

  /** 回读前等本地意图落定；GET 途中又有修改就重读，绝不覆盖未确认的内容 / 顺序 / 暂停。 */
  const refreshConversationQueue = async (conversationId: string): Promise<void> => {
    const api = get().getApi();
    if (!api || !get().slices[conversationId]) return;
    if (queueTransitions.get(conversationId)?.size) {
      deferredQueueRefresh.add(conversationId);
      return;
    }
    const token = {};
    queueRefreshTokens.set(conversationId, token);
    const current = (): boolean => get().getApi() === api &&
      queueRefreshTokens.get(conversationId) === token && !!get().slices[conversationId];
    try {
      while (current()) {
        const revision = queueLocalRevisions.get(conversationId);
        await flushQueueWrites(conversationId);
        if (!current()) return;
        if (revision !== queueLocalRevisions.get(conversationId)) continue;
        const remote = await api.getConversationQueue(conversationId);
        if (!current()) return;
        if (revision !== queueLocalRevisions.get(conversationId)) continue;
        writeSlice(conversationId, (s) => ({
          ...s, queuedMessages: remote.items, queuePaused: remote.paused, queuePausedReason: remote.pausedReason,
        }));
        saveQueue(conversationId, remote.items);
        saveQueuePaused(conversationId, remote.paused);
        return;
      }
    } catch {
      // 离线 / 写入失败保留乐观现场和缓存，不能用旧快照反向覆盖。
    } finally {
      if (queueRefreshTokens.get(conversationId) === token) queueRefreshTokens.delete(conversationId);
    }
  };

  /**
   * 把插话的顺序同步到服务端（**尽力而为**，与 `syncQueueToServer` 同一立场）。
   *
   * 与队列的差别：插话收件箱只活在服务端的活跃 run 上（没有 localStorage 那一层），
   * 所以失败（未连接 / 409 本轮已结束）时**保留本地的乐观顺序**即可 —— 真已经结束的话，
   * 这些插话马上会被 `user-injected` 转正出列，本轮没结束的下一帧也仍以服务端为准对齐。
   * 拖拽是 hover 即改、一次拖动会调很多次，但收件箱很短（几条短文本），不值得做 debounce。
   */

  const syncSteerOrder = (
    conversationId: string,
    items: AgentChatMessage[],
  ): void => {
    const api = get().getApi();
    if (!api) return;
    void api
      .reorderSteers(
        conversationId,
        items.map((m) => m.id),
      )
      .catch(() => {});
  };

  /**
   * 改某个会话的队列：内存 slice + localStorage 缓存 + 服务端**三处一起落**。
   *
   * 顺序是先本地后服务端：本地立即可见（拖拽排序要跟手），服务端是尽力而为的
   * 补写（失败就只留本地缓存，见上面那个 helper 的说明）。
   */

  /**
   * 校验「这一轮要用的目标」还成立。
   *
   * `target` **必须**由调用方按会话给出（`scopedSettingsOf(id).chatTarget`）：store 上
   * 已经没有「当前会话的目标」可退，默认值一旦还留在那儿，分屏时校验的就是焦点会话的
   * 目标 —— 校验错的那条，然后带着错的目标发出去。
   */
  const guardTarget = (
    target: {
      backend: AgentBackend;
      configId?: string;
      modelId?: string;
    } | null,
  ): boolean => {
    if (isTargetAlive(target)) return true;
    /**
     * 悬空的目标顺手清掉，免得它一直挂在草稿页上。
     *
     * 只清草稿那份，且只在**确实是同一个目标**时清（按字段比，不按引用比：
     * `scopedSettingsOf` 每次都返回新对象，引用永远不相等）。会话的死目标不用清 ——
     * 视图读的是派生值，`targetFromConversation` 对它本来就返回 null。
     */
    const draft = get().draftSettings.chatTarget;
    if (
      target &&
      draft &&
      draft.backend === target.backend &&
      draft.configId === target.configId &&
      draft.modelId === target.modelId
    ) {
      set((state) => ({
        draftSettings: { ...state.draftSettings, chatTarget: null },
      }));
    }
    get().setError("请先在输入框上方选择模型（原来的配置或模型可能已被删除）");
    return false;
  };

  /**
   * 真正发起一轮对话（不含「进行中则入队」的判断）：把用户消息 + 空助手消息落本地、
   * 开 SSE、收流。本轮自然收尾后，把队列里的下一条顶上来接着跑。
   *
   * 返回 `true` = 这一轮**真的开跑了**；`false` = 还没发出去就被拦下（没连上 / 没选模型 /
   * 建会话失败）。调用方（`sendQueuedMessage` / `sendSteer`）据此把已经摘掉的条目放回去 ——
   * 拦下的那几种情况本来就同时给了错误提示，再把用户写的内容吃掉就更没道理了。
   */

  const waitConversationsLoaded = (): Promise<void> => {
    if (get().conversationsLoaded) return Promise.resolve();
    return new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        unsubscribe();
        resolve();
      };
      const timer = setTimeout(finish, 15_000);
      const unsubscribe = api.subscribe((state) => {
        if (state.conversationsLoaded) finish();
      });
    });
  };

  /**
   * 打开会话后的历史装载：内置 拉服务端落盘存档 + acp 走 agent 侧 `session/load` 回放。
   * 从 `openConversation` 抽出，便于「加载失败 → 重试」复用同一段逻辑（重试不能再走
   * openConversation 的 id 去重早退）。失败统一写 slice 的 error，由消息列表展示错误 + 重试。
   */

  return {
    resolveConvId,
    isFocus,
    readSlice,
    writeSlice,
    dropSlice,
    pruneSlices,
    catalogOf,
    isTargetAlive,
    targetFromConversation,
    scopedSettingsOf,
    writeDraftSettings,
    draftAcpOf,
    writeDraftAcp,
    preferredTarget,
    draftAcpCache,
    DRAFT_ACP_FAIL_TTL_MS,
    probeDraftAcp,
    markRunning,
    persistTarget,
    persistReasoningEffort,
    persistContextWindow,
    persistMcp,
    persistBrowserSettings,
    persistCollaborationEnabled,
    syncQueueToServer,
    flushQueueWrites,
    hasPendingQueueWrites,
    beginQueueTransition,
    clearQueueSyncState,
    refreshConversationQueue,
    syncSteerOrder,
    guardTarget,
    waitConversationsLoaded,
  };
}
