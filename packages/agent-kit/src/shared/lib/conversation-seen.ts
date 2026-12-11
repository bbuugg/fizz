/** 未查看红点的判据与请求合并；不读 DOM / store，供三端共用并做纯逻辑回归测试。 */
import { collectGroupIds } from '@fizz/agent-kit/shared/lib/pane-layout'
import type { PanelState } from '@fizz/agent-kit/shared/lib/panel-groups'

/** 由外壳提供正文是否被遮挡，以及是否只显示焦点组；不能用页面前台状态代替。 */
export interface ConversationSeenView {
  contentVisible: boolean
  singlePane?: boolean
}

interface UnseenConversation {
  id: string
  unseen?: boolean
  unseenRunId?: string
}

interface ConversationRunContent {
  loadedUnseenRunId?: string | null
  lastFinishedRequestId?: string | null
}

/** 新轮次必须有对应正文或完整 SSE；没有轮次标记的旧红点继续沿用原来的装载判据。 */
export function isConversationRunLoaded(runId: string | undefined, slice: ConversationRunContent): boolean {
  return !runId || slice.loadedUnseenRunId === runId || slice.lastFinishedRequestId === runId
}

/** 遮挡租约独立于焦点：Dialog 内仍有 document 焦点，多弹窗重叠时也不能提前恢复已读。 */
export function createConversationSeenBlockers() {
  const blockers = new Set<symbol>()
  const listeners = new Set<() => void>()
  const emit = (): void => { for (const listener of listeners) listener() }
  return {
    getSnapshot: (): boolean => blockers.size > 0,
    subscribe: (listener: () => void): (() => void) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    acquire: (): (() => void) => {
      const token = Symbol()
      blockers.add(token)
      if (blockers.size === 1) emit()
      return () => { if (blockers.delete(token) && blockers.size === 0) emit() }
    }
  }
}

export const conversationSeenBlockers = createConversationSeenBlockers()

export function isConversationViewForeground(input: {
  pageVisible: boolean
  windowFocused: boolean
  nativeShell: boolean
  nativeAppActive: boolean
  contentVisible: boolean
}): boolean {
  return input.contentVisible && input.pageVisible && (input.nativeShell ? input.nativeAppActive : input.windowFocused)
}

/** 手机单面板的其它组仍挂载但 invisible；桌面分屏只认布局树中的组。 */
export function conversationTabsInView(state: PanelState, singlePane: boolean): string[] {
  const groups = collectGroupIds(state.layout).filter((id) => !singlePane || id === state.activeGroupId)
  return groups.flatMap((id) => {
    const key = state.groups[id]?.activeTabId
    return key ? [key] : []
  })
}

export function unseenConversationsInView(
  conversations: readonly UnseenConversation[],
  visibleIds: readonly string[],
  slices: Readonly<Record<string, {
    loading: boolean
    error?: string | null
    replaying?: boolean
    recoveryPhase?: string | null
    reconnectNotice?: unknown
  } & ConversationRunContent>>
): UnseenConversation[] {
  const visible = new Set(visibleIds)
  return conversations.filter((conversation) => {
    const slice = slices[conversation.id]
    return conversation.unseen && visible.has(conversation.id) && slice &&
      !slice.loading && !slice.error && !slice.replaying && !slice.recoveryPhase && !slice.reconnectNotice &&
      isConversationRunLoaded(conversation.unseenRunId, slice)
  })
}

/** 应答清单不回写：避免旧 HTTP 快照把较新的 WS 未读 / 队列状态盖掉。 */
export function createConversationSeenTracker(markSeen: (id: string, runId: string | null) => Promise<unknown>) {
  const pending = new Set<string>()
  return async (conversations: readonly UnseenConversation[], foreground: boolean): Promise<void> => {
    if (!foreground) return
    await Promise.all(conversations.map(async ({ id, unseenRunId }) => {
      const key = JSON.stringify([id, unseenRunId ?? null])
      if (pending.has(key)) return
      pending.add(key)
      try {
        await markSeen(id, unseenRunId ?? null)
      } catch {
        // 离线等失败保留服务端红点；下次快照、切标签或回到前台时重试。
      } finally {
        pending.delete(key)
      }
    }))
  }
}
