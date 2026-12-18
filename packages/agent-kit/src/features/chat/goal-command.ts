/** /goal 是插件 RPC 的薄入口。授权与启动失败都保留输入，不把命令误当普通聊天发送。 */
import { t } from '@fizz/i18n'
import type { SlashCommandContext } from '@fizz/agent-kit/shared/lib/slash-commands'
import { bindConversationTab } from './conversation-tabs'
import { activeTabKey } from '@fizz/agent-kit/shared/lib/panel-store'

export async function runGoalCommand(c: SlashCommandContext, goal: string): Promise<boolean> {
  const { app } = c
  try {
    if (!app.api || !app.activeWorkspace) throw new Error(t('先选择项目和模型'))
    if (app.permissionMode !== 'full') throw new Error(t('长任务需要完全访问权限，请先切换权限档'))
    if (!c.confirm || !await c.confirm({ title: t('启动目标长任务？'), description: t('将在完全访问权限下自动执行多轮，消耗模型额度。关闭页面后仍会继续；可随时暂停或停止，不会自动发布或推送。'), confirmLabel: t('授权并启动') })) return false
    let conversationId = app.activeConversationId
    if (!conversationId) {
      if (!c.panelKey || !app.chatTarget) throw new Error(t('先选择项目和模型'))
      conversationId = await app.newConversation(app.activeWorkspace.id, goal.slice(0, 80), app.chatTarget, undefined, c.panelKey, { activate: false })
      if (!conversationId) return false
    }
    const result = await app.api.pluginRpc({ pluginId: 'goal', method: 'start', workspaceId: app.activeWorkspace.id,
      payload: { conversationId, id: crypto.randomUUID(), goal, authorized: true } })
    if (!result.ok) throw new Error(result.error || t('目标启动失败'))
    if (!app.activeConversationId && c.panelKey) {
      // 只有 RPC 成功才交接草稿；绑定原标签，不挪用这期间用户切到的新焦点。
      bindConversationTab(conversationId, c.panelKey)
      if (activeTabKey() === c.panelKey) app.openConversation(conversationId)
    }
    return true
  } catch (error) {
    app.setError(error instanceof Error ? error.message : String(error))
    return false
  }
}
