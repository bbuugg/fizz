/** 首发与插件命令共用的持久化边界。落库与显示分开：消息准备期间仍显示原输入框。 */
import { t } from '@fizz/i18n'
import { markNewConversation } from '@fizz/agent-kit/features/chat/conversation-tab-handoff'
import { activeTabKey } from '@fizz/agent-kit/shared/lib/panel-store'
import { saveActiveConversationId, saveActiveWorkspaceId } from '../storage'
import type { ConversationSlice } from '../types'
import { localSessionOf } from '../session-index'
import type { ConvCore } from './context'

export function createSessionPersistence({ get, set, resolveConvId }: ConvCore): ConversationSlice['ensurePersisted'] {
  return async (tabKey, title) => {
    const state = get()
    const api = state.getApi()
    const source = localSessionOf(state, tabKey)
    if (!api || !source) return null
    // 已经落库但还未绑定时，原操作可能仍在等待 ACP 或插件 RPC，不能重复提交。
    if (source.persistence !== 'local') {
      state.setError(t('正在创建会话，请稍候…'))
      return null
    }
    const sourceConversationId = resolveConvId(undefined)
    const sourceWorkspaceId = state.activeWorkspaceId
    const current = () => get().getApi() === api && get().sessionIdsByTab[tabKey] === source.sessionId
    let persistedId: string | null = null
    let revealed = false
    const reveal = (): boolean => {
      if (revealed) return true
      if (!persistedId || !current()) return false
      const created = get().conversations.find((c) => c.id === persistedId)
      if (!created) return false
      revealed = true
      if (resolveConvId(undefined) === sourceConversationId &&
          get().activeWorkspaceId === sourceWorkspaceId && activeTabKey() === tabKey) {
        set({ activeWorkspaceId: created.workspaceId, activeConversationId: created.id })
        saveActiveWorkspaceId(created.workspaceId)
        saveActiveConversationId(created.id)
      }
      markNewConversation(created.id, tabKey)
      return true
    }
    // 回调在 POST 确认后立即触发。即使随后补同步失败，也要显示已创建的会话供重试。
    const id = await state.newConversation(undefined, title, source.settings.chatTarget ?? undefined,
      (createdId) => { persistedId = createdId }, tabKey, { activate: false })
    if (!id || !current()) {
      reveal()
      return null
    }
    return { id, reveal }
  }
}
