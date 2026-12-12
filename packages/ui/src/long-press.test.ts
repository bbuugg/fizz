/** 防回归：长按弹抽屉后吞掉抬手 click；滚动、多指与卸载必须取消待触发的长按。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLongPress } from './long-press'

afterEach(() => vi.useRealTimers())

describe('createLongPress', () => {
  it('opens after 500ms and suppresses only the following click', () => {
    vi.useFakeTimers()
    const open = vi.fn()
    const press = createLongPress(open)
    press.start(10, 20)
    vi.advanceTimersByTime(499)
    expect(open).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    press.cancel()
    expect(open).toHaveBeenCalledOnce()
    expect(press.consumeClick()).toBe(true)
    expect(press.consumeClick()).toBe(false)
  })

  it('leaves a short tap untouched', () => {
    vi.useFakeTimers()
    const open = vi.fn()
    const press = createLongPress(open)
    press.start(0, 0)
    vi.advanceTimersByTime(100)
    press.cancel()
    vi.runAllTimers()
    expect(open).not.toHaveBeenCalled()
    expect(press.consumeClick()).toBe(false)
  })

  it('cancels when scrolling beyond the movement tolerance', () => {
    vi.useFakeTimers()
    const open = vi.fn()
    const press = createLongPress(open)
    press.start(10, 20)
    press.move(10, 31)
    vi.runAllTimers()
    expect(open).not.toHaveBeenCalled()
    expect(press.consumeClick()).toBe(false)
  })

  it('cancels a pending press on interruption or unmount', () => {
    vi.useFakeTimers()
    const open = vi.fn()
    const press = createLongPress(open)
    press.start(0, 0)
    press.cancel()
    vi.runAllTimers()
    expect(open).not.toHaveBeenCalled()
  })

  it('resets click suppression when the next gesture begins', () => {
    vi.useFakeTimers()
    const press = createLongPress(vi.fn())
    press.start(0, 0)
    vi.runAllTimers()
    press.cancel()
    press.start(0, 0)
    press.cancel()
    expect(press.consumeClick()).toBe(false)
  })

  it('also suppresses the release click when the system contextmenu fires first', () => {
    vi.useFakeTimers()
    const open = vi.fn()
    const press = createLongPress(open)
    press.start(0, 0)
    vi.advanceTimersByTime(400)
    press.trigger()
    vi.runAllTimers()
    expect(open).toHaveBeenCalledOnce()
    expect(press.consumeClick()).toBe(true)
  })
})
