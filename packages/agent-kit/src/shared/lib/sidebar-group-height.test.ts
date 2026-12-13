/** 防回归：归档组收起时就测出自然展开高度，内容 / 容器变化及时更新，不能等拖动后才有动画。只 mock 尺寸和观察器，不创建浏览器或真实 DOM。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { observeSidebarGroupHeight } from './sidebar-group-height'

describe('observeSidebarGroupHeight', () => {
  let resize: () => void
  let naturalHeight: number
  let containerHeight: number
  let padding: number
  let parentPadding: number
  let border: number
  let observe: ReturnType<typeof vi.fn>
  let disconnect: ReturnType<typeof vi.fn>
  let container: HTMLElement
  let content: HTMLElement
  let natural: HTMLElement

  beforeEach(() => {
    naturalHeight = 120
    containerHeight = 600
    padding = 0
    parentPadding = 0
    border = 0
    observe = vi.fn()
    disconnect = vi.fn()
    container = { get clientHeight() { return containerHeight } } as HTMLElement
    content = { parentElement: container } as HTMLElement
    natural = { getBoundingClientRect: () => ({ height: naturalHeight }) } as HTMLElement
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback }
      observe = observe
      disconnect = disconnect
    })
    vi.stubGlobal('getComputedStyle', (element: HTMLElement) => ({
      paddingTop: `${element === content ? padding : parentPadding}px`,
      paddingBottom: `${element === content ? padding : parentPadding}px`,
      borderTopWidth: `${border}px`,
      borderBottomWidth: `${border}px`
    }))
  })

  afterEach(() => vi.unstubAllGlobals())

  it('初次挂载（即使外层收起）立刻测量内层内容，不依赖指针或切换事件', () => {
    const onHeight = vi.fn()
    observeSidebarGroupHeight(content, natural, onHeight)
    expect(onHeight).toHaveBeenCalledExactlyOnceWith(120)
    expect(observe.mock.calls).toEqual([[natural], [container]])
  })

  it('多条归档最多占容器的一半，容器变矮时重新计算', () => {
    naturalHeight = 1000
    const onHeight = vi.fn()
    observeSidebarGroupHeight(content, natural, onHeight)
    expect(onHeight).toHaveBeenLastCalledWith(300)
    containerHeight = 400
    resize()
    expect(onHeight).toHaveBeenLastCalledWith(200)
  })

  it('刷新后异步加载、取消归档、换行或字体变化时跟随自然内容高度', () => {
    naturalHeight = 0
    const onHeight = vi.fn()
    observeSidebarGroupHeight(content, natural, onHeight)
    expect(onHeight).toHaveBeenLastCalledWith(0)
    naturalHeight = 240
    resize()
    expect(onHeight).toHaveBeenLastCalledWith(240)
    naturalHeight = 80
    resize()
    expect(onHeight).toHaveBeenLastCalledWith(80)
  })

  it('展开的 border-box 高度包括本组内边距 / 边框，上限扣掉父容器内边距', () => {
    padding = 4
    border = 1
    parentPadding = 10
    const onHeight = vi.fn()
    observeSidebarGroupHeight(content, natural, onHeight)
    expect(onHeight).toHaveBeenLastCalledWith(130)
    naturalHeight = 1000
    resize()
    expect(onHeight).toHaveBeenLastCalledWith(290)
  })

  it('隐藏的侧栏高度为零时不产生负数，重新显示后恢复目标高度', () => {
    containerHeight = 0
    parentPadding = 4
    const onHeight = vi.fn()
    observeSidebarGroupHeight(content, natural, onHeight)
    expect(onHeight).toHaveBeenLastCalledWith(0)
    containerHeight = 600
    resize()
    expect(onHeight).toHaveBeenLastCalledWith(120)
  })

  it('切换为拖动定高或卸载时能断开观察器', () => {
    const cleanup = observeSidebarGroupHeight(content, natural, vi.fn())
    cleanup()
    expect(disconnect).toHaveBeenCalledOnce()
  })
})
