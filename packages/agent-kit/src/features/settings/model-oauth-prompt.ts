/** 隔离 OAuth 提交事件，避免误触模型配置表单。 */
interface PromptEvent {
  preventDefault(): void
  stopPropagation(): void
}
interface PromptKeyEvent extends PromptEvent {
  key: string
  nativeEvent: { isComposing: boolean; keyCode: number }
}
export function submitModelOAuthPrompt(event: PromptEvent, submit: () => void): void {
  event.preventDefault()
  event.stopPropagation()
  submit()
}
export function handleModelOAuthPromptKeyDown(event: PromptKeyEvent, submit: () => void): void {
  if (event.key !== 'Enter') return
  event.preventDefault()
  event.stopPropagation()
  // Safari 可能先结束 composition 再派发确认 Enter，此时仍需检查 keyCode。
  if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
  submit()
}
