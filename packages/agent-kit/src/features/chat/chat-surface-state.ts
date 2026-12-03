/**
 * 防止对话历史装载兜底覆盖明确的用户操作或当前发送流程。
 */
export interface EmptyConversationReloadState {
  conversationId: string | null | undefined
  activityRunning: boolean
  total: number
  loading: boolean
  reloading: boolean
  streaming: boolean
  replaying: boolean
  deleting: boolean
  hasError: boolean
  preparingSend: boolean
  autoReloadedFor: string | null
}

export function shouldAutoReloadEmptyConversation(
  state: EmptyConversationReloadState,
): boolean {
  const {
    conversationId,
    activityRunning,
    total,
    loading,
    reloading,
    streaming,
    replaying,
    deleting,
    hasError,
    preparingSend,
    autoReloadedFor,
  } = state

  return !!conversationId &&
    !activityRunning &&
    total === 0 &&
    !loading &&
    !reloading &&
    !streaming &&
    !replaying &&
    !deleting &&
    !hasError &&
    !preparingSend &&
    autoReloadedFor !== conversationId
}
