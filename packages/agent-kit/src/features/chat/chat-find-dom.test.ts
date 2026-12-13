/** 防回归：切换搜索命中不能滚到旧 Range；懒挂载 / 高亮重排后重定位，用户滚动后停止纠偏。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { revealSearchRange, trackSearchMatch } from './chat-find-dom'

let resize: () => void
let mutate: () => void
let scroll: HTMLElement

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => setTimeout(() => callback(0), 16))
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id))
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe() {}
    disconnect() {}
  })
  vi.stubGlobal('MutationObserver', class {
    constructor(callback: () => void) { mutate = callback }
    observe() {}
    disconnect() {}
  })
  scroll = Object.assign(new EventTarget(), {
    scrollTop: 400, clientHeight: 600, firstElementChild: {},
    getBoundingClientRect: () => ({ top: 100 }),
  }) as unknown as HTMLElement
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('revealSearchRange', () => {
  it('按当前滚动位置居中到具体文字，连续切换仍计算新位置', () => {
    const rect = { top: 900, height: 20, width: 60 }
    const range = { getBoundingClientRect: () => rect } as Range
    expect(revealSearchRange(range, scroll)).toBe(true)
    expect(scroll.scrollTop).toBe(910)
    rect.top = 250
    revealSearchRange(range, scroll)
    expect(scroll.scrollTop).toBe(770)
  })
  it('未挂载 / 零尺寸时不粗略滚到宿主消息，不把范围假装成已定位', () => {
    const range = { getBoundingClientRect: () => ({ top: 0, height: 0, width: 0 }) } as Range
    expect(revealSearchRange(range, scroll)).toBe(false)
    expect(scroll.scrollTop).toBe(400)
  })
})

describe('trackSearchMatch', () => {
  it('等待实际正文挂载，布局变化后重新量文字，稳定后不再抢用户滚动', () => {
    const draw = vi.fn().mockReturnValue(false)
    const dispose = trackSearchMatch(scroll, draw, true)
    vi.advanceTimersByTime(16)
    expect(draw).toHaveBeenLastCalledWith(true)
    draw.mockReturnValue(true)
    mutate()
    vi.advanceTimersByTime(16)
    resize()
    vi.advanceTimersByTime(16)
    expect(draw).toHaveBeenCalledTimes(3)
    vi.advanceTimersByTime(300)
    resize()
    vi.advanceTimersByTime(16)
    expect(draw).toHaveBeenLastCalledWith(false)
    dispose()
  })
  it('快速切换取消旧命中的在途帧，新命中独占滚动', () => {
    const old = vi.fn(() => true)
    const dispose = trackSearchMatch(scroll, old, true)
    dispose()
    const next = vi.fn(() => true)
    const disposeNext = trackSearchMatch(scroll, next, true)
    vi.advanceTimersByTime(16)
    expect(old).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledWith(true)
    disposeNext()
  })
  it('用户滚轮 / 触摸立即取消滚动纠偏，但继续刷新高亮', () => {
    const draw = vi.fn(() => true)
    const onInterrupt = vi.fn()
    const dispose = trackSearchMatch(scroll, draw, true, onInterrupt)
    vi.advanceTimersByTime(16)
    scroll.dispatchEvent(new Event('wheel'))
    resize()
    vi.advanceTimersByTime(16)
    expect(draw).toHaveBeenLastCalledWith(false)
    expect(onInterrupt).toHaveBeenCalledTimes(1)
    dispose()
  })
  it('非跳转的流式更新只刷新一帧，不持续观察每个 token', () => {
    const draw = vi.fn(() => true)
    const previousResize = resize
    const dispose = trackSearchMatch(scroll, draw, false)
    vi.advanceTimersByTime(2000)
    expect(draw).toHaveBeenCalledExactlyOnceWith(false)
    expect(resize).toBe(previousResize)
    dispose()
  })
  it('目标始终未挂载时也有观察上限，关闭后不再执行旧命中', () => {
    const draw = vi.fn(() => false)
    const dispose = trackSearchMatch(scroll, draw, true)
    vi.advanceTimersByTime(1600)
    mutate()
    resize()
    vi.advanceTimersByTime(100)
    expect(draw).toHaveBeenCalledTimes(1)
    dispose()
  })
})
