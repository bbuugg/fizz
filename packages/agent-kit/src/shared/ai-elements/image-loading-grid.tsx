import { useEffect, useRef } from 'react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { imageLoadingLayout } from './image-loading-layout'

// Adapted from a user-provided dot-grid loader.
const ORBS = [
  { rx: 90, ry: 70, sx: 0.7, sy: 1.1, px: 0, py: 0, pulse: 0 },
  { rx: 70, ry: 95, sx: -1.2, sy: 0.8, px: 2, py: 1.5, pulse: 0.35 }
]

export function ImageLoadingGrid() {
  const tr = useT()
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    const motion = window.matchMedia('(prefers-reduced-motion: no-preference)')
    let frame = 0
    let start: number | undefined
    let visible = false
    let lastPaint = -Infinity
    let layout = imageLoadingLayout(element.clientWidth, element.clientHeight)

    const draw = (time: number) => {
      const { width, height, columns, rows, spacing, offsetX, offsetY } = layout
      const focuses = ORBS.map(({ rx, ry, sx, sy, px, py, pulse }) => ({
        x: Math.sin(time * sx + px) * rx * width / 360,
        y: Math.cos(time * sy + py) * ry * height / 360,
        weight: pulse ? (Math.sin(time * pulse) + 1) / 2 : 1
      }))
      context.clearRect(0, 0, width, height)
      for (let i = 0; i < columns * rows; i += 1) {
        const x = offsetX + i % columns * spacing - width / 2
        const y = offsetY + Math.floor(i / columns) * spacing - height / 2
        let intensity = 0
        for (const focus of focuses) {
          const distance = Math.hypot(x - focus.x, y - focus.y)
          intensity += Math.max(0, 1 - distance / 110) ** 1.4 * focus.weight
        }
        intensity = Math.min(1, intensity)
        context.fillStyle = 'currentColor'
        context.globalAlpha = 0.24 + 0.66 * intensity
        context.beginPath()
        context.arc(x + width / 2, y + height / 2, 3 * (0.333 + 0.317 * intensity), 0, 2 * Math.PI)
        context.fill()
      }
    }

    // 只在预览框尺寸变化时读尺寸，不在每个动画帧里触发布局。
    const resize = (width: number, height: number) => {
      layout = imageLoadingLayout(width, height)
      element.width = layout.width
      element.height = layout.height
      draw(0)
    }
    resize(element.clientWidth, element.clientHeight)
    const resizeObserver = new ResizeObserver(([entry]) => {
      resize(entry.contentRect.width, entry.contentRect.height)
    })
    resizeObserver.observe(element)

    const tick = (now: number) => {
      start ??= now
      if (now - lastPaint >= 32) {
        draw((now - start) * 0.0012)
        lastPaint = now
      }
      // Keep the loading state visible for slow images without perpetual motion.
      if (now - start < 4800) frame = requestAnimationFrame(tick)
    }
    const syncMotion = () => {
      cancelAnimationFrame(frame)
      draw(0)
      if (visible && motion.matches && !document.hidden) frame = requestAnimationFrame(tick)
    }
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      syncMotion()
    })
    observer?.observe(element)
    syncMotion()
    motion.addEventListener('change', syncMotion)
    document.addEventListener('visibilitychange', syncMotion)
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      resizeObserver.disconnect()
      motion.removeEventListener('change', syncMotion)
      document.removeEventListener('visibilitychange', syncMotion)
    }
  }, [])

  return (
    <span role="status" className="pointer-events-none absolute inset-0 block overflow-clip rounded-lg bg-muted text-muted-foreground">
      <span className="sr-only">{tr('加载中…')}</span>
      <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 block size-full" />
    </span>
  )
}
