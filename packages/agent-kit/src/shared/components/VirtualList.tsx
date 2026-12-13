/**
 * 定高会话行窗口化；滚动归现有 SidebarGroup，选中远处条目时先定位再挂载。
 *
 * ## 重排动画：只动**已挂载**的行，且只用 transform
 *
 * 归档 / 取消归档 / 置顶会改变顺序，用户希望看到行「滑过去」。以前的标准做法是逐行
 * `getBoundingClientRect()` 测位置、再把高度 / 位置交给动画库逐帧插值 —— 长清单上每帧都在
 * 量布局（还会连带整个侧栏重排），拖一下归档区就卡，所以这套被拿掉了。
 *
 * 现在位移直接由**下标差 × 行高**算出来（`reorder-shifts.ts`，不吃 DOM），只对看得见的
 * 那十几行跑一次 `element.animate()`：transform / opacity 走合成器，不触发重排，也不进
 * React 状态（不引起重渲染）。三条边界：
 * - 顺序没变（滚动换批 / 流式重渲染）什么都不做；
 * - 行高刚量出来那一帧不算（旧位移会算错）；
 * - 滚动导致的新行不补进场动画，否则每滚一行闪一下。
 * 调用方还能整个关掉（`animateReorder={false}`，比如搜索输入中逐个字符过滤时）。
 */
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { reorderShifts } from '@fizz/agent-kit/shared/lib/reorder-shift'
import { virtualRange } from '@fizz/agent-kit/shared/lib/virtual-range'

/** 系统开了「减少动态效果」就不补动画（`matchMedia` 在 SSR / 老 WebView 上可能没有） */
function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
}

export function VirtualList<T extends { id: string }>({ items, renderItem, estimatedHeight, activeId, enabled = true, animateReorder = true }: {
  items: T[]
  renderItem: (item: T) => ReactNode
  estimatedHeight: number
  activeId?: string | null
  enabled?: boolean
  /** 顺序变化时补滑动动画；调用方可以关掉（搜索输入逐字符过滤时每帧都变，别抖） */
  animateReorder?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, height: 800, rowHeight: estimatedHeight })
  const scrollerRef = useRef<HTMLElement | null>(null)
  const positionedRef = useRef<{ id: string; height: number } | null>(null)
  const [focusedId, setFocusedId] = useState<string | null>(null)
  useLayoutEffect(() => {
    if (!enabled) return
    const node = ref.current
    const scroll = node?.closest<HTMLElement>('[data-sidebar-group-content]')
    if (!node || !scroll) return
    scrollerRef.current = scroll
    let frame = 0
    const measure = () => {
      frame = 0
      const sample = node.querySelector<HTMLElement>('[data-virtual-row]')
      const measured = sample?.getBoundingClientRect().height ?? 0
      const top = scroll.getBoundingClientRect().top - node.getBoundingClientRect().top
      setView(previous => {
        const rowHeight = measured > 0 ? measured : previous.rowHeight
        const height = scroll.clientHeight
        return previous.top === top && previous.height === height && previous.rowHeight === rowHeight
          ? previous : { top, height, rowHeight }
      })
    }
    const update = () => { if (!frame) frame = requestAnimationFrame(measure) }
    const observer = new ResizeObserver(update)
    observer.observe(scroll)
    observer.observe(node)
    const sample = node.querySelector<HTMLElement>('[data-virtual-row]')
    if (sample) observer.observe(sample)
    scroll.addEventListener('scroll', update, { passive: true })
    measure()
    return () => { observer.disconnect(); scroll.removeEventListener('scroll', update); cancelAnimationFrame(frame) }
  }, [enabled, items.length])

  useLayoutEffect(() => {
    if (!enabled) { positionedRef.current = null; return }
    if (!activeId || (positionedRef.current?.id === activeId && positionedRef.current.height === view.rowHeight)) return
    const scroll = scrollerRef.current
    const index = items.findIndex(item => item.id === activeId)
    if (!scroll || index < 0) return
    positionedRef.current = { id: activeId, height: view.rowHeight }
    const node = ref.current
    if (!node) return
    const offset = node.getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop
    const top = offset + index * view.rowHeight
    if (top < scroll.scrollTop || top + view.rowHeight > scroll.scrollTop + scroll.clientHeight) {
      scroll.scrollTop = Math.max(0, top - (scroll.clientHeight - view.rowHeight) / 2)
      setView(previous => ({ ...previous, top: scroll.scrollTop - offset }))
    }
    // 清单刷新不抢用户的滚动位置，只在选中项变化 / 分组展开时定位。
  }, [activeId, enabled, items, view.rowHeight])

  /** 上一次提交的顺序 / 行高 / 滚动位置：用来区分「列表真的重排了」与「只是滚动换了批」 */
  const previousRef = useRef<{ ids: string[]; rowHeight: number; scrollTop: number } | null>(null)
  useLayoutEffect(() => {
    const ids = items.map((item) => item.id)
    const scrollTop = scrollerRef.current?.scrollTop ?? 0
    const previous = previousRef.current
    previousRef.current = { ids, rowHeight: view.rowHeight, scrollTop }
    const node = ref.current
    // 首次提交 / 关掉动画 / 行高刚量出来（这时按旧行高算的位移是错的）都不补
    if (!node || !previous || !enabled || !animateReorder) return
    if (previous.rowHeight !== view.rowHeight) return
    const shifts = reorderShifts(previous.ids, ids)
    if (shifts.size === 0 || prefersReducedMotion()) return
    // 滚动换批的新行不淡入，否则每滚一行闪一下；列表自身变化（归档 / 置顶）才补进场
    const scrolled = Math.abs(scrollTop - previous.scrollTop) > 1
    const known = new Set(previous.ids)
    node.querySelectorAll<HTMLElement>('[data-virtual-row]').forEach((row) => {
      const id = row.dataset.rowId
      if (!id) return
      if (!known.has(id)) {
        if (scrolled) return
        row.animate(
          [{ opacity: 0, transform: 'translateY(-4px)' }, { opacity: 1, transform: 'none' }],
          { duration: 140, easing: 'ease-out' },
        )
        return
      }
      const shift = shifts.get(id)
      if (!shift) return
      row.animate(
        [
          { transform: `translateY(${shift * view.rowHeight}px)` },
          { transform: 'translateY(0)' },
        ],
        { duration: 180, easing: 'cubic-bezier(0.22, 0.61, 0.36, 1)' },
      )
    })
  }, [items, enabled, animateReorder, view.rowHeight])

  const range = virtualRange(items.length, view.rowHeight, view.top, view.height)
  const indices = Array.from({ length: range.end - range.start }, (_, i) => range.start + i)
  const focusedIndex = focusedId ? items.findIndex(item => item.id === focusedId) : -1
  if (focusedIndex >= 0 && (focusedIndex < range.start || focusedIndex >= range.end)) {
    indices.push(focusedIndex)
    indices.sort((a, b) => a - b)
  }
  return <div ref={ref} style={{ flexShrink: 0 }} onBlurCapture={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocusedId(null)
  }}>
    {enabled && <>
      {indices.map((index, position) => {
        const item = items[index]!
        const gap = index - (position ? indices[position - 1]! + 1 : 0)
        return <Fragment key={item.id}>
          <div aria-hidden="true" style={{ height: gap * view.rowHeight }} />
          <div data-virtual-row="" data-row-id={item.id} style={{ paddingBottom: 2 }} onFocusCapture={() => setFocusedId(item.id)}>{renderItem(item)}</div>
        </Fragment>
      })}
      <div aria-hidden="true" style={{ height: (items.length - (indices.at(-1) ?? -1) - 1) * view.rowHeight }} />
    </>}
  </div>
}
