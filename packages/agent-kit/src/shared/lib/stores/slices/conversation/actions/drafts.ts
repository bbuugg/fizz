/** 未发送对话的独立现场；只保留打开的草稿，绑定会话或关闭时回收。 */
import { isContainerWorkspace, isRemoteWorkspace } from '@fizz/workspace/workspace-types'
import { clearChatDraft, loadDraftWorkspace, markChatPersisted, saveDraftWorkspace } from '@fizz/agent-kit/shared/lib/chat-draft'
import { localSessionOf, updateLocalSession } from '../session-index'
import { loadLocalSettings, localConversationId } from '../local-conversation'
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
      if (get().sessionIdsByTab[tabKey]) return
      // 重复布局条目不能共用一个可写现场，否则关闭其中一颗会清掉另一颗的正文。
      const sessionId = localConversationId(restoredScope && get().localSessions[restoredScope] ? undefined : restoredScope)
      const fallback = sessionId === restoredScope ? loadDraftWorkspace(sessionId, get().activeWorkspaceId) : get().activeWorkspaceId
      const saved = sessionId === restoredScope ? loadLocalSettings(sessionId) : undefined
      const workspaceId = saved ? saved.workspaceId : fallback
      const workspace = get().workspaces.find((w) => w.id === workspaceId)
      const target = saved ? saved.settings.chatTarget : preferredTarget(workspaceId)
      const chatTarget = target?.backend === 'acp' && (isRemoteWorkspace(workspace) || isContainerWorkspace(workspace)) ? null : target
      saveDraftWorkspace(sessionId, workspaceId)
      set((s) => ({ sessionIdsByTab: { ...s.sessionIdsByTab, [tabKey]: sessionId },
        ...updateLocalSession(s, { workspaceId, settings: { ...emptyDraftSettings(), ...saved?.settings, chatTarget },
          acp: chatTarget?.backend === 'acp' ? saved?.acp ?? null : null, persistence: 'local', sessionId,
        }),
      }))
    },
    dropConversationDraft: (tabKey, boundConversationId) => {
      const draft = localSessionOf(get(), tabKey)
      if (!draft) return
      if (boundConversationId === draft.sessionId) markChatPersisted(draft.sessionId)
      else clearChatDraft(draft.sessionId)
      set((s) => {
        const { [tabKey]: _tab, ...sessionIdsByTab } = s.sessionIdsByTab
        const { [draft.sessionId]: _removed, ...localSessions } = s.localSessions
        return { sessionIdsByTab, localSessions }
      })
    },
    selectDraftWorkspace: (tabKey, workspaceId) => {
      const draft = localSessionOf(get(), tabKey)
      if (!draft || draft.persistence !== 'local') return
      const workspace = get().workspaces.find((w) => w.id === workspaceId)
      const clearAcp = draft.settings.chatTarget?.backend === 'acp' && (isRemoteWorkspace(workspace) || isContainerWorkspace(workspace))
      saveDraftWorkspace(draft.sessionId, workspaceId)
      set((s) => updateLocalSession(s, {
        ...draft, workspaceId,
        ...(clearAcp ? { settings: { ...draft.settings, chatTarget: null }, acp: null } : {}),
      }))
      // 全局工作区只是壳层的焦点镜像；分屏后台草稿的选择不能改掉它。
      if (activeTabKey() === tabKey) {
        set({ activeWorkspaceId: workspaceId })
        saveActiveWorkspaceId(workspaceId)
      }
    },
  }
}
