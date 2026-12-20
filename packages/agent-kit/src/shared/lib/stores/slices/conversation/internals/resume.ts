/**
 * 页面从后台恢复时，先接回断线轮次，再与服务端对账本地队列。
 *
 * 浏览器 / WebView 冻结期间可能漏掉服务端发出的队列出列事件：任务在后台继续完成，
 * 本地仍留着旧队列项。刷新页面会从服务端读空队列，因此前后台恢复也必须做同样的对账。
 */
interface ResumeConversationState {
  slices: Record<string, {
    reconnectNotice?: unknown
    droppedRound?: unknown
    queuedMessages?: unknown[]
  }>
  runningConversations: Record<string, boolean>
  reconnectRun: (conversationId: string) => Promise<boolean>
  reconcileDroppedRun: (conversationId: string) => Promise<boolean>
  refreshConversationQueue: (conversationId: string) => Promise<void>
  pump: (conversationId: string) => Promise<void>
}

export function resumeConversationSlices(getState: () => ResumeConversationState): void {
  const initial = getState()
  for (const [conversationId, slice] of Object.entries(initial.slices)) {
    const recovery = slice.reconnectNotice
      ? initial.reconnectRun(conversationId)
      : slice.droppedRound
        ? initial.reconcileDroppedRun(conversationId)
        : Promise.resolve(false)

    const reconcileQueue = async (): Promise<void> => {
      const state = getState()
      if (!state.slices[conversationId]) return
      await state.refreshConversationQueue(conversationId)
      const latest = getState()
      if (
        latest.slices[conversationId]?.queuedMessages?.length &&
        !latest.runningConversations[conversationId]
      ) {
        void latest.pump(conversationId)
      }
    }

    // Queue reconciliation must follow recovery: otherwise an older queue snapshot can race the
    // final replay/end frame and either leave a stale item visible or pump from stale state.
    void Promise.resolve(recovery).then(reconcileQueue, reconcileQueue)
  }
}
