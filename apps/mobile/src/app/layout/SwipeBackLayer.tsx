/**
 * 手机版可右滑返回的页面层：**跟手右滑返回上一页 + 底层遮罩 + GSAP 进出场**。
 *
 * 首页之下的任意整屏页面（会话内容页、设置页）都用这一层包住：
 * - 手指按住横划时整层直接跟随手指左右移动（右移露出下层，左移收回）；
 * - 松手时内容左边缘还在屏幕左 1/3 区域就回弹，滑过 1/3 宽才真正返回；
 * - 进出场 / 回弹都由 GSAP 直接驱动 transform（不再靠 class 状态切换 + rAF），
 *   首帧在 layout effect 里就落定，不会闪一下再从 0 开始；右滑取消或继续返回也沿用
 *   手指当前位移作为起点，不会先跳回原位再重播；
 * - 下层盖一层遮罩，透明度随位移走，返回时淡出。
 * 横向滚动容器、输入控件、滑条、浮层里不接管手势（见 `useBackSwipe`）。
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react'
import { gsap } from 'gsap'
import { usePrefersReducedMotion } from '@fizz/agent-kit/shared/hooks/usePrefersReducedMotion'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { canStartSwipe } from '@/app/layout/swipe-gesture'

const AXIS_LOCK = 12
/** 进场时长（秒）：略长于退场，配合强缓出让新页面「落位」更自然。 */
const ENTER_DURATION = 0.36
/** 退场时长（秒）：必须小于 `MOBILE_PAGE_LEAVE_MS`，否则父层会在动画中途卸载页面。 */
const EXIT_DURATION = 0.3
const SNAP_DURATION = 0.32
const ENTER_EASE = 'power3.out'
const EXIT_EASE = 'power3.out'
const SNAP_EASE = 'power3.out'
/** 松手时内容位移超过屏幕宽度的 1/3 就返回（左 1/3 回弹，1 比 2）。 */
const BACK_THRESHOLD = 1 / 3
/** 拖动时盖在底层页面上的遮罩最大透明度 */
const SCRIM_MAX_OPACITY = 0.32

function useBackSwipe(
  enabled: boolean,
  targetRef: RefObject<HTMLElement | null>,
  onBack: () => boolean | void,
  scrimRef: RefObject<HTMLElement | null>,
  onProgress: ((progress: number | null) => void) | undefined,
  reducedMotion: boolean
): void {
  const onBackRef = useRef(onBack)
  onBackRef.current = onBack
  const onProgressRef = useRef(onProgress)
  onProgressRef.current = onProgress

  useEffect(() => {
    if (!enabled) {
      // 失去手势权限时只通知下层复位；**不要**清掉 transform —— 如果是滑出返回，
      // 进出场动画正要从手指当前位置继续，清掉会先跳回原位。
      onProgressRef.current?.(null)
    }
  }, [enabled])

  useEffect(() => {
    if (!enabled) return
    let startX = 0
    let startY = 0
    let tracking = false
    let horizontal = false
    let dragging = false
    let dragStartOffset = 0
    let offset = 0
    let width = 0
    let suppressClick = false

    const element = (): HTMLElement | null => targetRef.current
    const scrimElement = (): HTMLElement | null => scrimRef.current

    const resetTracking = (): void => {
      tracking = false
      horizontal = false
      dragging = false
    }

    const beginDrag = (el: HTMLElement): void => {
      width = el.offsetWidth || window.innerWidth
      gsap.killTweensOf(el)
      const scrim = scrimElement()
      if (scrim) gsap.killTweensOf(scrim)
      dragStartOffset = Math.max(0, Math.min(width, Number(gsap.getProperty(el, 'x')) || 0))
      dragging = true
      suppressClick = true
    }

    const moveDrag = (el: HTMLElement, dx: number): void => {
      offset = Math.max(0, Math.min(width, dragStartOffset + dx))
      gsap.set(el, { x: offset, force3D: true })
      const progress = width > 0 ? offset / width : 0
      const scrim = scrimElement()
      if (scrim) gsap.set(scrim, { opacity: progress * SCRIM_MAX_OPACITY })
      onProgressRef.current?.(progress)
    }

    const snapBack = (el: HTMLElement): void => {
      const scrim = scrimElement()
      if (reducedMotion) {
        gsap.set(el, { x: 0 })
        if (scrim) gsap.set(scrim, { opacity: 0 })
      } else {
        gsap.to(el, {
          x: 0,
          duration: SNAP_DURATION,
          ease: SNAP_EASE,
          force3D: true,
          overwrite: true
        })
        if (scrim) {
          gsap.to(scrim, {
            opacity: 0,
            duration: SNAP_DURATION,
            ease: SNAP_EASE,
            overwrite: true
          })
        }
      }
      onProgressRef.current?.(null)
    }

    const finishDrag = (cancelled: boolean): void => {
      const el = element()
      const shouldBack = !cancelled && el !== null && offset >= width * BACK_THRESHOLD
      if (el && !shouldBack) {
        // 内容还没滑过 1/3：收回原位，不返回。
        snapBack(el)
      } else if (shouldBack) {
        // 滑过 1/3：保留当前位移交给页面进出场逻辑，从手指位置继续滑出，
        // 不能先复位，否则会看到「先弹回再滑走」。
        // 返回 true = 页面内部消费了这次返回（如插件视图栈 pop 一页），
        // 外层页面仍在屏内，此时把当前位移回弹到原位。
        const handled = onBackRef.current()
        if (handled === true && el) snapBack(el)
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
    }
  }, [enabled, targetRef, scrimRef, reducedMotion])
}

/**
 * 通用页面层：首页 → 会话、设置菜单 → 二级 / 多级页面共用。
 *
 * - 进出场：`active` 从 false 变 true 时从右侧屏外滑入（首次挂载时 `animateOnMount`
 *   控制是否跳过入场）；`active` 变 false 时从当前位置滑出右侧。淡出 / 回弹由 GSAP
 *   在 layout effect 中驱动，不依赖首帧 paint 或 CSS class 切换。
 * - 跟手右滑返回 + 底层遮罩，层级由调用方通过 `className` / `scrimClassName` 指定。
 */
export function SwipeBackLayer({
  active,
  enabled = active,
  animateOnMount = true,
  exitImmediately = false,
  onEntered,
  onExited,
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
  /** 进场动画播完（含减少动态效果时的直接落位）；后退途中不触发。 */
  onEntered?: () => void
  /** 退场动画播完（页面已完全滑出屏外）；用于把重清理推迟到动画之后。 */
  onExited?: () => void
  /**
   * 返回动作。返回 true 表示「已在本层内部处理、不离开页面」（插件视图栈 pop），
   * 此时手势层会回弹到原位；返回 false / undefined 则按原有逻辑等待 active 变 false 滑出。
   */
  onBack: () => boolean | void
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
  const reducedMotion = usePrefersReducedMotion()
  const onProgressRef = useRef(onProgress)
  onProgressRef.current = onProgress
  const onEnteredRef = useRef(onEntered)
  onEnteredRef.current = onEntered
  const onExitedRef = useRef(onExited)
  onExitedRef.current = onExited
  /** 上一次的 active：首帧固定视为 false，这样初次挂载就是 active 的页面也会播入场。 */
  const prevActiveRef = useRef(false)
  const enteredOnceRef = useRef(false)

  useLayoutEffect(() => {
    const el = layerRef.current
    if (!el) return
    const scrim = scrimRef.current
    const width = el.offsetWidth || window.innerWidth || 1

    const killTweens = (): void => {
      gsap.killTweensOf(el)
      if (scrim) gsap.killTweensOf(scrim)
    }

    if (active) {
      if (prevActiveRef.current) {
        // 本来就是打开状态，不让后续重渲染干扰拖动中的 transform
        return
      }
      const firstRender = !enteredOnceRef.current
      const currentX = Number(gsap.getProperty(el, 'x')) || 0
      if (firstRender && !animateOnMount) {
        killTweens()
        gsap.set(el, { x: 0, force3D: true })
        if (scrim) gsap.set(scrim, { opacity: 0 })
        onProgressRef.current?.(null)
        enteredOnceRef.current = true
        prevActiveRef.current = active
        onEnteredRef.current?.()
        return
      }
      // 从拖动中的当前位置继续（被取消的返回动画），否则从右侧屏外开始
      const fromX =
        !firstRender && enteredOnceRef.current && currentX > 0 && currentX < width
          ? currentX
          : width
      killTweens()
      enteredOnceRef.current = true
      if (reducedMotion) {
        gsap.set(el, { x: 0, force3D: true })
        if (scrim) gsap.set(scrim, { opacity: 0 })
        onProgressRef.current?.(null)
        onEnteredRef.current?.()
      } else {
        gsap.set(el, { x: fromX, force3D: true })
        gsap.to(el, {
          x: 0,
          duration: ENTER_DURATION * Math.max(0.35, fromX / width),
          ease: ENTER_EASE,
          force3D: true,
          overwrite: true,
          onUpdate: () => {
            const x = Number(gsap.getProperty(el, 'x')) || 0
            onProgressRef.current?.(x / width)
          },
          onComplete: () => {
            gsap.set(el, { x: 0 })
            onProgressRef.current?.(null)
            onEnteredRef.current?.()
          }
        })
        if (scrim) gsap.set(scrim, { opacity: 0 })
      }
    } else {
      if (!prevActiveRef.current) {
        // 未打开就挂载（比如常驻页先离屏），直接放到屏外，不播动画
        killTweens()
        gsap.set(el, { x: width, force3D: true })
        if (scrim) gsap.set(scrim, { opacity: 0 })
        prevActiveRef.current = active
        return
      }
      const currentX = Number(gsap.getProperty(el, 'x')) || 0
      const ratio = Math.max(0, Math.min(1, currentX / width))
      killTweens()
      if (reducedMotion || exitImmediately) {
        gsap.set(el, { x: width, force3D: true })
        if (scrim) gsap.set(scrim, { opacity: 0 })
        onProgressRef.current?.(null)
        onExitedRef.current?.()
      } else {
        gsap.to(el, {
          x: width,
          duration: Math.max(0.12, EXIT_DURATION * (1 - ratio * 0.7)),
          ease: EXIT_EASE,
          force3D: true,
          overwrite: true,
          onUpdate: () => {
            const x = Number(gsap.getProperty(el, 'x')) || 0
            onProgressRef.current?.(Math.min(1, x / width))
          },
          onComplete: () => {
            gsap.set(el, { x: width })
            if (scrim) gsap.set(scrim, { opacity: 0 })
            onProgressRef.current?.(null)
            onExitedRef.current?.()
          }
        })
        if (scrim) {
          gsap.to(scrim, {
            opacity: 0,
            duration: Math.min(0.2, EXIT_DURATION * (1 - ratio)),
            ease: 'power2.out',
            overwrite: true
          })
        }
      }
    }

    prevActiveRef.current = active
  }, [active, animateOnMount, exitImmediately, reducedMotion])

  // 卸载时停掉挂在元素上的补间，避免父层移除节点后 gsap 还持有引用
  useEffect(
    () => () => {
      if (layerRef.current) gsap.killTweensOf(layerRef.current)
      if (scrimRef.current) gsap.killTweensOf(scrimRef.current)
    },
    []
  )

  useBackSwipe(enabled, layerRef, onBack, scrimRef, onProgress, reducedMotion)
  const visible = active

  return (
    <>
      {/* 底层页面遮罩：压在底层页面之上、当前页之下。拖动 / 进出场由 GSAP 写透明度。 */}
      <div
        ref={scrimRef}
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-0 bg-black opacity-0',
          scrimClassName
        )}
      />
      <div
        ref={layerRef}
        aria-hidden={!visible || undefined}
        inert={!visible || undefined}
        className={cn(
          'absolute inset-0 flex flex-col will-change-transform',
          className,
          // 不可见时必须压过调用方传入的 pointer-events-auto：离场动画期间不能挡住下层手势。
          !visible && 'pointer-events-none'
        )}
      >
        {children}
      </div>
    </>
  )
}
