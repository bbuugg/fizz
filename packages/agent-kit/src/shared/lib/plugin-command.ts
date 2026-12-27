/**
 * 插件斜线命令的通用宿主执行器。
 *
 * 新会话和普通首发共用持久化入口。RPC 成败不改变已落库的事实，后续消息只发往原会话。
 */
import { getLanguage, t } from '@fizz/i18n'
import type { PluginCommandView } from '@fizz/contracts/agent-api'
import { localizePluginText } from '@fizz/agent-kit/shared/lib/plugin-i18n'
import type { SlashCommandContext } from '@fizz/agent-kit/shared/lib/slash-commands'

function localized(cmd: PluginCommandView, key: string, fallback: string): string {
  return localizePluginText(cmd.pluginI18n, getLanguage(), `command.${cmd.name}.${key}`, fallback)
}

/**
 * 等「这一轮真的开跑」而不是整轮跑完。
 *
 * `app.send` 的 Promise 要等整轮流收尾才 resolve（见 use-main-composer-props 的 onSubmit
 * 注释）。斜线命令若直接 await 它，整个生成期间都会占着输入框的 `commandPending`：发送钮
 * 卡在「正在创建会话」且没有停止钮，输入框里的 `/命令` 也一直不清（用户报的 bug）。
 * `onStarted` 在乐观消息落库、请求发出前回调 —— 那才是「命令已经生效」的时刻；没开跑
 * （返回 false / 拒绝）则照常把失败交回给调用方。
 */
function sendAndWaitStarted(
  start: (onStarted: () => void) => Promise<boolean>,
): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    let settled = false
    const settle = (finish: () => void): void => {
      if (settled) return
      settled = true
      finish()
    }
    try {
      void start(() => settle(() => resolve(true))).then(
        (ok) => settle(() => resolve(ok)),
        (error) => settle(() => reject(error)),
      )
    } catch (error) {
      settle(() => reject(error))
    }
  })
}

export async function runPluginCommand(
  c: SlashCommandContext,
  text: string,
  cmd: PluginCommandView
): Promise<boolean> {
  const { app } = c
  let reveal: (() => boolean) | undefined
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
      const session = await app.ensurePersisted(c.panelKey, text.slice(0, 80))
      if (!session) return false
      conversationId = session.id
      reveal = session.reveal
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
    if (reveal) {
      const current = reveal()
      reveal = undefined
      if (!current) return false
    }
    if (result.data && typeof result.data === 'object' && 'action' in result.data &&
        result.data.action === 'compactConversation') {
      // 只操作发起命令时绑定的会话，不能用 RPC 回包中的 id，也不能替草稿建立空会话。
      if (!app.activeConversationId || app.chatTarget?.backend !== 'builtin') {
        throw new Error(t('请先在内置 Agent 会话中发送消息，再压缩上下文'))
      }
      // 压缩是一整段摘要流（可能几十秒）：同步立起占位消息与 streaming 后立刻交还，由
      // 输入框的停止钮接管（`stopConversation` 会 abort 压缩的 controller）。等它跑完才
      // 返回会让命令一直停在 pending —— 发送钮显示「正在创建会话」且停不下来。
      void Promise.resolve(app.compactConversation()).catch((error) => {
        app.setError(error instanceof Error ? error.message : String(error))
      })
      return true
    }
    if (sendText && sendText.trim()) {
      const sent = await sendAndWaitStarted((onStarted) =>
        conversationId && !app.activeConversationId
          ? app.sendToConversation(conversationId, sendText, onStarted)
          : app.send(sendText, undefined, onStarted)
      )
      if (!sent) throw new Error(t('命令发送被拦住（没有可用会话），稍后再试'))
      return true
    }
    return true
  } catch (error) {
    // 网络异常不代表远端没执行。保留已落库会话与原输入，避免误删或重复执行。
    reveal?.()
    app.setError(error instanceof Error ? error.message : String(error))
    return false
  }
}
