/** 防回归：长列表只创建窗口内的行；变高行、选区和离屏焦点共用同一套窗口化规则。 */
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import source from './virtual-list.tsx?raw'
import { Virtualizer } from '@tanstack/react-virtual'
import { VirtualList, listScrollMargin, retainedRange, type VirtualListState } from './virtual-list'

describe('通用虚拟列表', () => {
  it('模型浮层缩放入场时，深滚动不能把可见窗口挪到悬停行之外', () => {
    const scroll = { scrollTop: 16000, clientTop: 1, getBoundingClientRect: () => ({ top: 100 }) } as HTMLElement
    const root = {
      offsetParent: scroll, offsetTop: 4,
      getBoundingClientRect: () => ({ top: 100 + (1 + 4 - scroll.scrollTop) * 0.95 }),
    } as unknown as HTMLElement
    const list = new Virtualizer({
      count: 1000, estimateSize: () => 32, overscan: 4,
      getScrollElement: () => null, observeElementRect: () => undefined,
      observeElementOffset: () => undefined, scrollToFn: vi.fn(),
      initialRect: { width: 300, height: 256 }, initialOffset: scroll.scrollTop,
      scrollMargin: listScrollMargin(root, scroll), rangeExtractor: range => retainedRange(range, -1, null, 504),
    })
    expect(list.getVirtualIndexes()).toEqual(expect.arrayContaining([500, 504, 507]))
  })

  it('5000 行首屏只调用少量 renderItem，不先创建完整 children', () => {
    const renderItem = vi.fn((item: number) => <button>row-{item}</button>)
    const html = renderToStaticMarkup(<VirtualList
      items={Array.from({ length: 5000 }, (_, i) => i)}
      getItemKey={item => String(item)} estimateSize={32}
      scrollSelector="[data-scroll]" initialHeight={256} renderItem={renderItem}
    />)
    expect(renderItem.mock.calls.length).toBeGreaterThan(0)
    expect(renderItem.mock.calls.length).toBeLessThan(25)
    expect(html).toContain('row-0')
    expect(html).not.toContain('row-4999')
  })

  it('禁用和空列表不调用渲染器', () => {
    const renderItem = vi.fn(() => <span>row</span>)
    for (const items of [[], [1, 2]]) {
      renderToStaticMarkup(<VirtualList items={items} enabled={false}
        getItemKey={String} estimateSize={32} scrollSelector="[data-scroll]" renderItem={renderItem} />)
    }
    expect(renderItem).not.toHaveBeenCalled()
  })

  it('支持混合行高并从记忆的滚动窗口恢复，不先渲染前 500 行', () => {
    const renderItem = vi.fn((item: number) => <span>row-{item}</span>)
    const stateRef: { current: VirtualListState } = {
      current: { offset: 16000, measurements: [], following: false },
    }
    const html = renderToStaticMarkup(<VirtualList
      items={Array.from({ length: 1000 }, (_, i) => i)}
      getItemKey={String} estimateSize={item => item % 2 ? 40 : 24}
      scrollSelector="[data-scroll]" initialHeight={256} renderItem={renderItem} stateRef={stateRef}
    />)
    expect(html).toContain('row-500')
    expect(html).not.toContain('row-0<')
    expect(renderItem.mock.calls.length).toBeLessThan(30)
  })

  it('搜索缩短列表时旧 offset 不会让窗口变成空白', () => {
    const renderItem = vi.fn((item: number) => <span>{item}</span>)
    renderToStaticMarkup(<VirtualList items={[1, 2, 3]} getItemKey={String}
      estimateSize={32} initialHeight={256} scrollSelector="[data-scroll]" renderItem={renderItem}
      stateRef={{ current: { offset: 16000, measurements: [], following: false } }} />)
    expect(renderItem).toHaveBeenCalled()
    expect(renderItem.mock.calls.length).toBeLessThanOrEqual(3)
  })

  it('焦点前后行及整段文字选区保留，索引去重且不越界', () => {
    const range = { startIndex: 100, endIndex: 105, count: 500, overscan: 2 }
    const indices = retainedRange(range, 2, { start: 20, end: 22 })
    expect(indices).toEqual([1, 2, 3, 20, 21, 22, ...Array.from({ length: 10 }, (_, i) => 98 + i)])
    expect(retainedRange({ ...range, startIndex: 0, endIndex: 2 }, 0, null).every(i => i >= 0)).toBe(true)
  })

  it('aria-activedescendant 与真正的 DOM 焦点都保留相邻行', () => {
    const range = { startIndex: 100, endIndex: 105, count: 500, overscan: 2 }
    const indices = retainedRange(range, 10, null, 40)
    expect(indices).toEqual([9, 10, 11, 38, 39, 40, 41, 42, ...Array.from({ length: 10 }, (_, i) => 98 + i)])
  })
})

describe('跟随与导航保留滚动动画', () => {
  it('流式追加贴底走 smooth，不再瞬时跳到末尾', () => {
    expect(source).toContain("followOnAppend: followEnd && following ? 'smooth' : false")
    expect(source).not.toContain("followOnAppend: followEnd && following ? 'auto' : false")
  })
  it('顶部 / 底部步进按钮保留平滑滚动', () => {
    expect(source).toContain("scrollToIndex(0, { align: 'start', behavior: 'smooth' })")
    expect(source).toContain("scrollToIndex(items.length - 1, { align: 'end', behavior: 'smooth' })")
  })
})

describe('变高测量与滚动锚点契约（无 DOM）', () => {
  const create = (offset: number, following: boolean) => new Virtualizer<HTMLElement, HTMLDivElement, string>({
    count: 1000, getItemKey: String, estimateSize: () => 32,
    getScrollElement: () => null, observeElementRect: () => undefined,
    observeElementOffset: () => undefined, scrollToFn: vi.fn(),
    initialRect: { width: 600, height: 256 }, initialOffset: offset,
    anchorTo: following ? 'end' : 'start', followOnAppend: following,
  })

  it('尾部流式行长高时由同一内核补偿贴底，暂停跟随后不移动阅读位置', () => {
    for (const following of [true, false]) {
      const list = create(31744, following)
      list.getVirtualItems()
      list.resizeItem(999, 200)
      expect(list.getTotalSize()).toBe(32168)
      expect(list.scrollOffset).toBe(following ? 31912 : 31744)
    }
  })

  it('视口上方展开改变高度时保留锚点，测量快照可用于重挂载', () => {
    const list = create(16000, false)
    list.getVirtualItems()
    list.resizeItem(0, 96)
    expect(list.scrollOffset).toBe(16064)
    const snapshot = list.takeSnapshot()
    expect(snapshot).toEqual([expect.objectContaining({ key: '0', size: 96 })])
    const restored = create(list.scrollOffset!, false)
    restored.setOptions({ ...restored.options, initialMeasurementsCache: snapshot })
    expect(restored.getTotalSize()).toBe(list.getTotalSize())
    expect(restored.getVirtualItems().some(row => row.index === 500)).toBe(true)
  })
})
