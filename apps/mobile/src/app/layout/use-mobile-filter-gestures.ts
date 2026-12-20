"use client";

/**
 * 首页项目筛选条的手势：
 * - 筛选收起、会话列表已在顶部时继续下拉 → 展开筛选条；
 * - 筛选展开时向上滑 → 收起筛选条（筛选条展开期间不再额外滚动列表）。
 *
 * 展开 / 收起本身仍由 `MobileHomeBar` 的 grid-rows 过渡播动画；这里只负责改状态，
 * 并在触发手势的这一次触摸里按掉滚动，避免列表和筛选条动画一起动。
 */
import { useEffect, useRef, type RefObject } from 'react'

/** 从列表顶部再往下拉这么远就展开筛选条 */
const PULL_OPEN_PX = 44
/** 展开状态下向上滑这么远就收起 */
const SWIPE_CLOSE_PX = 18
/** 方向锁定阈值：小于它先不判定横竖 */
const AXIS_LOCK_PX = 8

type GestureMode = 'idle' | 'pull' | 'dismiss' | 'ignore' | 'done'

export function useMobileFilterGestures({
  open,
  onOpenChange,
  targetRef,
  scrollRef
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 手势监听挂在整个首页内容区（含顶栏与列表） */
  targetRef: RefObject<HTMLElement | null>
  /** 首页会话列表的滚动容器：只有它滚到顶才算「到顶继续下拉」 */
  scrollRef: RefObject<HTMLElement | null>
}): void {
  const openRef = useRef(open)
  openRef.current = open
  const onOpenChangeRef = useRef(onOpenChange)
  onOpenChangeRef.current = onOpenChange

  useEffect(() => {
    const target = targetRef.current
    if (!target) return

    let mode: GestureMode = 'idle'
    let touchId: number | null = null
    let startX = 0
    let startY = 0
    let suppressScroll = false

    const reset = (): void => {
      mode = 'idle'
      touchId = null
      suppressScroll = false
    }

    const trackedTouch = (event: TouchEvent): Touch | null => {
      if (touchId === null) return null
      for (const touch of Array.from(event.touches)) {
        if (touch.identifier === touchId) return touch
      }
      return null
    }

    const onTouchStart = (event: TouchEvent): void => {
      reset()
      if (event.touches.length !== 1) return
      const touch = event.touches[0]
      touchId = touch.identifier
      startX = touch.clientX
      startY = touch.clientY
      if (openRef.current) {
        mode = 'dismiss'
        return
      }
      const scroll = scrollRef.current
      const startTarget = event.target
      if (
        !scroll ||
        !(startTarget instanceof Node) ||
        !scroll.contains(startTarget) ||
        scroll.scrollTop > 0
      ) {
        mode = 'ignore'
        return
      }
      mode = 'pull'
    }

    const onTouchMove = (event: TouchEvent): void => {
      if (mode === 'idle') return
      const touch = trackedTouch(event)
      if (!touch) {
        reset()
        return
      }
      if (suppressScroll && event.cancelable) event.preventDefault()
      if (mode === 'ignore' || mode === 'done') return

      const dx = touch.clientX - startX
      const dy = touch.clientY - startY

      if (mode === 'pull') {
        if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return
        if (Math.abs(dx) > Math.abs(dy) || dy < 0) {
          mode = 'ignore'
          return
        }
        const scroll = scrollRef.current
        if (!scroll || scroll.scrollTop > 0) {
          mode = 'ignore'
          return
        }
        if (event.cancelable) {
          event.preventDefault()
          suppressScroll = true
        }
        if (dy >= PULL_OPEN_PX && !openRef.current) {
          onOpenChangeRef.current(true)
          mode = 'done'
        }
        return
      }

      // mode === 'dismiss'：展开状态下向上滑就收起；横向 / 向下让给滚动
      if (Math.abs(dx) < AXIS_LOCK_PX && Math.abs(dy) < AXIS_LOCK_PX) return
      if (Math.abs(dx) > Math.abs(dy)) {
        mode = 'ignore'
        return
      }
      if (dy >= 0) {
        mode = 'ignore'
        return
      }
      if (event.cancelable) {
        event.preventDefault()
        suppressScroll = true
      }
      if (dy <= -SWIPE_CLOSE_PX) {
        onOpenChangeRef.current(false)
        mode = 'done'
      }
    }

    const onTouchEnd = (event: TouchEvent): void => {
      if (touchId !== null) {
        for (const touch of Array.from(event.touches)) {
          if (touch.identifier === touchId) return
        }
      }
      reset()
    }

    target.addEventListener('touchstart', onTouchStart, { passive: true })
    target.addEventListener('touchmove', onTouchMove, { passive: false })
    target.addEventListener('touchend', onTouchEnd, { passive: true })
    target.addEventListener('touchcancel', onTouchEnd, { passive: true })
    return () => {
      target.removeEventListener('touchstart', onTouchStart)
      target.removeEventListener('touchmove', onTouchMove)
      target.removeEventListener('touchend', onTouchEnd)
      target.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [targetRef, scrollRef])
}
