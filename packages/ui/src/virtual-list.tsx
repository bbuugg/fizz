"use client"

/** 共享的变高窗口化原语：只接数据与滚动宿主，不持有任何业务状态。 */
import {
  Fragment, useCallback, useEffect, useImperativeHandle, useLayoutEffect,
  useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref,
} from 'react'
import {
  defaultRangeExtractor,
  measureElement as measureElementDefault,
  observeElementRect as observeElementRectDefault,
  useVirtualizer,
  type Range,
  type VirtualItem,
  type VirtualizerOptions,
} from '@tanstack/react-virtual'

/**
 * 被 `display:none` 隐藏的行不要参与测量：此时 ResizeObserver 会把尺寸报成 0。
 * 若把 0 写进缓存，切回可见的那几帧里已测过的行会先塌到同一位置再弹开 ——
 * 表现就是 keepMounted 标签页里的列表「某些行闪烁」。
 */
const measureVisibleElement: NonNullable<
  VirtualizerOptions<HTMLElement, HTMLDivElement, string>['measureElement']
> = (element, entry, instance) => {
  if (element.getClientRects().length === 0) {
    const index = instance.indexFromElement(element)
    if (index >= 0) {
      return (
        instance.itemSizeCache.get(instance.options.getItemKey(index)) ??
        instance.options.estimateSize(index)
      )
    }
  }
  return measureElementDefault(element, entry, instance)
}

/**
 * 滚动容器被隐藏时量到的 rect 是 0×0：忽略它，保留上一次的视口尺寸，
 * 免得切回可见时先按 0 高算出一小段范围再补全（同样会闪一下）。
 */
const observeVisibleElementRect: VirtualizerOptions<
  HTMLElement, HTMLDivElement, string
>['observeElementRect'] = (instance, cb) =>
  observeElementRectDefault(instance, rect => {
    const element = instance.scrollElement
    if (rect.width === 0 && rect.height === 0 && element && element.getClientRects().length === 0) {
      return
    }
    cb(rect)
  })

export function listScrollMargin(root: HTMLElement, scroll: HTMLElement) {
  // CommandList 是定位祖先。offsetTop 与 scrollTop 同属布局坐标，浮层缩放不会放大深滚动误差。
  if (root.offsetParent === scroll) return root.offsetTop
  // 其它宿主可能共用滚动区且定位祖先在外层，此时 offsetTop 的原点不同。
  return root.getBoundingClientRect().top - scroll.getBoundingClientRect().top - scroll.clientTop + scroll.scrollTop
}

export interface VirtualListState {
  offset: number
  measurements: VirtualItem<string>[]
  following: boolean
}

export interface VirtualListHandle {
  scrollToStart: () => void
  scrollToEnd: () => void
  holdScroll: () => void
}

/** 保留整个选区及焦点邻居，避免滚动卸载打断复制或 Tab 到下一行。 */
export function retainedRange(range: Range, focus: number, selection: { start: number; end: number } | null, active = -1) {
  const indices = new Set(defaultRangeExtractor(range))
  if (focus >= 0) for (let i = focus - 1; i <= focus + 1; i++) {
    if (i >= 0 && i < range.count) indices.add(i)
  }
  if (selection) for (let i = selection.start; i <= selection.end; i++) {
    if (i >= 0 && i < range.count) indices.add(i)
  }
  // aria-activedescendant 的焦点留在搜索框；跨过一行分组标题仍有下一选项可导航。
  if (active >= 0) for (let i = active - 2; i <= active + 2; i++) {
    if (i >= 0 && i < range.count) indices.add(i)
  }
  return [...indices].sort((a, b) => a - b)
}

export interface VirtualListProps<T> {
  items: readonly T[]
  getItemKey: (item: T, index: number) => string
  renderItem: (item: T, index: number) => ReactNode
  estimateSize: number | ((item: T, index: number) => number)
  /** 从列表根向上寻找；支持同一滚动容器中的多个独立列表。 */
  scrollSelector: string
  enabled?: boolean
  overscan?: number
  initialHeight?: number
  activeKey?: string | null
  /**
   * 是否在 `activeKey` 或视口高度变化时自动滚到 `activeKey`（默认 true）。
   * 传 `activeKey` 仅用于保留离屏行（如 cmdk 鼠标悬停高亮）时传 false，
   * 初始定位交给 `scrollToKey`，键盘移动交给调用方自己的 scrollIntoView。
   */
  scrollToActiveKey?: boolean
  /** Scroll this keyed item into view once it becomes available (e.g. selected model on open). */
  scrollToKey?: string | null
  animateReorder?: boolean
  rowPaddingBottom?: number
  className?: string
  style?: CSSProperties
  followEnd?: boolean
  /** 由宿主保存；收起卸载后仍可恢复测量值和阅读位置。 */
  stateRef?: { current: VirtualListState | undefined }
  apiRef?: Ref<VirtualListHandle>
}

export function VirtualList<T>({
  items, getItemKey, renderItem, estimateSize, scrollSelector, enabled = true,
  overscan = 5, initialHeight = 800, activeKey, scrollToActiveKey = true, animateReorder = false,
  rowPaddingBottom = 0, className, style, followEnd = false, stateRef, apiRef, scrollToKey,
}: VirtualListProps<T>) {
  const rootRef = useRef<HTMLDivElement>(null)
  const initial = useRef(stateRef?.current)
  const [margin, setMargin] = useState(0)
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const [selection, setSelection] = useState<{ start: number; end: number } | null>(null)
  const [following, setFollowing] = useState(initial.current?.following ?? true)
  const followingRef = useRef(following)
  followingRef.current = following
  const nextKeys = useMemo(() => items.map(getItemKey), [items, getItemKey])
  const keysRef = useRef(nextKeys)
  if (keysRef.current.length !== nextKeys.length || nextKeys.some((key, index) => key !== keysRef.current[index])) {
    keysRef.current = nextKeys
  }
  const keys = keysRef.current
  const keyIndex = useMemo(() => new Map(keys.map((key, index) => [key, index])), [keys])
  const getKey = useCallback((index: number) => keys[index]!, [keys])
  const getSize = useCallback((index: number) =>
    (typeof estimateSize === 'number' ? estimateSize : estimateSize(items[index]!, index)) + rowPaddingBottom,
  [estimateSize, items, rowPaddingBottom])
  const getScroll = useCallback(() => rootRef.current?.closest<HTMLElement>(scrollSelector) ?? null, [scrollSelector])
  const focusedIndex = focusedKey === null ? -1 : keyIndex.get(focusedKey) ?? -1
  const activeIndex = activeKey ? keyIndex.get(activeKey) ?? -1 : -1
  const extract = useCallback((range: Range) => retainedRange(range, focusedIndex, selection, activeIndex), [focusedIndex, selection, activeIndex])
  const virtualizer = useVirtualizer<HTMLElement, HTMLDivElement, string>({
    count: items.length, getScrollElement: getScroll, getItemKey: getKey,
    estimateSize: getSize, enabled, overscan, scrollMargin: margin,
    observeElementRect: observeVisibleElementRect,
    measureElement: measureVisibleElement,
    initialRect: { width: 0, height: initialHeight },
    initialOffset: initial.current?.offset ?? 0,
    initialMeasurementsCache: initial.current?.measurements,
    rangeExtractor: extract,
    anchorTo: followEnd && following ? 'end' : 'start',
    // 流式追加时平滑贴底；`auto` 会瞬移，失去原有的滚动动画。
    followOnAppend: followEnd && following ? 'smooth' : false,
    scrollEndThreshold: 2,
    useAnimationFrameWithResizeObserver: true,
  })

  const lastScrollToKeyRef = useRef<string | null>(null)
  useLayoutEffect(() => {
    if (!enabled || !scrollToKey) {
      lastScrollToKeyRef.current = null
      return
    }
    const index = keyIndex.get(scrollToKey)
    if (index === undefined || lastScrollToKeyRef.current === scrollToKey) return
    lastScrollToKeyRef.current = scrollToKey
    virtualizer.scrollToIndex(index, { align: 'auto', behavior: 'auto' })
  }, [enabled, keyIndex, scrollToKey, virtualizer])

  const changeFollowing = useCallback((value: boolean) => {
    followingRef.current = value
    // wheel / 点击展开发生后立即解除内核跟随，不等 React 下一次提交。
    virtualizer.setOptions({ ...virtualizer.options,
      anchorTo: followEnd && value ? 'end' : 'start',
      followOnAppend: followEnd && value ? 'smooth' : false,
    })
    setFollowing(value)
  }, [followEnd, virtualizer])

  const attachRoot = useCallback((node: HTMLDivElement | null) => {
    rootRef.current = node
    // 外部宿主可能已经滚过（尤其是同一 Git 面板中的第二段列表），挂载不能把它重置到 0。
    if (node && !initial.current) virtualizer.scrollOffset = getScroll()?.scrollTop ?? 0
  }, [getScroll, virtualizer])

  useImperativeHandle(apiRef, () => ({
    scrollToStart: () => { changeFollowing(false); virtualizer.scrollToIndex(0, { align: 'start', behavior: 'smooth' }) },
    scrollToEnd: () => { changeFollowing(true); if (items.length) virtualizer.scrollToIndex(items.length - 1, { align: 'end', behavior: 'smooth' }) },
    holdScroll: () => { changeFollowing(false); virtualizer.cancelScroll() },
  }), [virtualizer, items.length, changeFollowing])

  // 只在卸载时拍测量快照，不在每次滚动时复制整份缓存。
  useLayoutEffect(() => () => {
    if (stateRef) stateRef.current = {
      offset: virtualizer.scrollOffset ?? 0,
      measurements: virtualizer.takeSnapshot(), following: followingRef.current,
    }
  }, [stateRef, virtualizer])

  useLayoutEffect(() => {
    if (!enabled) return
    const root = rootRef.current
    const scroll = getScroll()
    if (!root || !scroll) return
    let frame = 0
    const measure = () => {
      frame = 0
      // 隐藏（display:none）时 rect 全是 0：保留上一次的 scrollMargin，等重新可见再量。
      if (root.getClientRects().length === 0) return
      const nextMargin = listScrollMargin(root, scroll)
      setMargin(previous => Math.abs(previous - nextMargin) < 0.5 ? previous : nextMargin)
      // 宽度 / 字号变化由行级观察器重测；保留离屏高度，避免整表退回估值挪走阅读锚点。
    }
    const update = () => { if (!frame) frame = requestAnimationFrame(measure) }
    const observer = new ResizeObserver(update)
    // 上方兄弟列表伸缩也会移动本列表起点。
    for (let node: HTMLElement | null = root; node; node = node.parentElement) {
      observer.observe(node)
      if (node === scroll) break
    }
    measure()
    return () => { observer.disconnect(); cancelAnimationFrame(frame) }
  }, [enabled, getScroll, virtualizer])

  useEffect(() => {
    if (!enabled) return
    const root = rootRef.current
    if (!root) return
    const document = root.ownerDocument
    const rowIndex = (node: Node | null) => {
      const element = node?.nodeType === 1 ? node as Element : node?.parentElement
      const row = element?.closest<HTMLElement>('[data-virtual-row]')
      return row && row.parentElement === root ? Number(row.dataset.index) : null
    }
    const update = () => {
      const value = document.getSelection()
      let next: { start: number; end: number } | null = null
      if (value && !value.isCollapsed) {
        const a = rowIndex(value.anchorNode)
        const b = rowIndex(value.focusNode)
        if (a !== null || b !== null) next = {
          start: Math.min(a ?? 0, b ?? items.length - 1),
          end: Math.max(a ?? 0, b ?? items.length - 1),
        }
      }
      setSelection(previous => previous?.start === next?.start && previous?.end === next?.end ? previous : next)
    }
    document.addEventListener('selectionchange', update)
    return () => document.removeEventListener('selectionchange', update)
  }, [enabled, items.length])

  useEffect(() => {
    if (!enabled || !followEnd) return
    const scroll = getScroll()
    if (!scroll) return
    let lastTop = scroll.scrollTop
    let lastHeight = scroll.scrollHeight
    let touchY = 0
    const pause = () => { changeFollowing(false); virtualizer.cancelScroll() }
    const wheel = (event: WheelEvent) => { if (event.deltaY < 0) pause() }
    const touchStart = (event: TouchEvent) => { touchY = event.touches[0]?.clientY ?? 0 }
    const touchMove = (event: TouchEvent) => {
      const y = event.touches[0]?.clientY ?? touchY
      if (y > touchY + 2) pause()
      touchY = y
    }
    const onScroll = () => {
      const top = scroll.scrollTop
      const height = scroll.scrollHeight
      if (top < lastTop - 2 && height >= lastHeight) changeFollowing(false)
      else if (top > lastTop && height === lastHeight && height - top - scroll.clientHeight <= 2) changeFollowing(true)
      lastTop = top
      lastHeight = height
    }
    scroll.addEventListener('wheel', wheel, { passive: true })
    scroll.addEventListener('touchstart', touchStart, { passive: true })
    scroll.addEventListener('touchmove', touchMove, { passive: true })
    scroll.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scroll.removeEventListener('wheel', wheel)
      scroll.removeEventListener('touchstart', touchStart)
      scroll.removeEventListener('touchmove', touchMove)
      scroll.removeEventListener('scroll', onScroll)
    }
  }, [enabled, followEnd, getScroll, virtualizer, changeFollowing])

  const positioned = useRef<{ key: string; height: number } | null>(null)
  const viewportHeight = virtualizer.scrollRect?.height ?? initialHeight
  const restored = useRef(false)
  useLayoutEffect(() => {
    if (!enabled || restored.current || !virtualizer.scrollElement) return
    restored.current = true
    if (followEnd && followingRef.current && items.length) {
      virtualizer.scrollToIndex(items.length - 1, { align: 'end' })
    }
  }, [enabled, followEnd, items.length, margin, virtualizer])
  useLayoutEffect(() => {
    if (!enabled || !scrollToActiveKey) { positioned.current = null; return }
    if (!activeKey || !virtualizer.scrollElement ||
      (positioned.current?.key === activeKey && positioned.current.height === viewportHeight)) return
    const index = keyIndex.get(activeKey)
    if (index === undefined) return
    positioned.current = { key: activeKey, height: viewportHeight }
    virtualizer.scrollToIndex(index, { align: 'auto' })
  }, [enabled, scrollToActiveKey, activeKey, keyIndex, margin, viewportHeight, virtualizer])

  const rows = virtualizer.getVirtualItems()
  const previous = useRef<{ keys: string[]; starts: Map<string, number>; offset: number } | null>(null)
  useLayoutEffect(() => {
    const prior = previous.current
    const offset = virtualizer.scrollOffset ?? 0
    previous.current = { keys, starts: new Map(rows.map(row => [row.key, row.start])), offset }
    if (!animateReorder || !prior || prior.keys === keys || Math.abs(prior.offset - offset) > 1 ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const reordered = keys.some((key, i) => prior.keys[i] !== key)
    if (!reordered) return
    const known = new Set(prior.keys)
    for (const row of rows) {
      const node = virtualizer.elementsCache.get(row.key)
      if (!node?.animate) continue
      const start = prior.starts.get(row.key)
      if (start !== undefined && start !== row.start) node.animate([
        { transform: `translateY(${start - row.start}px)` }, { transform: 'none' },
      ], { duration: 180, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)' })
      else if (!known.has(row.key)) node.animate([
        { opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' },
      ], { duration: 140, easing: 'ease-out' })
    }
  })

  return <div ref={attachRoot} className={className}
    style={{ flexShrink: 0, overflowAnchor: 'none', ...style }}
    onBlurCapture={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) setFocusedKey(null)
    }}>
    {enabled && <>
      {rows.map((row, position) => <Fragment key={row.key}>
        <div aria-hidden="true" style={{ height: Math.max(0, row.start - (position ? rows[position - 1]!.end : margin)) }} />
        <div data-virtual-row="" data-row-key={row.key} data-index={row.index}
          ref={virtualizer.measureElement}
          style={{ display: 'flow-root', paddingBottom: rowPaddingBottom }}
          onFocusCapture={() => setFocusedKey(row.key)}>
          {renderItem(items[row.index]!, row.index)}
        </div>
      </Fragment>)}
      <div aria-hidden="true" style={{ height: Math.max(0, virtualizer.getTotalSize() - ((rows.at(-1)?.end ?? margin) - margin)) }} />
    </>}
  </div>
}
