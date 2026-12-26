import * as React from 'react'
import type { MotionRef } from './walk'

// 相机投影下，坐姿臀部在画布高度的约 2/3 处。
function contact(stage: HTMLButtonElement) {
  const r = stage.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height * .67 }
}

function findEdge(stage: HTMLButtonElement, { x, y } = contact(stage)) {
  let nearest: Element | null = null
  let distance = 33
  const overlay = stage.closest('.wheat-fox')
  for (const dy of [0, 17, 34]) {
    for (const node of document.elementsFromPoint(x, y + dy)) {
      if (node.contains(stage) || overlay?.contains(node)) continue
      const r = node.getBoundingClientRect()
      const gap = Math.abs(r.top - y)
      if (r.height < 20 || r.width < 76 || gap >= distance || x < r.left + 24 || x > r.right - 24) continue
      const style = getComputedStyle(node)
      if (!parseFloat(style.borderTopWidth) && style.boxShadow === 'none' &&
          !node.matches('textarea, input, button, [role="toolbar"], [role="tablist"]') &&
          (style.backgroundColor === 'rgba(0, 0, 0, 0)' || !parseFloat(style.borderTopLeftRadius))) continue
      nearest = node
      distance = gap
    }
  }
  return nearest
}

/** 只在散步开始时探测附近的边，不在动画帧里遍历页面。 */
export function nearbySeat(stage: HTMLButtonElement, pos: { x: number; y: number; maxX: number; maxY: number }) {
  const p = contact(stage)
  for (const dx of [90, -90, 155, -155]) {
    const x = pos.x + dx
    if (x < 0 || x > pos.maxX) continue
    const edge = findEdge(stage, { x: p.x + dx, y: p.y })
    if (!edge) continue
    const y = pos.y + edge.getBoundingClientRect().top - p.y
    if (y >= 0 && y <= pos.maxY) return { x, y }
  }
}

export function usePerch(ref: MotionRef) {
  const [seat, setSeat] = React.useState<{ stage: HTMLButtonElement; edge: Element; fraction: number } | null>(null)
  const delay = React.useRef(0)
  function leave() {
    window.clearTimeout(delay.current)
    setSeat(null)
  }
  function settle(stage: HTMLButtonElement, keyboard = false) {
    leave()
    function attach() {
      if (!stage.isConnected || !stage.querySelector('canvas')) return
      const edge = findEdge(stage)
      if (!edge) return
      const r = edge.getBoundingClientRect()
      setSeat({ stage, edge, fraction: (contact(stage).x - r.left) / r.width })
    }
    // 连按方向键时不反复吸回同一条边。
    if (keyboard) delay.current = window.setTimeout(attach, 320)
    else attach()
  }
  React.useEffect(() => () => window.clearTimeout(delay.current), [])
  React.useLayoutEffect(() => {
    if (!seat) return
    const { edge, stage, fraction } = seat
    let frame = 0
    function follow() {
      frame = 0
      const control = ref.current
      if (!control || document.hidden) return
      const r = edge.getBoundingClientRect()
      const p = contact(stage)
      const b = control.bounds()
      const cx = r.left + fraction * r.width
      const x = b.x + cx - p.x, y = b.y + r.top - p.y
      // 标签切换、被滚动容器裁掉或超出可移动区域时松开，不追到屏幕外。
      if (r.width < 76 || r.height < 20 || x < -1 || x > b.maxX + 1 || y < -1 || y > b.maxY + 1 ||
          !document.elementsFromPoint(cx, r.top + 4).includes(edge)) {
        setSeat(null)
        return
      }
      if (Math.abs(x - b.x) + Math.abs(y - b.y) > .25) control.moveTo(x, y)
    }
    function schedule() { if (!frame) frame = requestAnimationFrame(follow) }
    follow()
    document.addEventListener('scroll', schedule, true)
    window.addEventListener('resize', schedule)
    // 内容更新也会移动边缘，即使元素本身尺寸不变。仅坐下期间低频校正。
    const timer = window.setInterval(schedule, 400)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('scroll', schedule, true)
      window.removeEventListener('resize', schedule)
      cancelAnimationFrame(frame)
    }
  }, [seat, ref])
  return { seated: !!seat, leave, settle }
}
