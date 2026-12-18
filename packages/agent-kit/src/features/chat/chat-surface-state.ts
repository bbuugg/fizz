export function composerActionState({
  hasContent, canEnqueue, streaming, sending = false, disabled = false, sendDisabled = false,
}: {
  hasContent: boolean
  canEnqueue: boolean
  streaming: boolean
  sending?: boolean
  disabled?: boolean
  sendDisabled?: boolean
}) {
  const showStop = !sending && streaming && !hasContent
  // 切换 ACP 时 sending 会短暂变为 true。保留下拉宽度，只禁用两侧操作，避免模型选择框横跳。
  const showChooser = !streaming && hasContent && canEnqueue
  const primaryDisabled = disabled || (!showStop && (sending || sendDisabled || !hasContent))
  return { showStop, showChooser, primaryDisabled }
}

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
