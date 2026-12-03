/** 未发送对话的独立现场；只保留打开的草稿，绑定会话或关闭时回收。 */
import { isContainerWorkspace, isRemoteWorkspace } from '@fizz/contracts/types'
import { clearChatDraft, loadDraftWorkspace, saveDraftWorkspace } from '@fizz/agent-kit/shared/lib/chat-draft'
import { DRAFT_PANEL_SCOPE } from '@fizz/agent-kit/shared/lib/panel-session'
import { activeTabKey } from '@fizz/agent-kit/shared/lib/panel-store'
import { saveActiveWorkspaceId } from '../storage'
import { emptyDraftSettings } from '../state'
import type { ConversationSlice } from '../types'
import type { ConvInternals } from '../internals/context'

export function createDraftActions(ctx: ConvInternals): Pick<ConversationSlice,
  'createConversationDraft' | 'dropConversationDraft' | 'selectDraftWorkspace'> {
  const { get, set, preferredTarget } = ctx
  return {
    createConversationDraft: (tabKey, restoredScope) => {
      if (get().conversationDrafts[tabKey]) return
      // 自托管 HTTP / file:// 不一定有 randomUUID，口径同 genPaneId。
      const cryptoApi = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
      const storageScope = restoredScope ?? `${DRAFT_PANEL_SCOPE}:${cryptoApi?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
      const workspaceId = restoredScope ? loadDraftWorkspace(restoredScope, get().activeWorkspaceId) : get().activeWorkspaceId
      const workspace = get().workspaces.find((w) => w.id === workspaceId)
      const target = preferredTarget(workspaceId)
      const chatTarget = target?.backend === 'acp' && (isRemoteWorkspace(workspace) || isContainerWorkspace(workspace)) ? null : target
      saveDraftWorkspace(storageScope, workspaceId)
      set((s) => ({ conversationDrafts: { ...s.conversationDrafts, [tabKey]: {
        workspaceId, settings: { ...emptyDraftSettings(), chatTarget }, acp: null, creating: false, storageScope,
      } } }))
    },
    dropConversationDraft: (tabKey) => {
      const draft = get().conversationDrafts[tabKey]
      if (!draft) return
      clearChatDraft(draft.storageScope)
      set((s) => {
        const { [tabKey]: _removed, ...rest } = s.conversationDrafts
        return { conversationDrafts: rest }
      })
    },
    selectDraftWorkspace: (tabKey, workspaceId) => {
      const draft = get().conversationDrafts[tabKey]
      if (!draft) return
      const workspace = get().workspaces.find((w) => w.id === workspaceId)
      const clearAcp = draft.settings.chatTarget?.backend === 'acp' && (isRemoteWorkspace(workspace) || isContainerWorkspace(workspace))
      saveDraftWorkspace(draft.storageScope, workspaceId)
      set((s) => ({ conversationDrafts: { ...s.conversationDrafts, [tabKey]: {
        ...draft, workspaceId,
        ...(clearAcp ? { settings: { ...draft.settings, chatTarget: null }, acp: null } : {}),
      } } }))
      // 全局工作区只是壳层的焦点镜像；分屏后台草稿的选择不能改掉它。
      if (activeTabKey() === tabKey) {
        set({ activeWorkspaceId: workspaceId })
        saveActiveWorkspaceId(workspaceId)
      }
    },
  }
}
