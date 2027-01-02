/**
 * action 层：conversation-manage。叶子层 —— action 之间只通过 `get().xxx()` 互相调用，
 * 内部助手一律从 ctx 拿，internals 不会反过来依赖它。
 */
import { emptyDraftSettings } from '../state';
import type { AgentChatMessage } from "@fizz/workspace/message-types";
import { applyEvent, isBlankPart } from "@fizz/agent-kit/shared/lib/parts";
import { errorMessage, nextLocalId } from "@fizz/agent-kit/shared/lib/stores/shared";
import { saveActiveWorkspaceId, saveActiveConversationId, saveQueue } from "../storage";
import { localSessionOf, updateLocalSession } from '../session-index';
import type { ConvInternals } from "../internals/context";
import type { ConversationTargetInput } from '@fizz/workspace';
import type { ConversationSlice, DraftAcpState, ScopedSettings } from "../types";
import { activeTabKey } from '@fizz/agent-kit/shared/lib/panel-store';
import { draftAcpPermissionMode } from '@fizz/agent-kit/shared/lib/permission';

/**
 * 会话建好之后下发档位（模式 / 思考档）的时限。
 *
 * 这是「锦上添花」的一步：agent 不回包时宁可第一轮按默认档跑，也不能把整条新建链路
 * 吊死 —— `runRound` 一直等 `newConversation` 返回，草稿标签的 `creating` 就永远清不掉，
 * 之后每次点发送都会被静默拦下（表现为「发不出去，只能刷新」）。
 */
const ACP_CONFIG_APPLY_TIMEOUT_MS = 20_000;

/** 到点就当「没改成」：超时不抛错，agent 保持它自己的默认档。 */
function withSoftTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    (timer as unknown as { unref?: () => void }).unref?.();
    void promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(null);
      },
    );
  });
}

/** 幂等 POST 不写入第二次请求的配置；模型与其他选择统一通过条件 PATCH 对账。 */
function retrySettings(saved: ConversationTargetInput, wanted: ConversationTargetInput): ConversationTargetInput {
  const patch: ConversationTargetInput = {};
  if (saved.configId !== wanted.configId || saved.modelId !== wanted.modelId) {
    patch.configId = wanted.configId ?? null;
    patch.modelId = wanted.modelId ?? null;
  }
  const ids = wanted.mcpServerIds ?? [];
  if (ids.length !== (saved.mcpServerIds?.length ?? 0) || ids.some((id, i) => id !== saved.mcpServerIds?.[i])) {
    patch.mcpServerIds = ids;
  }
  if (saved.browserSettings?.enabled !== wanted.browserSettings?.enabled ||
      saved.browserSettings?.channel !== wanted.browserSettings?.channel) {
    patch.browserSettings = wanted.browserSettings ?? null;
  }
  if (!!saved.collaborationEnabled !== !!wanted.collaborationEnabled) patch.collaborationEnabled = !!wanted.collaborationEnabled;
  if (saved.backend === 'acp') {
    const mode = wanted.acpPermissionMode ?? 'confirm';
    if ((saved.acpPermissionMode ?? 'confirm') !== mode) patch.acpPermissionMode = mode;
  } else {
    if (saved.reasoningEffort !== wanted.reasoningEffort) patch.reasoningEffort = wanted.reasoningEffort ?? null;
    if (saved.contextWindow !== wanted.contextWindow) patch.contextWindow = wanted.contextWindow ?? null;
  }
  return patch;
}

/** 仅同步 POST 在途时发生的编辑；null 和空数组也代表明确选择。 */
function changedSettings(before: ScopedSettings, after: ScopedSettings): ConversationTargetInput {
  const { chatTarget, acpOverrides: _acp, ...fields } = after;
  const patch: ConversationTargetInput = Object.fromEntries(
    Object.entries(fields).filter(([key, value]) => before[key as keyof ScopedSettings] !== value),
  );
  if (chatTarget !== before.chatTarget) {
    patch.backend = chatTarget?.backend ?? null;
    patch.configId = chatTarget?.configId ?? null;
    patch.modelId = chatTarget?.modelId ?? null;
  }
  return patch;
}

export function createConversationManageActions(
  ctx: ConvInternals,
): Pick<
  ConversationSlice,
  | "selectWorkspace"
  | "newConversation"
  | "deleteConversation"
  | "clearConversation"
  | "applySubagentSettlement"
  | "applySubagentEvent"
  | "compactConversation"
  | "deleteMessage"
  | "deleteMessagesFrom"
  | "resendMessage"
> {
  const { set, get, api, readSlice, writeSlice, dropSlice, preferredTarget, guardTarget, removeMessages, resolveConvId, isFocus } = ctx;

  const pendingCreates = new Set<string>();
  return {
    selectWorkspace: (workspaceId, openNewest = true) => {
      // `null` = 不选项目（界面上的临时状态，见接口注释）：落盘一个 null，
      // 下次启动回到「没选」而不是被拽回第一个项目
      set({ activeWorkspaceId: workspaceId });
      saveActiveWorkspaceId(workspaceId);
      // 这里只同步壳层焦点。工作区是否允许 ACP 由 selectDraftWorkspace 按会话判断。
      if (!openNewest) return;
      const newest = get().conversations.find(
        (c) => c.workspaceId === workspaceId,
      );
      get().openConversation(newest?.id ?? null);
    },
    newConversation: async (workspaceId, title, target, done, draftTabKey, options) => {
      /**
       * `done` 只调一次（成功 / 失败都要调，见接口注释）。`settle` 收成幂等：早退的几条
       * 分支都从同一个出口走，漏一条就等于「转圈永远不停」。
       */
      let settled = false;
      const settle = (conversationId: string | null): string | null => {
        if (!settled) {
          settled = true;
          done?.(conversationId);
        }
        return conversationId;
      };
      const api = get().getApi();
      if (!api) return settle(null);
      /**
       * `wid` 必须落在一个真实项目上：**没选项目就不建会话**（服务端也会以 400 拒）。
       * 「不选项目」只是输入框上的临时状态，不再是能落库的归属 —— 先提示用户选一个。
       */
      const sourceDraft = draftTabKey ? localSessionOf(get(), draftTabKey) : undefined;
      if (draftTabKey && !sourceDraft) return settle(null);
      const wid = workspaceId ?? (sourceDraft ? sourceDraft.workspaceId : get().activeWorkspaceId);
      if (!wid) {
        get().setError("先选择一个项目：会话必须归属某个项目");
        return settle(null);
      }
      /**
       * 目录不在了就别建：服务端 `POST /api/conversations` 也有同一道校验（那才是真拦），
       * 但它的错误要等一个往返才回来；这里先拦一道，让**所有入口**（侧栏「新建会话」按钮 /
       * 命令面板 / 快捷键 / 空白页写回）都在同一处拿到同一句人话。
       * 标记是服务端巡检的结论（见 `AgentWorkspace.dirMissing`），可能慢半拍 —— 所以别把它
       * 当成唯一防线。
       */
      const ws = wid ? get().workspaces.find((w) => w.id === wid) : undefined;
      if (ws?.dirMissing) {
        get().setError(
          `工作区目录不存在：${ws.path}（可能已被删除或移动），无法新建会话`,
        );
        return settle(null);
      }
      const localId = sourceDraft?.sessionId;
      if (localId && pendingCreates.has(localId)) return settle(null);
      if (sourceDraft?.persistence === 'persisted') return settle(sourceDraft.sessionId);
      const transition = (persistence: 'creating' | 'persisted' | 'local') => {
        if (!draftTabKey || !localId || get().getApi() !== api) return;
        set((state) => {
          const session = localSessionOf(state, draftTabKey);
          if (session?.sessionId !== localId || session.persistence === persistence) return state;
          return updateLocalSession(state, { ...session, persistence });
        });
      };
      if (localId) pendingCreates.add(localId);
      let persisted = false;
      try {
        transition('creating');
        const clean = title?.trim();
        // 草稿页（新任务页）上选好的 MCP / 浏览器偏好 / 思考强度都是**待定选择**：
        // 跟着会话一起落库，否则用户白选。
        // `target` 里已显式带了 mcpServerIds 时以它为准（调用方更清楚）。
        const draftSettings = sourceDraft?.settings ?? emptyDraftSettings();
        const sourceConversationId = resolveConvId(undefined);
        const sourceWorkspaceId = get().activeWorkspaceId;
        const initialAcp = sourceDraft?.acp ?? null;
        const mcpServerIds = target?.mcpServerIds ?? draftSettings.mcpServerIds;
        const browserSettings = draftSettings.browserSettings;
        const collaborationEnabled = draftSettings.collaborationEnabled === true;
        const reasoningEffort = draftSettings.reasoningEffort;
        const contextWindow = target?.backend === 'builtin' ? draftSettings.contextWindow : null;
        /**
         * 新任务页选好的「权限答复」档：**随创建请求一起落库**（服务端建会话时就认它）。
         *
         * 不能等建完再 PATCH：这一轮马上就发，权限请求一到服务端就是现取会话上的档 ——
         * 补发的那次请求只要晚一点，第一轮就按缺省的「逐次询问」答了（用户明明选了放行）。
         * 还没懒探出草稿槽时也沿用该 Agent 上次的选择，不能让首帧直接发送漏掉权限。
         */
        const acpPermissionMode =
          target?.backend === "acp" && target.configId
            ? draftAcpPermissionMode(target.configId, initialAcp)
            : null;
        const initialSettings = {
          ...(target ?? {}),
          ...(mcpServerIds.length ? { mcpServerIds } : {}),
          ...(browserSettings ? { browserSettings } : {}),
          ...(collaborationEnabled ? { collaborationEnabled: true } : {}),
          ...(reasoningEffort ? { reasoningEffort } : {}),
          ...(contextWindow != null ? { contextWindow } : {}),
          ...(acpPermissionMode ? { acpPermissionMode } : {}),
        };
        const { recoveryVersion, ...created } = await api.createConversation({
          ...initialSettings,
          ...(localId ? { id: localId } : {}),
          workspaceId: wid,
          ...(clean ? { title: clean } : {}),
        });
        /**
         * 并进清单时要**带上刚下发的选择**（模型 / 思考强度 / MCP / 浏览器偏好）。
         *
         * 视图的现场是从清单项派生的（`scopedSettingsOf`），清单项缺这几项就等于「刚建
         * 好的会话没选模型」—— 第一轮会被 `guardTarget` 拦成「请先在输入框上方选择模型」。
         * 服务端返回的 `created` 一般带着它们，但那是另一端的实现细节；这里按**我刚发出去
         * 的那份**补齐，不赌它回显。
         */
        if (get().getApi() !== api) return settle(null);
        // 复用时先对账，再发布绑定。失败保留本地选择，下一次用原 UUID 重试；
        // 来源标签已关闭则不能拿过期快照修改服务端。请求期间新增的编辑由下方循环补发。
        let reconciled: Record<string, unknown> = {};
        if (recoveryVersion && localId && draftTabKey) {
          if (get().sessionIdsByTab[draftTabKey] !== localId) return settle(null);
          const patch = retrySettings(created, initialSettings);
          if (Object.keys(patch).length) {
            const result = await api.setConversationTarget(created.id, patch, recoveryVersion);
            if (get().getApi() !== api) return settle(null);
            // 只覆盖本次更改的字段，保留 WS 已推送的新状态。服务端可能过滤失效 MCP 或省略默认值。
            const authoritative = result?.conversation;
            reconciled = Object.fromEntries(Object.entries(patch).map(([key, value]) => [
              key, authoritative ? authoritative[key as keyof typeof authoritative] : value ?? undefined,
            ]));
          }
        }
        persisted = true;
        const createdWithSettings = { ...initialSettings, ...created, ...reconciled };
        // 刚创建的会话没有历史，空现场已经就绪。先建立现场再暴露到清单 / 标签，
        // 否则标签对齐会把它当成首次打开的旧会话，发送前就亮骨架并重启 ACP 回放。
        writeSlice(created.id, (s) => s);
        set(({ conversations }) => {
          // WS 可能先于创建响应抵达。保留已推送的位置和字段，只补齐缺少的创建信息。
          const existing = conversations.find((c) => c.id === created.id);
          if (!existing) return { conversations: [createdWithSettings, ...conversations] };
          return {
            conversations: conversations.map((c) =>
              c === existing ? { ...createdWithSettings, ...c, ...reconciled } : c,
            ),
          };
        });
        /**
         * 会话已经落库、清单里可见，先通知调用方。发送入口仍需等档位下发和进程检测，
         * 由它保留草稿的发送中状态，直到首条消息就绪或准备失败。
         */
        transition('persisted');
        settle(created.id);
        // 常规配置和 ACP 共用一个对账循环。每次 await 后重读最新选择，不能把
        // 下发期间发生的编辑当作已经发送。ACP 每次只发一项，避免发送过期的后续选项。
        let applied = sourceDraft;
        let appliedAcp: Partial<DraftAcpState> = {};
        let binding = { backend: createdWithSettings.backend, configId: createdWithSettings.configId, modelId: createdWithSettings.modelId };
        for (;;) {
          if (get().getApi() !== api) return settle(null);
          const latest = draftTabKey ? localSessionOf(get(), draftTabKey) : undefined;
          if (draftTabKey && (!latest || latest.sessionId !== localId)) break;
          if (latest && applied && latest !== applied) {
            const patch = changedSettings(applied.settings, latest.settings);
            if (latest.acp?.permissionMode !== applied.acp?.permissionMode) {
              patch.acpPermissionMode = latest.acp?.permissionMode ?? null;
            }
            applied = latest;
            if (Object.keys(patch).length) {
              const result = await api.setConversationTarget(created.id, patch);
              if (get().getApi() !== api) return settle(null);
              const values = Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v ?? undefined]));
              set((s) => ({ conversations: s.conversations.map((c) => c.id === created.id
                ? { ...c, ...values, ...result?.conversation } : c) }));
              if ('backend' in patch) {
                binding = { backend: patch.backend ?? undefined, configId: patch.configId ?? undefined, modelId: patch.modelId ?? undefined };
                appliedAcp = {};
              }
              continue;
            }
          }
          const draft = latest ? latest.acp : initialAcp;
          if (!draft || binding.backend !== 'acp' || draft.agentId !== binding.configId ||
              (draft.modelId && binding.modelId && draft.modelId !== binding.modelId)) break;
          if (draft.mode && draft.mode !== appliedAcp.mode) {
            appliedAcp.mode = draft.mode;
            await withSoftTimeout(get().setAcpAgentMode(draft.agentId, created.id, draft.mode), ACP_CONFIG_APPLY_TIMEOUT_MS);
            continue;
          }
          if (draft.thought && draft.thought !== appliedAcp.thought) {
            appliedAcp.thought = draft.thought;
            await withSoftTimeout(get().setAcpThoughtLevel(draft.agentId, created.id, draft.thought), ACP_CONFIG_APPLY_TIMEOUT_MS);
            continue;
          }
          const option = Object.entries(draft.optionValues ?? {}).find(([key, value]) => appliedAcp.optionValues?.[key] !== value);
          if (!option) break;
          const [key, value] = option;
          appliedAcp.optionValues = { ...appliedAcp.optionValues, [key]: value };
          await withSoftTimeout(get().setAcpConfigOption(draft.agentId, created.id, key, value), ACP_CONFIG_APPLY_TIMEOUT_MS);
        }
        // 页面切换放到所有异步准备之后：否则新会话会先以空列表露出，档位设置结束后才出现
        // 乐观用户消息，造成消息区闪一下。等待期间用户若切走，迟到结果只并入清单、不抢焦点。
        if (
          options?.activate !== false &&
          resolveConvId(undefined) === sourceConversationId &&
          get().activeWorkspaceId === sourceWorkspaceId &&
          (!draftTabKey || activeTabKey() === draftTabKey)
        ) {
          set({
            activeWorkspaceId: created.workspaceId,
            activeConversationId: created.id,
          });
          saveActiveWorkspaceId(created.workspaceId);
          saveActiveConversationId(created.id);
        }
        return settle(created.id);
      } catch (err) {
        if (get().getApi() === api) get().setError(errorMessage(err));
        return settle(null);
      } finally {
        if (!persisted) transition('local');
        if (localId) pendingCreates.delete(localId);
      }
    },
    deleteConversation: async (id) => {
      const api = get().getApi();
      if (!api) return { ok: false, nextId: null };
      try {
        const rest = await api.deleteConversation(id);
        set({ conversations: rest });
        // 本地现场与队列一并清掉（不论删的是不是当前会话）
        dropSlice(id);
        saveQueue(id, []);
        if (!isFocus(id))
          return { ok: true, nextId: null };
        const wsId = get().conversations.find((c) => c.id === id)?.workspaceId;
        const next = wsId
          ? (rest.find((c) => c.workspaceId === wsId)?.id ?? null)
          : null;
        get().openConversation(next);
        return { ok: true, nextId: next };
      } catch (err) {
        get().setError(errorMessage(err));
        return { ok: false, nextId: null };
      }
    },
    clearConversation: async (id) => {
      const api = get().getApi();
      if (!api) return;
      try {
        set({ conversations: await api.clearConversation(id) });
        if (get().slices[id]) writeSlice(id, (s) => ({
          ...s, messages: [], historyCursor: null, historyStart: 0, historyTotal: 0, historyEndId: null,
        }));
      } catch (err) {
        get().setError(errorMessage(err));
      }
    },
    applySubagentSettlement: (event) => {
      const hasDelegation = (m: AgentChatMessage): boolean =>
        m.parts.some(
          (p) => p.type === "tool-call" && p.toolCallId === event.toolCallId && p.delegation !== undefined,
        );
      if (!readSlice(event.conversationId).messages.some(hasDelegation)) return;
      writeSlice(event.conversationId, (s) => ({
        ...s,
        messages: s.messages.map((m) =>
          hasDelegation(m)
            ? {
                ...m,
                parts: applyEvent(m.parts, {
                  type: "subagent-end",
                  toolCallId: event.toolCallId,
                  status: event.status,
                  ...(event.taskId ? { taskId: event.taskId } : {}),
                  ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
                  ...(event.result !== undefined ? { result: event.result } : {}),
                }),
              }
            : m,
        ),
      }));
    },
    applySubagentEvent: (event) => {
      const hasDelegation = (m: AgentChatMessage): boolean =>
        m.parts.some(
          (p) => p.type === "tool-call" && p.toolCallId === event.toolCallId && p.delegation !== undefined,
        );
      if (!readSlice(event.conversationId).messages.some(hasDelegation)) return;
      writeSlice(event.conversationId, (s) => ({
        ...s,
        messages: s.messages.map((m) =>
          hasDelegation(m)
            ? {
                ...m,
                parts: applyEvent(m.parts, {
                  type: "subagent-event",
                  toolCallId: event.toolCallId,
                  event: event.event,
                }),
              }
            : m,
        ),
      }));
    },
    compactConversation: async (scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) return;
      // 这一会话正在回复 / 跑任务：压缩会读写同一份历史，等它结束再说
      if (readSlice(conversationId).streaming || get().runningConversations[conversationId])
        return;
      const api = get().getApi();
      if (!api) return;

      // 占位消息由客户端定 id、服务端沿用：收尾拉权威历史时不会重挂载
      const assistantId = nextLocalId("a");
      const placeholder: AgentChatMessage = {
        id: assistantId,
        role: "assistant",
        createdAt: Date.now(),
        parts: [],
      };
      /**
       * 压缩也挂上 `request`（id 留空）：压缩期间发送钮显示停止，`stopConversation`
       * 靠它 abort 这条流（否则只能干等摘要跑完，用户报的「压缩时停不下来」）。
       */
      const controller = new AbortController();
      writeSlice(conversationId, (s) => ({
        ...s,
        messages: [...s.messages, placeholder],
        streaming: true,
        request: { id: "", controller, assistantId },
      }));
      let compactionError: string | null = null;
      let completed = false;
      try {
        await api.streamCompact(conversationId, assistantId, (frame) => {
          const event = frame.type === "event" ? frame.event : undefined;
          if (!event) return;
          if (event.type === "error") {
            // 错误只在流结束后交给全局 toast（见下面 `setError`），不折进占位消息
            compactionError = event.message;
            return;
          }
          if (event.type === "compaction-end") completed = true;
          writeSlice(conversationId, (s) => ({
            ...s,
            messages: s.messages.map((m) =>
              m.id === assistantId
                ? {
                    ...m,
                    parts: applyEvent(m.parts, event),
                    // context-usage 是唯一不由 applyEvent 处理的帧（见 run-loop 的
                    // handleFrame）：手动压缩没有步骤边界，必须在这里亲手写上圆环快照
                    ...(event.type === "context-usage"
                      ? {
                          contextUsage: {
                            used: event.used,
                            size: event.size,
                            ...(event.base !== undefined ? { base: event.base } : {}),
                          },
                        }
                      : {}),
                  }
                : m,
            ),
          }));
        }, controller.signal);
      } catch (err) {
        // 用户点了停止（abort 了这条流）：不是压缩失败，不弹错误提示
        if (!controller.signal.aborted) compactionError = errorMessage(err);
      } finally {
        // 停止后可能已经开了新一轮：只收自己那一份现场，别把新轮的 streaming 关掉
        writeSlice(conversationId, (s) =>
          s.request?.controller === controller ? { ...s, streaming: false, request: null } : s,
        );
        await get().reloadConversation(conversationId);
        /**
         * 压缩失败 / 中止时服务端没有这条占位消息：增量合并（`appendHistory`）在服务端
         * 无新增消息时会把本地列表原样返回，空占位会一直挂在消息列表最下面（之前那条
         * 「⚠️ 未能压缩上下文，已保留原始历史。」就是这么留下来的）。这里显式摘掉它。
         */
        if (!completed) {
          writeSlice(conversationId, (s) => ({
            ...s,
            messages: s.messages.filter(
              (m) => m.id !== assistantId || m.parts.some((part) => !isBlankPart(part)),
            ),
          }));
        }
      }
      // 失败原因在权威历史刷新后交给全局 toast，不再留在消息列表里。
      if (compactionError) get().setError(compactionError);
    },
    deleteMessage: async (messageId, scope) => {
      // 分屏时删的是**本标签**那条会话里的消息，不是焦点会话的
      const conversationId = resolveConvId(scope);
      if (!conversationId) return;
      const slice = readSlice(conversationId);
      // 这个会话自己正在跑就不许删（别的会话在跑不妨碍）——删除会动服务端消息，与流式写冲突
      if (slice.streaming || get().runningConversations[conversationId]) return;
      // 已经有一个删除在飞：两个删除的「删完回拉」会互相盖。界面上也点了（消息区不收点击），
      // 这里是兜底（多面板 / 快捷键等别的入口）
      if (slice.deleting) return;
      // 不在列表里（历史重拉 / 刚被删过）：别拿野 id 去删
      if (!slice.messages.some((m) => m.id === messageId)) return;
      await removeMessages(conversationId, messageId, "single");
    },
    deleteMessagesFrom: async (messageId, scope) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) return;
      const slice = readSlice(conversationId);
      // 这个会话自己正在跑就不许删（别的会话在跑不妨碍）——删除会动服务端消息，与流式写冲突
      if (slice.streaming || get().runningConversations[conversationId]) return;
      if (slice.deleting) return;
      // 本地先确认这条还在（历史重拉 / 刚被删过时不拿野 id 去打服务端）
      if (!slice.messages.some((m) => m.id === messageId)) return;
      await removeMessages(conversationId, messageId, "from");
    },
    resendMessage: async (messageId, text, files, onStarted, scope) => {
      /**
       * 编辑重发是「本标签那条会话」上的操作：截断与重发都必须落在它上面 —— 分屏时
       * 按活跃会话走会把焦点会话的历史切掉。
       */
      const conversationId = resolveConvId(scope);
      /**
       * ⚠️ 编辑重发是**先删历史、再发**：目标失效（没选模型 / 配置被删 / 模型下架）时
       * 必须在删之前拦下 —— 否则用户既发不出去、又平白丢了那段历史，比「草稿被吃掉」
       * 严重得多。`guardTarget` 正好就是这个判据，这里问得比 `runRound` 更早；
       * 校验的是**本会话**的目标（分屏时焦点会话的目标与本会话无关）。
       *
       * 剩下的失败点（服务端 400 / 连不上）仍落在删之后：编辑重发本来就有「以这条为
       * 起点重来」的语义，那种情况靠 `send` 回传 `false` 让输入框把草稿还回去。
       */
      if (!guardTarget(get().scopedSettingsOf(conversationId).chatTarget))
        return false;
      // 已经有一个删除在飞（另一个入口刚点的）：别在它上面再叠一次「删 + 发」——
      // 那样两条回拉会互相盖，历史可能停在错的那一份
      if (readSlice(conversationId).deleting) return false;
      /**
       * 这一轮还在跑：`deleteMessagesFrom` 会**静默早退**（它自己有守卫），随后 `send`
       * 看到「在跑」就把它塞进队列 —— 结果是「历史没截断、消息排进了队」，和点这颗钮
       * 的意思（从这里重新开始）完全两样。按钮在跑着时本来就隐藏，这里是兜底：
       * 明确返回 `false`，让输入框把草稿与编辑态原样还给用户。
       */
      if (readSlice(conversationId).streaming || (conversationId && get().runningConversations[conversationId]))
        return false;
      await get().deleteMessagesFrom(messageId, conversationId);
      return get().send(text, files, onStarted, conversationId);
    },

  };
}
