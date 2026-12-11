/** 防回归：方向 / 翻页键按下即响应、长按连发，松手 / 取消后不再发送，也不重复计算补发的 click。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMobileKeyRepeat } from './terminal-mobile-key-repeat'
import { NO_MODS, specialSeq } from './terminal-mobile-keys'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('终端虚拟按键连发', () => {
  it.each([
    ['ArrowUp', '\x1b[A'],
    ['ArrowDown', '\x1b[B'],
    ['ArrowLeft', '\x1b[D'],
    ['ArrowRight', '\x1b[C'],
    ['PageUp', '\x1b[5~'],
    ['PageDown', '\x1b[6~']
  ])('%s 长按重复发送对应的终端序列，松手即停', (token, sequence) => {
    const send = vi.fn()
    const key = createMobileKeyRepeat(() => send(specialSeq(token, NO_MODS)))
    key.start(1)
    vi.advanceTimersByTime(540)
    key.stop(1)
    key.click(1)
    vi.advanceTimersByTime(1000)
    expect(send.mock.calls).toEqual([[sequence], [sequence], [sequence], [sequence]])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('按下立即发送一次，400ms 后开始每 70ms 连发', () => {
    const press = vi.fn()
    const key = createMobileKeyRepeat(press)
    key.start(1)
    expect(press).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(399)
    expect(press).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(press).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(210)
    expect(press).toHaveBeenCalledTimes(5)
    key.stop(1)
  })

  it('短按只发送一次，松手补发的 click 不会再发送', () => {
    const press = vi.fn()
    const key = createMobileKeyRepeat(press)
    key.start(1)
    vi.advanceTimersByTime(100)
    key.stop(1)
    key.click(1)
    vi.advanceTimersByTime(1000)
    expect(press).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('长按期间持续发送，松手后立即停止且不会多发一次', () => {
    const press = vi.fn()
    const key = createMobileKeyRepeat(press)
    key.start(1)
    vi.advanceTimersByTime(1000)
    expect(press).toHaveBeenCalledTimes(10)
    key.stop(1)
    key.click(1)
    vi.advanceTimersByTime(1000)
    expect(press).toHaveBeenCalledTimes(10)
    expect(vi.getTimerCount()).toBe(0)
  })

  it.each([100, 600])('%sms 时取消触摸或丢失捕获，连发定时器立即清理', (elapsed) => {
    const press = vi.fn()
    const key = createMobileKeyRepeat(press)
    key.start(1)
    vi.advanceTimersByTime(elapsed)
    key.stop(1)
    const count = press.mock.calls.length
    vi.advanceTimersByTime(1000)
    key.click(1)
    expect(press).toHaveBeenCalledTimes(count)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('第二根手指不会重启连发，也不能停止第一根手指的按键', () => {
    const press = vi.fn()
    const key = createMobileKeyRepeat(press)
    key.start(1)
    key.start(2)
    key.stop(2)
    vi.advanceTimersByTime(400)
    expect(press).toHaveBeenCalledTimes(2)
    key.stop(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('失焦、隐藏或卸载时可无条件取消，下一次按下仍正常', () => {
    const press = vi.fn()
    const key = createMobileKeyRepeat(press)
    key.start(1)
    key.stop()
    vi.advanceTimersByTime(1000)
    expect(press).toHaveBeenCalledTimes(1)
    key.start(2)
    expect(press).toHaveBeenCalledTimes(2)
    key.stop(2)
    key.click(1)
    expect(press).toHaveBeenCalledTimes(2)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('键盘和辅助技术产生的 click 不会被上一次触摸吞掉', () => {
    const press = vi.fn()
    const key = createMobileKeyRepeat(press)
    key.start(1)
    key.stop(1)
    key.click(0)
    expect(press).toHaveBeenCalledTimes(2)
    key.click(1)
    expect(press).toHaveBeenCalledTimes(2)
    key.click(0)
    expect(press).toHaveBeenCalledTimes(3)
  })

  it('没有 pointerdown 的 click 仍可触发原生按钮', () => {
    const press = vi.fn()
    const key = createMobileKeyRepeat(press)
    key.click(0)
    key.click(1)
    expect(press).toHaveBeenCalledTimes(2)
  })

  it.each([1, 2])('第 %s 次发送导致取消或卸载，也不会留下后续定时器', (cancelAt) => {
    const press = vi.fn(() => {
      if (press.mock.calls.length === cancelAt) key.stop()
    })
    const key = createMobileKeyRepeat(press)
    key.start(1)
    vi.advanceTimersByTime(1000)
    expect(press).toHaveBeenCalledTimes(cancelAt)
    expect(vi.getTimerCount()).toBe(0)
  })
})
