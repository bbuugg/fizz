/**
 * 插件斜线命令的通用宿主执行器。
 *
 * 宿主只负责通用流程：完全访问权限检查、确认框、必要时新建草稿会话、调用插件 RPC、
 * 启动成功后把草稿标签绑到新会话、失败时清理未使用的草稿。命令的业务逻辑全在插件里。
 */
import { getLanguage, t } from '@fizz/i18n'
import type { PluginCommandView } from '@fizz/contracts/agent-api'
import { bindConversationTab } from '@fizz/agent-kit/features/chat/conversation-tabs'
import { activeTabKey } from '@fizz/agent-kit/shared/lib/panel-store'
import { localizePluginText } from '@fizz/agent-kit/shared/lib/plugin-i18n'
import type { SlashCommandContext } from '@fizz/agent-kit/shared/lib/slash-commands'

function localized(cmd: PluginCommandView, key: string, fallback: string): string {
  return localizePluginText(cmd.pluginI18n, getLanguage(), `command.${cmd.name}.${key}`, fallback)
}

export async function runPluginCommand(
  c: SlashCommandContext,
  text: string,
  cmd: PluginCommandView
): Promise<boolean> {
  const { app } = c
  let createdConversationId: string | undefined
  try {
    if (!app.api || !app.activeWorkspace) throw new Error(t('先选择项目和模型'))
    if (cmd.requiresFullAccess && app.permissionMode !== 'full') {
      throw new Error(t('该命令需要完全访问权限，请先切换权限档'))
    }
    if (cmd.confirm) {
      const confirm = {
        title: localized(cmd, 'confirm.title', cmd.confirm.title),
        description: localized(cmd, 'confirm.description', cmd.confirm.description),
        ...(cmd.confirm.confirmLabel
          ? { confirmLabel: localized(cmd, 'confirm.confirmLabel', cmd.confirm.confirmLabel) }
          : {})
      }
      if (!c.confirm || !(await c.confirm(confirm))) return false
    }
    let conversationId = app.activeConversationId
    if (!conversationId && cmd.createConversation !== false) {
      if (!c.panelKey || !app.chatTarget) {
        throw new Error(t('先选择项目和模型'))
      }
      conversationId = await app.newConversation(
        app.activeWorkspace.id,
        text.slice(0, 80),
        app.chatTarget,
        undefined,
        c.panelKey,
        { activate: false }
      )
      if (!conversationId) return false
      createdConversationId = conversationId
    }
    const result = await app.api.pluginRpc({
      pluginId: cmd.pluginId,
      method: cmd.rpc,
      workspaceId: app.activeWorkspace.id,
      payload: {
        ...(conversationId ? { conversationId } : {}),
        id: crypto.randomUUID(),
        text,
        args: text,
        authorized: true
      }
    })
    if (!result.ok) throw new Error(result.error || t('命令执行失败'))
    const sendText =
      result.data && typeof result.data === 'object' && 'sendText' in result.data &&
      typeof (result.data as { sendText?: unknown }).sendText === 'string'
        ? (result.data as { sendText: string }).sendText
        : undefined
    if (sendText && sendText.trim()) {
      const sent = await app.send(sendText)
      if (!sent) throw new Error(t('命令发送被拦住（没有可用会话），稍后再试'))
      return true
    }
    if (!app.activeConversationId && c.panelKey && createdConversationId) {
      // 只有 RPC 成功才交接草稿；绑定原标签，不挪用这期间用户切到的新焦点。
      bindConversationTab(createdConversationId, c.panelKey)
      if (activeTabKey() === c.panelKey) app.openConversation(createdConversationId)
    }
    return true
  } catch (error) {
    // 网络错误可能发生在服务端已经创建任务之后；只有确认没有任务时才清理空草稿。
    if (createdConversationId && app.api) {
      try {
        const status = await app.api.pluginRpc({
          pluginId: cmd.pluginId,
          method: cmd.statusRpc ?? 'get',
          ...(app.activeWorkspace ? { workspaceId: app.activeWorkspace.id } : {}),
          payload: { conversationId: createdConversationId }
        })
        const empty =
          status.ok &&
          (status.data == null ||
            (typeof status.data === 'object' && !('id' in (status.data as Record<string, unknown>))))
        if (empty) await app.deleteConversation(createdConversationId)
      } catch {
        // 查询失败时保留会话，避免把可能已经开始执行的长任务删掉。
      }
    }
    app.setError(error instanceof Error ? error.message : String(error))
    return false
  }
}
