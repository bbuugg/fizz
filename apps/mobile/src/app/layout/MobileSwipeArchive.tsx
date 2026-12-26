"use client";

/** 首页单向归档：原生横向滚动负责跟手 / 回弹，列表自身负责归档后的高度收起。 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Archive } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

import { archiveSwipeProgress } from './swipe-archive'

export function MobileSwipeArchive({
  children,
  label,
  disabled = false,
  reducedMotion,
  onArchive
}: {
  children: ReactNode
  label: string
  disabled?: boolean
  reducedMotion: boolean
  /** 业务侧确认是否真的归档；失败时恢复原行。 */
  onArchive: () => Promise<boolean>
}) {
  const trackRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const busyRef = useRef(false)
  const armedRef = useRef(false)
  const suppressClickRef = useRef(false)
  const mountedRef = useRef(true)
  const animationRef = useRef<Animation | null>(null)
  const [ready, setReady] = useState(false)
  /** 只有真正滑出归档区才露出归档渐变；静止时保持与页面同色，避免圆角/亚像素边缘漏出绿线 */
  const [revealed, setRevealed] = useState(false)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      animationRef.current?.cancel()
    }
  }, [])

  const commit = async (): Promise<void> => {
    const track = trackRef.current
    const content = contentRef.current
    if (!track || !content || disabled || busyRef.current) return
    busyRef.current = true
    setBusy(true)
    let succeeded = false
    try {
      // 不直接删 DOM；数据更新后交给 MobileAnimatedList 收起并补位。
      if (!reducedMotion) {
        const animation = content.animate(
          [{ transform: 'translateX(0)' }, { transform: `translateX(-${Math.max(0, track.clientWidth - track.scrollLeft)}px)` }],
          { duration: 160, easing: 'ease-out', fill: 'forwards' }
        )
        animationRef.current = animation
        await animation.finished
      }
      if (!mountedRef.current) return
      succeeded = await onArchive()
    } finally {
      if (mountedRef.current && !succeeded) {
        animationRef.current?.cancel()
        animationRef.current = null
        armedRef.current = false
        busyRef.current = false
        setBusy(false)
        setReady(false)
        setRevealed(false)
        track.scrollTo({ left: 0, behavior: reducedMotion ? 'instant' : 'smooth' })
      }
    }
  }

  return (
    <div className={cn('relative overflow-hidden text-primary-foreground', revealed ? 'bg-gradient-to-r from-transparent to-primary' : 'bg-background')} aria-busy={busy || undefined}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 flex w-24 flex-col items-center justify-center gap-1">
        <Archive className={cn('size-6 transition-transform motion-reduce:transition-none', ready && !reducedMotion && 'scale-125')} />
        <span className="text-xs font-medium">{label}</span>
      </div>
      <div
        ref={trackRef}
        dir="ltr"
        tabIndex={-1}
        className={cn('mobile-swipe-archive-track relative grid snap-x snap-mandatory grid-flow-col auto-cols-[100%] overflow-x-auto overflow-y-hidden overscroll-x-none', (disabled || busy) && 'overflow-x-hidden')}
        onTouchStartCapture={() => {
          if (disabled || busyRef.current) return
          armedRef.current = true
          suppressClickRef.current = false
        }}
        onWheelCapture={() => { if (!disabled && !busyRef.current) armedRef.current = true }}
        onScroll={(event) => {
          if (disabled || busyRef.current) return
          const track = event.currentTarget
          const progress = archiveSwipeProgress(track.scrollLeft, track.clientWidth)
          setReady(progress.ready)
          setRevealed(track.scrollLeft > 0)
          if (track.scrollLeft > 8) suppressClickRef.current = true
          if (armedRef.current && progress.commit) void commit().catch(() => {
            // 接口错误由业务层呈现；commit 的 finally 已恢复行。
          })
        }}
        onClickCapture={(event) => {
          if (!suppressClickRef.current && !busyRef.current) return
          event.preventDefault()
          event.stopPropagation()
          suppressClickRef.current = false
        }}
      >
        {/* 旋转光环的变换边界会超出行高；在正文层裁切，不能让它撑大轨道的滚动区域。 */}
        <div ref={contentRef} className="relative snap-start overflow-clip bg-background text-foreground" inert={busy || undefined}>
          {children}
        </div>
        <div aria-hidden="true" className="snap-start" />
      </div>
    </div>
  )
}
