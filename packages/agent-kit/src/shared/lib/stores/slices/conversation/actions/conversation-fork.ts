/**
 * action 层：conversation-fork。叶子层 —— action 之间只通过 `get().xxx()` 互相调用，
 * 内部助手一律从 ctx 拿，internals 不会反过来依赖它。
 */
import { errorMessage } from "@fizz/agent-kit/shared/lib/stores/shared";
import type { ConvInternals } from "../internals/context";
import type { ConversationSlice } from "../types";

export function createConversationForkActions(
  ctx: ConvInternals,
): Pick<
  ConversationSlice,
  "forkConversation"
> {
  const { set, get, readSlice, resolveConvId } = ctx;
  const forkingIds = new Set<string>();

  return {
    /**
     * 会话分叉（「从此签出」）：fork **`scope` 那条会话**（不传 = 活跃会话），可截到某条消息
     * （含），刷新列表并**切到新会话**（走 openConversation 的装载链路）。
     * 分屏时从非焦点标签触发必须带上自己的 id —— 否则签出的是焦点会话的历史。
     * 失败（运行中 409 / 消息不存在）只提示。
     */
    forkConversation: async (upToMessageId, opts, scope) => {
      const conversationId = resolveConvId(scope);
      const api = get().getApi();
      if (conversationId && forkingIds.has(conversationId)) throw new Error("签出中…");
      if (conversationId) forkingIds.add(conversationId);
      try {
        if (!api) throw new Error("尚未连接服务端");
        const source = get().conversations.find((c) => c.id === conversationId);
        if (!conversationId || !source) throw new Error("会话不存在");
        const local = readSlice(conversationId);
        if (get().runningConversations[conversationId] || local.streaming || local.pendingConfirms.length || Object.keys(local.followupRequests).length) {
          throw new Error("会话正在运行，等这一轮结束再签出");
        }
        let targetWorkspaceId: string | undefined;
        if (opts?.worktreeIdentifier) {
          // 先建 worktree 项目（校验/落库都在服务端 createWorktree），再把分叉挂进去
          const workspace = await api.createWorktree(source.workspaceId, {
            identifier: opts.worktreeIdentifier,
            ...(opts.worktreeName?.trim()
              ? { name: opts.worktreeName.trim() }
              : {}),
          });
          targetWorkspaceId = workspace.id;
          set({ workspaces: await api.listWorkspaces() });
        }
        const { conversation } = await api.forkConversation(
          conversationId,
          upToMessageId,
          targetWorkspaceId,
        );
        // 创建回包就是权威 Summary；额外列表请求失败不能诱导用户重试、重复创建分支。
        set((state) => ({ conversations: [conversation, ...state.conversations.filter((c) => c.id !== conversation.id)] }));
        if (get().activeWorkspaceId !== conversation.workspaceId) get().selectWorkspace(conversation.workspaceId);
        await get().openConversation(conversation.id);
      } catch (err) {
        get().setError(errorMessage(err));
        throw err;
      } finally {
        if (conversationId) forkingIds.delete(conversationId);
      }
    },
  };
}
