/** 离屏消息只留实测高度；重进视口时重建正文，折叠现场由 MessageFoldStateProvider 保留。 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

// 一个滚动面板共用一颗 IO；长历史不能为每条占位都新建观察器。
const observers = new WeakMap<HTMLElement, { observer: IntersectionObserver; callbacks: Map<Element, (visible: boolean) => void> }>()

function observe(node: HTMLElement, root: HTMLElement, callback: (visible: boolean) => void) {
  let shared = observers.get(root)
  if (!shared) {
    const callbacks = new Map<Element, (visible: boolean) => void>()
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) callbacks.get(entry.target)?.(entry.isIntersecting)
    }, { root, rootMargin: '1200px 0px' })
    shared = { observer, callbacks }
    observers.set(root, shared)
  }
  shared.callbacks.set(node, callback)
  shared.observer.observe(node)
  return () => {
    shared.callbacks.delete(node)
    shared.observer.unobserve(node)
    if (!shared.callbacks.size) { shared.observer.disconnect(); observers.delete(root) }
  }
}

export function DeferredMessage({ id, eager, children }: {
  id: string
  eager: boolean
  children: () => ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(eager)
  const height = useRef(160)
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const scroll = node.closest<HTMLElement>('[data-message-scroll]')
    if (!scroll) { setVisible(true); return }
    return observe(node, scroll, intersecting => {
      // 正在键盘操作或选中文字的消息不能卸载，否则焦点 / 选区会丢。
      const selection = window.getSelection()
      if (!intersecting && (node.contains(document.activeElement) ||
        (selection && !selection.isCollapsed && (node.contains(selection.anchorNode) || node.contains(selection.focusNode))))) return
      if (!intersecting) height.current = node.getBoundingClientRect().height || height.current
      setVisible(intersecting)
    })
  }, [])
  useLayoutEffect(() => {
    const node = ref.current
    if (!node || !(visible || eager)) return
    const scroll = node.closest<HTMLElement>('[data-message-scroll]')
    const measure = () => {
      const rect = node.getBoundingClientRect()
      const previous = height.current
      const next = rect.height || previous
      height.current = next
      // 消息滚动容器主动禁用了浏览器 overflow-anchor；上方占位恢复真实高度时自己补偿。
      // 贴底状态仍交给 Conversation 的跟随逻辑，不在这里争抢。
      if (scroll && next !== previous && rect.top + previous <= scroll.getBoundingClientRect().top &&
        scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop > 2) scroll.scrollTop += next - previous
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [visible, eager])
  return <div ref={ref} data-message-anchor={id}
    style={{ display: 'flow-root', minHeight: visible || eager ? undefined : height.current }}>
    {visible || eager ? children() : null}
  </div>
}
