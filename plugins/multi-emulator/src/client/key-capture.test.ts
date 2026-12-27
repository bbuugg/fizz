/** 防止按键绑定提示挤动列表，以及绑定完成、取消或卸载后 loading toast / 监听残留。 */
import { describe, expect, it, vi } from 'vitest'
import { startKeyCapture } from './key-capture'

function setup() {
  let listener: ((event: KeyboardEvent) => void) | undefined
  const target = {
    addEventListener: vi.fn((_type: string, handler: (event: KeyboardEvent) => void) => { listener = handler }),
    removeEventListener: vi.fn(() => { listener = undefined })
  }
  const notify = { loading: vi.fn(() => 'capture-toast'), dismiss: vi.fn() }
  const onBind = vi.fn()
  const onCancel = vi.fn()
  const dispose = startKeyCapture({ target, notify, message: 'press a key', onBind, onCancel })
  const press = (key: string, keyCode: number) => {
    const event = { key, keyCode, preventDefault: vi.fn(), stopPropagation: vi.fn() }
    listener?.(event as unknown as KeyboardEvent)
    return event
  }
  return { target, notify, onBind, onCancel, dispose, press }
}

describe('startKeyCapture', () => {
  it('等待按键时通过宿主显示 loading toast', () => {
    const { notify, dispose } = setup()
    expect(notify.loading).toHaveBeenCalledExactlyOnceWith('press a key')
    expect(notify.dismiss).not.toHaveBeenCalled()
    dispose()
  })

  it('有效按键绑定后关闭自己的提示且停止捕获后续按键', () => {
    const { notify, onBind, onCancel, press, dispose } = setup()
    const event = press('a', 65)
    expect(onBind).toHaveBeenCalledExactlyOnceWith(65)
    expect(onCancel).not.toHaveBeenCalled()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(event.stopPropagation).toHaveBeenCalledOnce()
    expect(notify.dismiss).toHaveBeenCalledExactlyOnceWith('capture-toast')
    press('b', 66)
    dispose()
    expect(onBind).toHaveBeenCalledOnce()
    expect(notify.dismiss).toHaveBeenCalledOnce()
  })

  it('Esc 取消绑定并关闭提示', () => {
    const { notify, onBind, onCancel, press } = setup()
    press('Escape', 27)
    expect(onCancel).toHaveBeenCalledOnce()
    expect(onBind).not.toHaveBeenCalled()
    expect(notify.dismiss).toHaveBeenCalledExactlyOnceWith('capture-toast')
  })

  it('无效按键继续等待，不关闭提示', () => {
    const { notify, onBind, onCancel, press, dispose } = setup()
    press('Unidentified', 0)
    expect(onBind).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
    expect(notify.dismiss).not.toHaveBeenCalled()
    press('Enter', 13)
    expect(onBind).toHaveBeenCalledExactlyOnceWith(13)
    dispose()
  })

  it('切换绑定项、再次点击取消或卸载时清理提示与捕获监听，重复清理安全', () => {
    const { target, notify, onBind, onCancel, press, dispose } = setup()
    dispose()
    dispose()
    press('a', 65)
    expect(notify.dismiss).toHaveBeenCalledExactlyOnceWith('capture-toast')
    expect(target.removeEventListener).toHaveBeenCalledOnce()
    expect(target.removeEventListener).toHaveBeenCalledWith('keydown', expect.any(Function), true)
    expect(onBind).not.toHaveBeenCalled()
    expect(onCancel).not.toHaveBeenCalled()
  })
})
