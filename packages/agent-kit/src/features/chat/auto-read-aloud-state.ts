/** 自动朗读状态（按会话隔离）：纯逻辑，供组件与单测共用。 */
export interface AutoReadAloudState {
  /** 是否正在自动朗读（排队中 / 预合成中 / 播放中） */
  active: boolean
  /** 当前段的 segmentKey（`<messageId>:<partIndex>`）；空闲时为 null */
  key: string | null
  /** 正在朗读的是哪条会话；空闲时为 null */
  conversationId: string | null
}

export const IDLE_AUTO_READ_ALOUD_STATE: AutoReadAloudState = {
  active: false,
  key: null,
  conversationId: null
}

/** 这份自动朗读状态是否属于指定会话（可选再限定某条消息）。 */
export function isAutoReadAloudActiveFor(
  state: AutoReadAloudState,
  conversationId: string | undefined,
  messageId?: string
): boolean {
  if (!conversationId || !state.active || state.conversationId !== conversationId) return false
  return messageId === undefined || (state.key !== null && state.key.startsWith(`${messageId}:`))
}
