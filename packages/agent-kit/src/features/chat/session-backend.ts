// 从 `ChatPanel.tsx` 抽出（原文件太大，按「一块视图一个文件」拆开）。
import type { AgentApp } from "@fizz/agent-kit/shared/hooks/useAgentApp";

/** 已打开的会话是不是 ACP 会话（消息操作行这类「会话内」的事用它）；没打开会话 = false */
export function activeConversationIsAcp(app: AgentApp): boolean {
  return (
    app.conversations.find((c) => c.id === app.activeConversationId)
      ?.backend === "acp"
  );
}

/**
 * 下一轮会不会走 ACP —— 输入框那一排（工具权限 / 上下文圆环）按它决定给不给。
 *
 * 会话已定型就以会话为准；**没有会话时看 `chatTarget`** —— 「开始新对话」页现在允许
 * 直接选外部 Agent（见 ModelSelect 的 ACP 组），所以这一支不是兜底，是新任务页的正路：
 * 选中即写 `chatTarget`，`AcpOptionsPanel` 通过 `app.acpFor(agent.id)` 读取可用档位。
 */
export function turnIsAcp(app: Pick<AgentApp, 'conversations' | 'activeConversationId' | 'chatTarget'>): boolean {
  const conversation = app.conversations.find(
    (c) => c.id === app.activeConversationId,
  );
  return conversation
    ? conversation.backend === "acp"
    : app.chatTarget?.backend === "acp";
}

/** 发送前的准备不是生成中，也不等于能力探测；提示必须跟本标签的后端和会话阶段走。 */
export function composerSendingState(
  app: Pick<AgentApp, 'conversations' | 'activeConversationId' | 'chatTarget' | 'preparingSend' | 'creatingConversation' | 'canSendAfterSwitch'>,
  editing = false,
): { sending: boolean; sendingHint?: string } {
  // 编辑重发会先截断历史，不能像普通发送一样在切换中提前提交。
  const sending = (app.preparingSend && (editing || !app.canSendAfterSwitch)) ||
    (!app.activeConversationId && app.creatingConversation);
  if (!sending) return { sending: false };
  const sendingHint = turnIsAcp(app)
    ? app.activeConversationId
      ? '正在检查或恢复 ACP 会话…'
      : '正在启动 ACP 会话并应用配置…'
    : app.activeConversationId
      ? '正在准备发送…'
      : '正在创建会话…';
  return { sending: true, sendingHint };
}

/** MCP 与内置浏览器（内置 Agent 直接挂工具，ACP 通过内置 MCP 暴露）两种后端都可启用。 */
export function composerToolbarState(app: AgentApp) {
  const workspace = app.activeWorkspace
  return {
    browser: app.browserInstalled,
    mcp: app.mcpServers.length > 0,
    // 协作需要本地工作区目录来启动终端 worker；远端 / 虚拟工作区隐藏
    collaboration: !!workspace?.path && !workspace.remote,
  }
}

/**
 * 这一轮能不能带图片附件（只限制图片选项，文档提取为文字后仍可发送）。
 *
 * - **内置会话**：能。模型吃不吃图是服务端在发送时按 `imageInput` 判的，前端不按模型
 *   能力藏按钮 —— 藏了用户根本没机会知道「换个模型就能发」。
 * - **ACP 会话**：只看 agent 广告的 `promptCapabilities.image`（`AcpAgentView.imageInput`）。
 *   它是三态：`false` = agent 明说不收 → 禁用图片；`undefined` = 还没连过（新加的 agent /
 *   老版本不广告）→ **乐观显示**，真不收由服务端在发送时明确拒绝，别让用户先看到
 *   「为什么我这儿没有回形针」这种更难解释的状态。
 */
export function attachmentsSupported(app: AgentApp): boolean {
  const conversation = app.conversations.find(
    (c) => c.id === app.activeConversationId,
  );
  // 附件属于下一条消息，按预选目标判断。当前轮的插话和审批仍由原会话绑定决定。
  const target = app.chatTarget ?? conversation;
  if (target?.backend !== "acp") return true;
  const agentId = target.configId;
  if (!agentId) return true;
  return app.acpAgents.find((a) => a.id === agentId)?.imageInput !== false;
}
