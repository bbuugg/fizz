// 从 `ChatPanel.tsx` 抽出（原文件太大，按「一块视图一个文件」拆开）。
import { toast } from "sonner";
import { t } from "@fizz/i18n";
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";
import type { AgentWorkspace } from "@fizz/contracts/agent-api";
import { openNewConversationTab } from "@fizz/agent-kit/features/chat/conversation-tabs";

/**
 * 刚登记进来的工作区 / 项目：选中它、回到空会话，并在主区域开一颗**属于它的新对话标签**。
 *
 * `addWorkspace` / `cloneWorkspace` 都已经在 store 里 `await refresh()` 过，拿到返回值时
 * 它已经在列表里了 —— 所以直接按 id 选，不用「等列表刷新 → 按路径找回来」那一跳。
 *
 * 先开独立标签，再按返回的 key 设置它的工作区。不能调用 app.selectWorkspace：
 * app 可能绑定来源草稿，那会把已有正文的工作区一起改掉。新标签聚焦后设置工作区，
 * store 会同步全局焦点镜像；已有草稿不合并，也不修改。
 */
export function selectNewWorkspace(app: AgentApp, ws: AgentWorkspace): void {
  const tabKey = openNewConversationTab();
  app.selectDraftWorkspace(tabKey, ws.id);
  void app.openConversation(null);
}

/** 侧栏拖入与文件管理器右键共用。按服务端返回的 id 判重，避免在前端重复实现路径折叠规则。 */
export async function addFolderToWorkspace(
  app: AgentApp,
  path: string,
  projects: readonly AgentWorkspace[] = app.workspaces,
): Promise<void> {
  const before = new Set(projects.map((p) => p.id));
  const ws = await app.addWorkspace({ path });
  if (!ws) return;
  if (before.has(ws.id)) {
    toast.info(t("这个目录已经在项目里了"));
    app.selectWorkspace(ws.id);
    return;
  }
  toast.success(t("已添加项目：{name}", { name: ws.name }));
  selectNewWorkspace(app, ws);
}
