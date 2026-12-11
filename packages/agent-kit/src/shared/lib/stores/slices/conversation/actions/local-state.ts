/**
 * action 层：local-state。叶子层 —— action 之间只通过 `get().xxx()` 互相调用，
 * 内部助手一律从 ctx 拿，internals 不会反过来依赖它。
 */
import { clearAllQueues } from "../storage";
import { emptyDraftSettings } from "../state";
import type { ConvInternals } from "../internals/context";
import type { ConversationSlice } from "../types";
import { saveDraftWorkspace } from '@fizz/agent-kit/shared/lib/chat-draft';

export function createLocalStateActions(
  ctx: ConvInternals,
): Pick<
  ConversationSlice,
  "clearAllLocalState"
> {
  const { set, get, clearQueueSyncState } = ctx;

  return {
    clearAllLocalState: () => {
      clearQueueSyncState();
      clearAllQueues();
      for (const draft of Object.values(get().conversationDrafts)) saveDraftWorkspace(draft.storageScope, null);
      // 草稿页那份待定选择（模型 / MCP / 浏览器偏好）也要复位：登出后换个账号进来，
      // 草稿页不该还挂着上一个人选的模型
      // 标签布局仍可能常驻：保留草稿身份，清掉属于旧连接的工作区与待定选择。
      // 若直接丢表，重新登录后仍打开的草稿再也收不到 open 事件，发送会一直早退。
      set((state) => ({
        slices: {}, draftSettings: emptyDraftSettings(), draftAcp: null,
        conversationDrafts: Object.fromEntries(Object.entries(state.conversationDrafts).map(([key, draft]) => [key, {
          ...draft, workspaceId: null, settings: emptyDraftSettings(), acp: null, creating: false,
        }])),
      }));
    },

  };
}
