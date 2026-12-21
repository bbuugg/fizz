/**
 * 手机版可右滑返回的页面层：**跟手右滑返回上一页 + 底层遮罩**。
 *
 * 首页之下的任意整屏页面（会话内容页、设置页）都用这一层包住：
 * - 手指按住横划时整层直接跟随手指左右移动（右移露出下层，左移收回）；
 * - 松手时内容左边缘还在屏幕左 1/3 区域就回弹，滑过 1/3 宽才真正返回；
 * - 下层盖一层遮罩，透明度随位移走，返回后随 class 过渡淡出。
 * 横向滚动容器、输入控件、滑条、浮层里不接管手势（见 `useBackSwipe`）。
 */
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { canStartSwipe } from '@/app/layout/swipe-gesture'

const AXIS_LOCK = 12
const SNAP_MS = 280
const SNAP_EASE = 'cubic-bezier(0.32,0.72,0,1)'
/** 松手时内容位移超过屏幕宽度的 1/3 就返回（左 1/3 回弹，1 比 2）。 */
const BACK_THRESHOLD = 1 / 3
/** 跟手返回时盖在底层页面上的遮罩最深透明度，随内容位移线性加深。 */
const SCRIM_MAX_OPACITY = 0.45

function useBackSwipe(
  enabled: boolean,
  targetRef: RefObject<HTMLElement | null>,
  onBack: () => void,
  scrimRef?: RefObject<HTMLElement | null>,
  onProgress?: (progress: number | null) => void
): void {
  const onBackRef = useRef(onBack)
  onBackRef.current = onBack
  const scrimRefRef = useRef(scrimRef)
  scrimRefRef.current = scrimRef
  const onProgressRef = useRef(onProgress)
  onProgressRef.current = onProgress

  const clearScrim = (): void => {
    const scrim = scrimRefRef.current?.current
    if (!scrim) return
    // 清掉跟手/回弹写下的行内样式，交给 class 的 transition-opacity 淡出。
    scrim.style.transition = ''
    scrim.style.opacity = ''
  }

  useEffect(() => {
    if (enabled) return
    const el = targetRef.current
    if (!el) return
    // 返回后 class 已接管成 translate-x-full；清掉跟手阶段写下的行内样式不跳位。
    el.style.transition = ''
    el.style.translate = ''
    el.style.transform = ''
    clearScrim()
    onProgressRef.current?.(null)
  }, [enabled, targetRef])

  useEffect(() => {
    if (!enabled) return
    let startX = 0
    let startY = 0
    let tracking = false
    let horizontal = false
    let dragging = false
    let offset = 0
    let width = 0
    let suppressClick = false
    let snapTimer: number | null = null

    const element = (): HTMLElement | null => targetRef.current
    const scrimElement = (): HTMLElement | null => scrimRefRef.current?.current ?? null

    const clearSnapTimer = (): void => {
      if (snapTimer !== null) {
        window.clearTimeout(snapTimer)
        snapTimer = null
      }
    }

    const resetTracking = (): void => {
      tracking = false
      horizontal = false
      dragging = false
    }

    const beginDrag = (el: HTMLElement): void => {
      clearSnapTimer()
      width = el.offsetWidth || window.innerWidth
      dragging = true
      suppressClick = true
      el.style.transition = 'none'
      const scrim = scrimElement()
      if (scrim) scrim.style.transition = 'none'
    }

    const moveDrag = (el: HTMLElement, dx: number): void => {
      offset = Math.max(0, Math.min(width, dx))
      el.style.translate = `${offset}px 0px`
      const progress = width > 0 ? offset / width : 0
      const scrim = scrimElement()
      if (scrim) {
        scrim.style.opacity = String(progress * SCRIM_MAX_OPACITY)
      }
      onProgressRef.current?.(progress)
    }

    const snapBack = (el: HTMLElement): void => {
      clearSnapTimer()
      el.style.transition = `translate ${SNAP_MS}ms ${SNAP_EASE}`
      el.style.translate = '0px 0px'
      const scrim = scrimElement()
      if (scrim) {
        scrim.style.transition = `opacity ${SNAP_MS}ms ${SNAP_EASE}`
        scrim.style.opacity = '0'
      }
      // 让下层跟着回位（例如设置菜单从视差位置滑回），由它自己的 class 过渡接住。
      onProgressRef.current?.(null)
      snapTimer = window.setTimeout(() => {
        snapTimer = null
        el.style.transition = ''
        el.style.translate = ''
        el.style.transform = ''
        clearScrim()
      }, SNAP_MS + 40)
    }

    const finishDrag = (cancelled: boolean): void => {
      const el = element()
      const shouldBack = !cancelled && el !== null && offset >= width * BACK_THRESHOLD
      if (el && !shouldBack) {
        // 内容还没滑过 1/3：收回原位，不返回。
        snapBack(el)
      } else if (shouldBack) {
        // 滑过 1/3：交给返回流程，enabled 变 false 后清掉行内跟手位移，
        // 由 class 的 translate-x-full 与 transition-transform 接着播完滑出。
        onProgressRef.current?.(null)
        onBackRef.current()
      }
      resetTracking()
    }

    const onClickCapture = (event: MouseEvent): void => {
      if (!suppressClick) return
      suppressClick = false
      event.preventDefault()
      event.stopPropagation()
    }

    const onTouchStart = (event: TouchEvent): void => {
      resetTracking()
      suppressClick = false
      clearSnapTimer()
      const el = element()
      if (el) {
        el.style.transition = ''
        el.style.translate = ''
        el.style.transform = ''
      }
      clearScrim()
      if (event.touches.length !== 1) return
      const target = event.target
      if (!(target instanceof Element)) return
      if (!canStartSwipe(target)) return
      tracking = true
      startX = event.touches[0].clientX
      startY = event.touches[0].clientY
    }

    const onTouchMove = (event: TouchEvent): void => {
      if (!tracking && !dragging) return
      if (event.touches.length !== 1) {
        if (dragging) finishDrag(true)
        else resetTracking()
        return
      }
      const el = element()
      if (!el) {
        resetTracking()
        return
      }
      const touch = event.touches[0]
      const dx = touch.clientX - startX
      const dy = touch.clientY - startY
      if (!horizontal) {
        if (Math.abs(dx) < AXIS_LOCK && Math.abs(dy) < AXIS_LOCK) return
        // 竖向优先 = 滚动内容；向左优先 = 不在这里抢手势
        if (Math.abs(dy) >= Math.abs(dx) || dx <= 0) {
          tracking = false
          return
        }
        horizontal = true
        beginDrag(el)
      }
      moveDrag(el, dx)
    }

    const onTouchEnd = (): void => {
      if (dragging) finishDrag(false)
      else resetTracking()
      tracking = false
      horizontal = false
    }

    const onTouchCancel = (): void => {
      if (dragging) finishDrag(true)
      else resetTracking()
      tracking = false
      horizontal = false
    }

    window.addEventListener('touchstart', onTouchStart, { passive: true })
    window.addEventListener('touchmove', onTouchMove, { passive: true })
    window.addEventListener('touchend', onTouchEnd, { passive: true })
    window.addEventListener('touchcancel', onTouchCancel, { passive: true })
    window.addEventListener('click', onClickCapture, true)
    return () => {
      window.removeEventListener('touchstart', onTouchStart)
      window.removeEventListener('touchmove', onTouchMove)
      window.removeEventListener('touchend', onTouchEnd)
      window.removeEventListener('touchcancel', onTouchCancel)
      window.removeEventListener('click', onClickCapture, true)
      clearSnapTimer()
    }
  }, [enabled, targetRef])
}

/**
 * 通用页面层：首页 → 会话、设置菜单 → 二级 / 多级页面共用。
 *
 * - 进出场：`active` 从 false 变 true 时先从右侧屏外滑入（挂载时就是 active 也先
 *   按屏外渲染一帧再滑入，和新挂载的二级页保持一致）；`active` 变 false 时滑出右侧。
 * - 跟手右滑返回 + 底层遮罩，层级由调用方通过 `className` / `scrimClassName` 指定。
 */
export function SwipeBackLayer({
  active,
  enabled = active,
  animateOnMount = true,
  exitImmediately = false,
  onBack,
  onProgress,
  className,
  scrimClassName,
  children
}: {
  /** 页面是否在屏内（false = 滑到右侧屏外且不可交互） */
  active: boolean
  /** 是否接受跟手右滑返回手势，默认与 active 一致 */
  enabled?: boolean
  /** Newly mounted as the initial route: show in place instead of animating over its parent. */
  animateOnMount?: boolean
  /** Let a newly navigated page animate in without an outgoing layer covering it. */
  exitImmediately?: boolean
  onBack: () => void
  /** 拖动进度回调（0~1）；松手 / 取消时回调 null，下层可据此做跟随视差 */
  onProgress?: (progress: number | null) => void
  /** 页面层附加类名（z-index / 底色等） */
  className?: string
  /** 遮罩层附加类名（z-index 等） */
  scrimClassName?: string
  children: ReactNode
}) {
  const layerRef = useRef<HTMLDivElement>(null)
  const scrimRef = useRef<HTMLDivElement>(null)
  // 挂载时 active=true（例如新 push 的二级页）也要先以屏外那一帧上屏，下一帧再滑入，
  // 否则首帧直接写终态浏览器不会播过渡。active 变 false 时立即可见地滑出。
  const [entered, setEntered] = useState(() => !active || !animateOnMount)
  useEffect(() => {
    if (!active) {
      setEntered(false)
      return
    }
    if (entered) return
    const frame = window.requestAnimationFrame(() => setEntered(true))
    return () => window.cancelAnimationFrame(frame)
  }, [active, entered])
  const visible = active && entered

  useBackSwipe(enabled, layerRef, onBack, scrimRef, onProgress)

  return (
    <>
      {/* 底层页面遮罩：压在底层页面之上、当前页之下，只在拖动时由 useBackSwipe 写行内透明度。 */}
      <div
        ref={scrimRef}
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-0 bg-black opacity-0 transition-opacity duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] motion-reduce:transition-none',
          scrimClassName
        )}
      />
      <div
        ref={layerRef}
        aria-hidden={!visible || undefined}
        inert={!visible || undefined}
        className={cn(
          'absolute inset-0 flex flex-col transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] will-change-transform motion-reduce:transition-none',
          !active && exitImmediately && 'transition-none',
          className,
          // 不可见时必须压过调用方传入的 pointer-events-auto：离场动画期间不能挡住下层手势。
          visible ? 'translate-x-0' : 'pointer-events-none translate-x-full'
        )}
      >
        {children}
      </div>
    </>
  )
}
