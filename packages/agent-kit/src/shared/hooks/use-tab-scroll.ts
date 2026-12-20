/**
 * 标签条的横向溢出检测、左右滚动箭头与「激活标签滚回可视区」。
 *
 * 主区域 `PanelGroupHeader` 与文件面板的文件标签条共用（两份行为保持一致）：
 * - 只有内容真的溢出才显示箭头；判定可容纳宽度时把箭头自身占位加回去，否则箭头一出现
 *   视口变窄、永远判成溢出；
 * - 同时观察滚动视口与内容：异步改名、加载字体、侧栏宽度变化都可能改变溢出；
 * - 激活标签切换、容器尺寸变化后把它滚进视口。
 *
 * 约定：标签元素挂 `data-tab-key={key}`；箭头按钮挂 `data-tab-scroll`，且与视口同父
 * （判定可容纳宽度时要扣掉它们的 `offsetWidth`）。
 */
import { useLayoutEffect, useRef, useState } from 'react'

export function useTabScroll(activeKey: string | null) {
  const viewport = useRef<HTMLDivElement>(null)
  const strip = useRef<HTMLDivElement>(null)
  const [edges, setEdges] = useState({ overflow: false, left: false, right: false })
  useLayoutEffect(() => {
    const el = viewport.current
    const content = strip.current
    if (!el || !content) return
    // 判断能否收起箭头时加回它们的实际占位，避免箭头本身使标签条一直溢出。
    let overflow = false
    const measure = () => {
      const left = el.scrollLeft > 1
      const right = el.scrollLeft < el.scrollWidth - el.clientWidth - 1
      const next = { overflow, left, right }
      setEdges((prev) => prev.overflow === next.overflow && prev.left === left && prev.right === right ? prev : next)
    }
    const resize = () => {
      const arrows = el.parentElement?.querySelectorAll<HTMLElement>('[data-tab-scroll]')
      let available = el.clientWidth
      arrows?.forEach((arrow) => { available += arrow.offsetWidth })
      overflow = content.offsetWidth > available + 1
      measure()
      const tab = Array.from(content.querySelectorAll<HTMLElement>('[data-tab-key]')).find(
        (node) => node.dataset.tabKey === activeKey
      )
      tab?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
    }
    const observer = new ResizeObserver(resize)
    observer.observe(el)
    observer.observe(content)
    el.addEventListener('scroll', measure, { passive: true })
    resize()
    return () => {
      observer.disconnect()
      el.removeEventListener('scroll', measure)
    }
  }, [activeKey])
  const scroll = (direction: -1 | 1) => {
    const el = viewport.current
    if (el) el.scrollBy({ left: direction * Math.max(100, el.clientWidth * 0.8), behavior: 'smooth' })
  }
  return { viewport, strip, edges, scroll }
}
