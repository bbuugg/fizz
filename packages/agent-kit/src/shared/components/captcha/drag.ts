/** 只在一次拖动期间监听窗口。捕获失败时，离开滑块仍能在窗口内松手。 */
interface DragOptions {
  view: EventTarget
  knob: EventTarget & Pick<HTMLElement, 'setPointerCapture' | 'releasePointerCapture'>
  pointerId: number
  mouse: boolean
  move: (clientX: number) => void
  end: (clientX: number | null) => void
}

const PRIMARY_BUTTON = 1

export function watchDrag({ view, knob, pointerId, mouse, move, end }: DragOptions) {
  const controller = new AbortController()
  const { signal } = controller
  const dispose = () => {
    if (signal.aborted) return
    controller.abort()
    try {
      knob.releasePointerCapture(pointerId)
    } catch {
      // 指针可能已失效或未捕获。
    }
  }
  const finish = (x: number | null) => {
    if (signal.aborted) return
    dispose()
    end(x)
  }
  const cancel = () => finish(null)
  const handle = (event: Event) => {
    const e = event as PointerEvent
    if (e.pointerId !== pointerId) return
    if (e.type === 'pointerup') return finish(e.clientX)
    if (e.type !== 'pointermove') return cancel()
    // 窗口外松手后重新移入，不能把悬停位置当作松手位置。
    if (mouse && !(e.buttons & PRIMARY_BUTTON)) return cancel()
    move(e.clientX)
  }
  for (const type of ['pointermove', 'pointerup', 'pointercancel']) {
    view.addEventListener(type, handle, { capture: true, signal })
  }
  knob.addEventListener('lostpointercapture', handle, { signal })
  view.addEventListener('blur', cancel, { signal })
  view.addEventListener('pagehide', cancel, { signal })
  try {
    knob.setPointerCapture(pointerId)
  } catch {
    // 继续使用窗口监听。
  }
  return dispose
}
