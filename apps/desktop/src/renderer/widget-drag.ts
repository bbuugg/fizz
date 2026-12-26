type ScreenPoint = Pick<Window, 'screenX' | 'screenY'>
type Pointer = ScreenPoint & { pointerId: number }
type Press = Pointer & Pick<PointerEvent, 'button' | 'isPrimary'> & { currentTarget: Pick<Element, 'setPointerCapture'> }

/** Electron 原生拖拽区会吞掉 hover；用屏幕坐标捕获拖动，避免窗口移动改变局部坐标。 */
export function widgetDragHandle(setPosition: (x: number, y: number) => void) {
  let drag: { id: number; offsetX: number; offsetY: number } | undefined
  return {
    className: 'app-no-drag size-6 rounded-full p-0 text-muted-foreground hover:bg-foreground/10 hover:text-foreground active:bg-foreground/15 active:cursor-grabbing cursor-grab touch-none select-none',
    onPointerDown(e: Press, origin: ScreenPoint = window) {
      if (drag || !e.isPrimary || e.button !== 0) return
      e.currentTarget.setPointerCapture(e.pointerId)
      drag = { id: e.pointerId, offsetX: e.screenX - origin.screenX, offsetY: e.screenY - origin.screenY }
    },
    onPointerMove(e: Pointer) {
      if (drag?.id !== e.pointerId) return
      setPosition(Math.round(e.screenX - drag.offsetX), Math.round(e.screenY - drag.offsetY))
    },
    onLostPointerCapture(e: Pointer) {
      if (drag?.id === e.pointerId) drag = undefined
    }
  }
}
