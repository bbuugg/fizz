/**
 * 列表里的「滑动高亮」：一整块绝对定位的底色跟着当前高亮行滑过去，而不是每一行自己
 * 瞬间换底色（用户报「鼠标移到另一行，背景直接跳变过去」）。
 *
 * 用在 cmdk 列表上：选择器面板（`picker-panel.tsx` 的 `PickerList`）、命令面板
 * （`command.tsx` 的 `CommandList`）。cmdk 把「鼠标悬停」和「键盘选中」统一成同一个
 * `data-selected="true"`（同时也会打 `aria-selected="true"`），所以这里只盯这一个属性，
 * 鼠标和方向键共用同一条滑动路径。
 *
 * ## 为什么不用 gsap
 *
 * 整块层只在**换行那一拍**写一次 `transform / width / height`，中间帧由浏览器自己插值
 * （`transform` 走合成层）。不需要逐帧驱动，也就不需要 gsap；`packages/ui` 也就能保持
 * 不依赖动画库。缓动用 `cubic-bezier(0.22, 1, 0.36, 1)`（起步快、落点稳），不做回弹 ——
 * 相邻两行只隔 32px，回弹会越过目标行再折回来，反而显得晃。
 *
 * ## 几何怎么算
 *
 * - 高亮层渲染在滚动容器里、以容器 padding box 为坐标系（调用方给容器加 `relative`），
 *   坐标取**内容区坐标**（`rect` 差值 + `scrollTop`）：列表自己滚动时它跟着行一起滚，
 *   滚动事件不用重算（与 `VirtualList` 的绝对定位行同一套原理）。
 * - 行是 `position: relative`（`CommandItem` 自带），DOM 上又排在高亮层之后，所以高亮层
 *   自然画在行下面、不盖文字；`pointer-events-none` 不吃鼠标事件。
 * - 圆角从高亮行的 computed style 现读（命令面板是 `rounded-sm`、选择器行是 `rounded-lg`），
 *   不写死一档。
 * - 首次出现 / 从隐藏恢复时**不滑**（否则会从列表左上角横穿整张列表），直接落位再淡入。
 * - 浮层入场带 `zoom-in-95`（`popover.tsx`）：缩放期间量到的 rect 是缩放后的值，写进高亮层
 *   的宽高却是布局像素 —— 这一帧跳过，等动画落定再量。
 * - 虚拟列表把高亮行滚出窗口后会把该行卸载（`childList` 观察收到通知 → 淡出），滚回来
 *   重新挂上（仍带 `data-selected`）→ 淡入。
 * - `prefers-reduced-motion: reduce` 下直接落定，不做滑动与淡入。
 *
 * ⚠️ 行自己**不要再画选中底色**（`CommandItem` 已交给这一层）：行上留底色会盖住滑动过程，
 * 又变回「瞬间跳变」。
 */
import * as React from 'react'
import { cn } from 'cn'

/** 缓出：起步快、落点稳 */
const EASE = 'cubic-bezier(0.22, 1, 0.36, 1)'
/** 淡入 / 淡出比滑动短一档，免得高亮消失得拖泥带水 */
const FADE_MS = 120
/** 入场缩放期间最多跳过多少帧（防止容器自带常驻 transform 时一直等下去） */
const MAX_SKIP_FRAMES = 30

interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface SlidingHighlightProps {
  /**
   * 定位容器：**滚动容器本身**，必须 `position: relative`（高亮层以它的 padding box 为
   * 坐标系）。高亮层要渲染在它内部（直接子节点，或像 cmdk 那样隔一层静态 sizer 也行）。
   */
  containerRef: React.RefObject<HTMLElement | null>
  /** 当前高亮行的选择器；默认是 cmdk 给选中项打的 `data-selected="true"` */
  activeSelector?: string
  /** 高亮层外观类（底色 / 兜底圆角）；位置、尺寸、圆角由行内样式接管 */
  className?: string
  /** 换行滑动时长（毫秒），默认 200 */
  duration?: number
}

function SlidingHighlight({
  containerRef,
  activeSelector = '[data-selected="true"]',
  className,
  duration = 200,
}: SlidingHighlightProps) {
  const highlightRef = React.useRef<HTMLDivElement | null>(null)

  React.useEffect(() => {
    const attached = containerRef.current
    const mounted = highlightRef.current
    if (!attached || !mounted) return
    // 取成非空别名：下面几个函数声明会被提升，TS 不把 `if` 里的收窄带进函数体
    const host: HTMLElement = attached
    const layer: HTMLDivElement = mounted

    let frame = 0
    let skips = 0
    /** 高亮层当前是否可见：决定下一帧是「直接落位再淡入」还是「从旧位置滑过去」 */
    let shown = false
    /** 上一次写进高亮层的几何；没变就不碰 DOM（ResizeObserver 会反复触发） */
    let placed: Box | null = null
    /** 圆角只在换行时读一次 */
    let active: HTMLElement | null = null

    function schedule() {
      if (!frame) frame = requestAnimationFrame(update)
    }

    function hide() {
      if (!shown) return
      shown = false
      placed = null
      active = null
      layer.style.transition = `opacity ${FADE_MS}ms ease-out`
      layer.style.opacity = '0'
    }

    function apply(box: Box, target: HTMLElement) {
      if (target !== active) {
        active = target
        const radius = window.getComputedStyle(target).borderRadius
        if (radius) layer.style.borderRadius = radius
      }
      layer.style.transform = `translate3d(${box.x}px, ${box.y}px, 0)`
      layer.style.width = `${box.width}px`
      layer.style.height = `${box.height}px`
    }

    function update() {
      frame = 0
      const target = host.querySelector<HTMLElement>(activeSelector)
      if (!target || target.getClientRects().length === 0) {
        hide()
        return
      }

      const outer = host.getBoundingClientRect()
      /*
       * 浮层入场带 `zoom-in-95`（`popover.tsx`）：缩放期间量到的 rect 是缩放后的值，
       * 写进高亮层的宽高却是布局像素。行与容器同比例缩放，所以容器自己的 rect 宽度
       * 与布局宽度对不上就说明还在动画里 —— 这一帧先跳过，等落定再量。
       */
      if (host.offsetWidth > 0 && Math.abs(outer.width - host.offsetWidth) > 1) {
        if (skips++ < MAX_SKIP_FRAMES) schedule()
        return
      }
      skips = 0

      const rect = target.getBoundingClientRect()
      const next: Box = {
        x: rect.left - outer.left + host.scrollLeft,
        y: rect.top - outer.top + host.scrollTop,
        width: rect.width,
        height: rect.height,
      }
      if (next.width <= 0 || next.height <= 0) {
        hide()
        return
      }

      const reduced =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      const transition = reduced
        ? 'none'
        : `transform ${duration}ms ${EASE}, width ${duration}ms ${EASE}, height ${duration}ms ${EASE}, opacity ${FADE_MS}ms ease-out`

      if (!shown) {
        // 首次出现 / 隐藏后重现：先无过渡落位并强制回流，再打开过渡淡入（不滑）
        layer.style.transition = 'none'
        apply(next, target)
        void layer.offsetWidth
        layer.style.transition = transition
        layer.style.opacity = '1'
        shown = true
        placed = next
        return
      }

      if (
        placed &&
        Math.abs(placed.x - next.x) < 0.5 &&
        Math.abs(placed.y - next.y) < 0.5 &&
        Math.abs(placed.width - next.width) < 0.5 &&
        Math.abs(placed.height - next.height) < 0.5
      ) {
        return
      }

      layer.style.transition = transition
      apply(next, target)
      placed = next
    }

    /*
     * 高亮行变化的全部来源：cmdk 改 `data-selected` / `aria-selected`（鼠标划过、方向键）、
     * 列表增删子节点（搜索过滤、虚拟列表换窗）、分组被 `hidden` 藏掉。
     */
    const mutations = new MutationObserver(schedule)
    mutations.observe(host, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['data-selected', 'aria-selected', 'aria-current', 'hidden'],
    })
    const resize = new ResizeObserver(schedule)
    resize.observe(host)
    schedule()

    return () => {
      mutations.disconnect()
      resize.disconnect()
      if (frame) cancelAnimationFrame(frame)
    }
  }, [containerRef, activeSelector, duration])

  return (
    <div
      ref={highlightRef}
      aria-hidden="true"
      data-slot="sliding-highlight"
      className={cn(
        'pointer-events-none absolute top-0 left-0 opacity-0 will-change-transform',
        'bg-primary-subtle',
        className
      )}
    />
  )
}

export { SlidingHighlight }
