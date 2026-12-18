/**
 * action 层：targets。叶子层 —— action 之间只通过 `get().xxx()` 互相调用，
 * 内部助手一律从 ctx 拿，internals 不会反过来依赖它。
 *
 * ## 这四项只有一份真源：会话清单项
 *
 * 模型 / 思考强度 / MCP / 浏览器偏好都落在会话清单那条上（`persist*` 一律「先乐观改
 * 清单项、再发请求」），`scopedSettingsOf` 只是把清单项拆成 composer 要的形状。全局只
 * 剩草稿页（还没有会话时）那一份 `draftSettings`。
 *
 * `scope` 约定（全 store 统一）：
 * - 不传 → 旧行为，作用于 `activeConversationId`；
 * - `null` → 明确「新对话页」，只写 `draftSettings`，不落任何会话；
 * - 会话 id → 作用于那个会话（乐观改写它的清单项 + 落盘）。
 *
 * 写错的代价是用户报过的那个 bug：分屏时在 B 标签选模型，A（焦点）会话的待发目标
 * 被一起改掉，两个 composer 的 pill 同步变。
 */
import {
  DEFAULT_BROWSER_SETTINGS,
  type BrowserSettings,
} from "@fizz/contracts";
import { DEFAULT_CONTEXT_WINDOW, resolveContextWindow } from "@fizz/contracts/types";
import { rememberTarget } from "@fizz/agent-kit/shared/lib/last-target";
import { saveAcpPermissionMode } from "@fizz/agent-kit/shared/lib/permission";
import type { ConvInternals } from "../internals/context";
import type { ConversationSlice } from "../types";

export function createTargetsActions(
  ctx: ConvInternals,
): Pick<
  ConversationSlice,
  "setReasoningEffort" | "setContextWindow" | "setChatTarget" | "setDraftAcpMode" | "setDraftAcpThought" | "setDraftAcpOption" | "setDraftAcpPermissionMode" | "clearDraftAcp" | "setMcpServerIds" | "setBrowserSettings" | "setCollaborationEnabled"
> {
  const { probeDraftAcp, draftAcpOf, scopedSettingsOf, writeDraftSettings, writeDraftAcp, resolveConvId, persistTarget, persistReasoningEffort, persistContextWindow, persistMcp, persistBrowserSettings, persistCollaborationEnabled } = ctx;

  /**
   * 浏览器偏好的合并基线：草稿页用草稿里那份，会话用该会话落盘的配置。
   *
   * 调用方只给要改的那一项（如只翻总开关），这里补上其余字段再整体落库 ——
   * 服务端的 target 契约是整体对象语义，缺字段会被当成"清空"。
   */
  const browserBase = (conversationId: string | null, draftTabKey?: string): BrowserSettings =>
    scopedSettingsOf(conversationId, draftTabKey).browserSettings ?? DEFAULT_BROWSER_SETTINGS;

  return {
    setReasoningEffort: (effort, scope, draftTabKey) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) {
        writeDraftSettings({ reasoningEffort: effort }, draftTabKey);
        return;
      }
      persistReasoningEffort(conversationId, effort);
    },
    setContextWindow: (contextWindow, scope, draftTabKey) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) {
        if (scopedSettingsOf(null, draftTabKey).chatTarget?.backend !== "builtin") return;
        writeDraftSettings({ contextWindow }, draftTabKey);
        return;
      }
      persistContextWindow(conversationId, contextWindow);

      /**
       * 会话配置是「下一轮生效」的那一份；若这一轮还在跑，再发一条请求改 run 上的活值
       * —— `runAgent` 每步现取，下一个工具步骤边界就按新窗口判断压缩（与权限档同款上行）。
       * 按 scope 解析出的会话找 requestId，分屏时不会串到另一个标签的 run。
       */
      const requestId = ctx.readSlice(conversationId).request?.id;
      const api = ctx.get().getApi();
      if (!requestId || !api) return;
      const conversation = ctx.get().conversations.find((c) => c.id === conversationId);
      if (conversation?.backend === "acp") return;
      /**
       * `null`（恢复模型上限）原样透传：由服务端按本轮模型的上限解析，客户端未必拿到
       * 服务端的环境变量兜底值，自己猜一个数字反而会偏离上限。
       */
      // 幂等：run 已结束 / ACP = `{ updated: false }`，静默即可
      void api.setChatContextWindow(requestId, contextWindow).catch(() => undefined);
    },
    setChatTarget: (target, scope, draftTabKey) => {
      /**
       * 选中即记「上次用的模型」：用户在下拉里点一下就算数，**不必真的发出去**。
       * 以前只在一轮开跑时记，于是「选完模型 → 关页面 / 切标签 / 刷新」后再开新会话
       * 又得重选一遍（用户报的就是这个）。记的是同一份 localStorage 偏好，与
       * `run-loop` 里的兜底写入互不影响。
       */
      rememberTarget(target);
      const conversationId = resolveConvId(scope);
      if (!conversationId) {
        const current = scopedSettingsOf(null, draftTabKey);
        const config = target?.backend === "builtin"
          ? ctx.get().models.find((model) => model.id === target.configId)
          : undefined;
        const maximum = target?.backend === "builtin"
          ? resolveContextWindow(
              config?.models,
              target.modelId,
              ctx.get().defaultContextWindow ?? DEFAULT_CONTEXT_WINDOW,
            )
          : undefined;
        const contextWindow =
          current.contextWindow != null && maximum !== undefined && current.contextWindow > maximum
            ? maximum
            : current.contextWindow;
        writeDraftSettings({ chatTarget: target, ...(contextWindow !== current.contextWindow ? { contextWindow } : {}) }, draftTabKey);
      } else {
        // persist* 会先乐观改清单：下拉 / pill 立刻生效，不用等往返
        const existing = ctx.get().conversations.find((conversation) => conversation.id === conversationId);
        const config = target?.backend === "builtin"
          ? ctx.get().models.find((model) => model.id === target.configId)
          : undefined;
        const maximum = target?.backend === "builtin"
          ? resolveContextWindow(
              config?.models,
              target.modelId,
              ctx.get().defaultContextWindow ?? DEFAULT_CONTEXT_WINDOW,
            )
          : undefined;
        const clampedWindow =
          existing?.contextWindow !== undefined && maximum !== undefined && existing.contextWindow > maximum
            ? maximum
            : undefined;
        persistTarget(conversationId, target, clampedWindow);
        // 已有会话直接由 target 接口应用模型并回传能力，不启动无关的草稿探针。
        return;
      }
      /**
       * 新任务页（还没有会话）：切到 ACP 就顺手探一次档位，切回内置 agent 就把草稿清掉。
       * 已有会话时不探 —— 会话自己带着 `acpModes` / `acpThoughtLevel`，再探一次纯属白起
       * 一个进程。
       *
       * 同一个 agent 换模型也要按模型读取能力；仍有效的选择由探针合并保留。
       */
      if (target?.backend === "acp" && target.configId)
        void probeDraftAcp(target.configId, target.modelId, draftTabKey);
      else writeDraftAcp(() => null, draftTabKey);
    },
    setDraftAcpMode: (modeId, draftTabKey) => {
      writeDraftAcp((draft) =>
        draft && !draft.loading && !draft.error &&
          (modeId === null || draft.modes?.available.some((mode) => mode.id === modeId))
          ? { ...draft, mode: modeId } : draft, draftTabKey);
    },
    setDraftAcpThought: (value, draftTabKey) => {
      writeDraftAcp((draft) =>
        draft && !draft.loading && draft.thoughtLevel?.options.some((o) => o.value === value)
          ? { ...draft, thought: value } : draft, draftTabKey);
    },
    setDraftAcpOption: (configId, value, draftTabKey) => {
      writeDraftAcp((draft) => {
        if (!draft) return draft;
        const option = draft.options.find((item) => item.configId === configId);
        if (!option) return draft;
        const valid =
          option.kind === "boolean"
            ? typeof value === "boolean"
            : typeof value === "string" && option.options.some((o) => o.value === value);
        return valid
          ? { ...draft, optionValues: { ...draft.optionValues, [configId]: value } }
          : draft;
      }, draftTabKey);
    },
    setDraftAcpPermissionMode: (mode, draftTabKey) => {
      // 预选（上次用过）的 ACP 目标不会在创建草稿时启动探测，等模式 pill 首次渲染后
      // 才懒探。权限 pill 不依赖探测、会先可点；若用户在模式 pill 的 effect 启动前点击，
      // draftAcp 还是 null，单纯 writeDraftAcp 会静默丢掉这次选择。先启动探测（它在首个
      // await 前同步写入 seed），再写权限档，避免这段首帧窗口吞选择。
      const target = scopedSettingsOf(null, draftTabKey).chatTarget;
      const current = draftAcpOf(draftTabKey);
      const agentId = target?.backend === "acp" ? target.configId : current?.agentId;
      if (agentId) saveAcpPermissionMode(agentId, mode);
      if (
        target?.backend === "acp" &&
        target.configId &&
        current?.agentId !== target.configId
      ) {
        void probeDraftAcp(target.configId, target.modelId, draftTabKey);
      }
      // 与模式 / 思考档不同：这份策略是我们自己的，不依赖探测结果，加载中 / 探测失败也能选。
      writeDraftAcp((draft) => draft ? { ...draft, permissionMode: mode === "allow" ? "allow" : null } : draft, draftTabKey);
    },
    clearDraftAcp: (draftTabKey) => {
      writeDraftAcp(() => null, draftTabKey);
    },
    setMcpServerIds: (ids, scope, draftTabKey) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) {
        writeDraftSettings({ mcpServerIds: ids }, draftTabKey);
        return;
      }
      persistMcp(conversationId, ids);
    },
    setBrowserSettings: (patch, scope, draftTabKey) => {
      const conversationId = resolveConvId(scope);
      const next: BrowserSettings = {
        ...browserBase(conversationId, draftTabKey),
        ...patch,
      };
      if (!conversationId) {
        writeDraftSettings({ browserSettings: next }, draftTabKey);
        return;
      }
      persistBrowserSettings(conversationId, next);
    },
    setCollaborationEnabled: (enabled, scope, draftTabKey) => {
      const conversationId = resolveConvId(scope);
      if (!conversationId) {
        writeDraftSettings({ collaborationEnabled: enabled }, draftTabKey);
        return;
      }
      persistCollaborationEnabled(conversationId, enabled);
    },
  };
}
