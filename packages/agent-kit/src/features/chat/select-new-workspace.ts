// 从 `ChatPanel.tsx` 抽出（原文件太大，按「一块视图一个文件」拆开）。
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";
import type { AgentWorkspace } from "@fizz/contracts/agent-api";
import { openNewConversationTab } from "@fizz/agent-kit/features/chat/conversation-tabs";

/**
 * 刚登记进来的工作区 / 项目：选中它、回到空会话，并在主区域开一颗**属于它的新对话标签**。
 *
 * `addWorkspace` / `cloneWorkspace` 都已经在 store 里 `await refresh()` 过，拿到返回值时
 * 它已经在列表里了 —— 所以直接按 id 选，不用「等列表刷新 → 按路径找回来」那一跳。
 *
 * ⚠️ 必须传 `false` 关掉 `openNewest`：默认行为会顺手把该工作区最新会话打开
 * （见 `conversation-manage.ts` 的 `selectWorkspace`），紧接着 `openConversation(null)`
 * 又回空态 —— 两步竞速。首次登录还没有草稿标签焦点、`useAgentApp` 的草稿包装没生效时，
 * 全局版本直接跑默认分支，用户会看到页面跳进那个工作区的一条旧会话。
 *
 * ⚠️ 也要显式开标签：只把当前会话退成空态时，主区域可能仍停在文件 / 终端 / 别的会话
 * 标签上 —— 用户看不到「新对话」。顺序不能反：草稿标签按 `activeWorkspaceId` 落工作区，
 * `selectWorkspace` 必须在前（与 `startDraftConversation` 同一口径）。已有草稿不合并，
 * 正文可能是别的工作区写到一半的。
 */
export function selectNewWorkspace(app: AgentApp, ws: AgentWorkspace): void {
  app.selectWorkspace(ws.id, false);
  void app.openConversation(null);
  openNewConversationTab();
}
