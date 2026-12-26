/** 防止挂件手柄重新成为吞掉 hover 的原生拖拽区，或窗口移动后重复累计位移。 */
import { expect, it, vi } from 'vitest'
import { widgetDragHandle } from './widget-drag'

it('手柄保留网页命中，捕获主指针并按最初的屏幕偏移移动', () => {
  const move = vi.fn()
  const handle = widgetDragHandle(move)
  expect(handle.className).toContain('app-no-drag')
  const currentTarget = { setPointerCapture: vi.fn() }
  const down = { currentTarget, pointerId: 1, button: 0, isPrimary: true, screenX: 240, screenY: 90 }
  handle.onPointerDown(down, { screenX: 20, screenY: 80 })
  expect(currentTarget.setPointerCapture).toHaveBeenCalledWith(1)
  handle.onPointerMove({ ...down, pointerId: 2 })
  handle.onPointerMove({ ...down, screenX: 260 })
  handle.onPointerMove({ ...down, screenX: 200, screenY: 100 })
  handle.onLostPointerCapture(down)
  handle.onPointerMove(down)
  expect(move.mock.calls).toEqual([[40, 80], [-20, 90]])
})
