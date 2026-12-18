/** 防止扩展侧栏丢失松手事件后继续跟随鼠标，或中断时误提交。 */
import { describe, expect, it, vi } from 'vitest'
import { watchDrag } from './drag'

function setup(failCapture = false) {
  const view = new EventTarget()
  const knob = Object.assign(new EventTarget(), {
    setPointerCapture: vi.fn(() => {
      if (failCapture) throw new Error('capture unavailable')
    }),
    releasePointerCapture: vi.fn()
  })
  const move = vi.fn()
  const end = vi.fn()
  const dispose = watchDrag({ view, knob, pointerId: 1, mouse: true, move, end })
  function send(type: string, fields = {}) {
    const target = type === 'lostpointercapture' ? knob : view
    target.dispatchEvent(Object.assign(new Event(type), { pointerId: 1, buttons: 1, clientX: 50, ...fields }))
  }
  return { send, move, end, dispose, knob }
}

describe('滑块拖动', () => {
  it.each([true, false])('窗口松手用最终坐标，仅提交一次，捕获失败=%s', (fail) => {
    const { send, move, end } = setup(fail)
    send('pointermove')
    send('pointerup', { clientX: 75 })
    send('lostpointercapture')
    send('pointerup')
    send('pointermove')
    expect(move.mock.calls).toEqual([[50]])
    expect(end.mock.calls).toEqual([[75]])
  })

  it.each(['pointermove', 'pointercancel', 'lostpointercapture', 'blur', 'pagehide'])('%s 中断后不再跟随或提交', (type) => {
    const { send, move, end } = setup()
    send(type, { buttons: 0 })
    send('pointermove')
    send('pointerup')
    expect(move).not.toHaveBeenCalled()
    expect(end.mock.calls).toEqual([[null]])
  })

  it('忽略其他指针，换题或卸载清理捕获和监听', () => {
    const { send, move, end, dispose, knob } = setup()
    send('pointermove', { pointerId: 2 })
    send('pointerup', { pointerId: 2 })
    dispose()
    send('pointerup')
    expect(knob.releasePointerCapture).toHaveBeenCalledWith(1)
    expect(move).not.toHaveBeenCalled()
    expect(end).not.toHaveBeenCalled()
  })
})
