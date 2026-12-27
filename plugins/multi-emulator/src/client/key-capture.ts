type CaptureEvent = Pick<KeyboardEvent, 'key' | 'keyCode' | 'preventDefault' | 'stopPropagation'>
type CaptureTarget = {
  addEventListener(type: 'keydown', listener: (event: CaptureEvent) => void, capture: boolean): void
  removeEventListener(type: 'keydown', listener: (event: CaptureEvent) => void, capture: boolean): void
}
type CaptureNotifications = {
  loading(message: string): string | number
  dismiss(id: string | number): void
}

/** 绑定会话与提示共用同一个清理入口，结束或卸载时都不遗留监听。 */
export function startKeyCapture(options: {
  target: CaptureTarget
  notify: CaptureNotifications
  message: string
  onBind(code: number): void
  onCancel(): void
}): () => void {
  const { target, notify, onBind, onCancel } = options
  const toastId = notify.loading(options.message)
  let active = true
  const dispose = () => {
    if (!active) return
    active = false
    target.removeEventListener('keydown', onKey, true)
    notify.dismiss(toastId)
  }
  const onKey = (event: CaptureEvent) => {
    event.preventDefault()
    event.stopPropagation()
    if (event.key === 'Escape') {
      dispose()
      onCancel()
      return
    }
    if (!event.keyCode) return
    dispose()
    onBind(event.keyCode)
  }
  target.addEventListener('keydown', onKey, true)
  return dispose
}
