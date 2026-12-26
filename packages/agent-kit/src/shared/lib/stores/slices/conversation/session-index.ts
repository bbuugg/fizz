/** 标签只保存 UUID。面板所需的反向视图按索引快照缓存，不另存一份可写的配置。 */
import { itemById } from '@fizz/agent-kit/shared/lib/list-index'
import type { AgentStore } from '../../agent-store'
import type { ConversationSession, ConversationSlice } from './types'

type SessionIndex = Pick<ConversationSlice, 'sessionIdsByTab' | 'localSessions'>

// 按永久地址读取同一视图。POST / WS 先返回清单时，本地现场仍持有尚在补同步的选择；
// 绑定并释放本地现场后直接读取清单，不复制正式配置，也不按焦点推断归属。
export function sessionById(state: AgentStore, id: string): ConversationSession | undefined {
  const local = state.localSessions[id]
  if (local) return local
  const item = itemById(state.conversations, id)
  if (!item) return undefined
  return {
    sessionId: id, persistence: 'persisted', workspaceId: item.workspaceId,
    settings: state.scopedSettingsOf(id), acp: state.slices[id]?.nextAcp ?? null,
  }
}

export function localSessionOf(state: SessionIndex, tabKey: string): ConversationSession | undefined {
  const id = state.sessionIdsByTab[tabKey]
  return id ? state.localSessions[id] : undefined
}

export function updateLocalSession(state: SessionIndex, session: ConversationSession) {
  return { localSessions: { ...state.localSessions, [session.sessionId]: session } }
}

const projections = new WeakMap<SessionIndex['localSessions'], {
  tabs: SessionIndex['sessionIdsByTab']
  view: Readonly<Record<string, ConversationSession>>
}>()

export function localSessionsByTab({ sessionIdsByTab, localSessions }: SessionIndex) {
  const cached = projections.get(localSessions)
  if (cached && cached.tabs === sessionIdsByTab) return cached.view
  const view = Object.fromEntries(Object.entries(sessionIdsByTab).map(([tab, id]) => [tab, localSessions[id]]))
  projections.set(localSessions, { tabs: sessionIdsByTab, view })
  return view
}
