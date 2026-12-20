"use client";

/**
 * 手机版底部胶囊导航的横向分页器：多个页签并排，原生横向滚动 + scroll-snap
 * 实现类似 swiper 的跟手滑动与回弹；每页 snap-always，避免单次大幅 / 惯性滑动跨过相邻页。
 * 故意不用 transform 轨道：滚动容器不建立层叠上下文，
 * 这样页内叠上来的二级页（z-index 高于胶囊）才能盖住底部胶囊，而不是靠隐藏胶囊。
 */
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

/** 点击胶囊切页的动画时长：比浏览器原生 smooth scroll 快不少，手感更跟手。 */
const SWITCH_MS = 200

export interface MobileTabPage {
  key: string
  content: ReactNode
}

export function MobileTabPager({
  value,
  onChange,
  enabled,
  pages
}: {
  value: string
  onChange: (key: string) => void
  enabled: boolean
  pages: readonly MobileTabPage[]
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const valueRef = useRef(value)
  valueRef.current = value
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange
  const pagesRef = useRef(pages)
  pagesRef.current = pages
  const initialRef = useRef(true)
  const animFrameRef = useRef<number | null>(null)
  /** 正在播点击切页的动画：期间的 scroll 事件不能反过来把页切回去 */
  const animatingRef = useRef(false)
  /**
   * 刚刚由用户滑动触发 onChange 的值队列：[value] 的 layout effect 看到它就知道
   * 这次 value 变化是滚动的回声，不能再启动一次滚动动画把手指中的页面抢走。
   */
  const scrollEchoesRef = useRef<string[]>([])

  const indexOfTab = (key: string): number => {
    const index = pagesRef.current.findIndex((page) => page.key === key)
    return Math.max(0, index)
  }

  const cancelAnimation = (): void => {
    if (animFrameRef.current !== null) {
      window.cancelAnimationFrame(animFrameRef.current)
      animFrameRef.current = null
    }
    animatingRef.current = false
    const el = scrollerRef.current
    if (el) el.style.scrollSnapType = ''
  }

  const scrollToTab = (key: string, smooth: boolean): void => {
    const el = scrollerRef.current
    if (!el) return
    const width = el.clientWidth || window.innerWidth
    const target = indexOfTab(key) * width
    cancelAnimation()
    if (!smooth) {
      el.scrollLeft = target
      return
    }
    const from = el.scrollLeft
    const delta = target - from
    if (Math.abs(delta) < 1) return
    animatingRef.current = true
    // 动画期间关掉 scroll-snap，避免浏览器按帧把 scrollLeft 吸回旧吸附点。
    el.style.scrollSnapType = 'none'
    const start = performance.now()
    const step = (now: number): void => {
      const t = Math.min(1, (now - start) / SWITCH_MS)
      const eased = 1 - Math.pow(1 - t, 3)
      el.scrollLeft = from + delta * eased
      if (t < 1) {
        animFrameRef.current = window.requestAnimationFrame(step)
      } else {
        animFrameRef.current = null
        animatingRef.current = false
        el.scrollLeft = target
        el.style.scrollSnapType = ''
      }
    }
    animFrameRef.current = window.requestAnimationFrame(step)
  }

  useLayoutEffect(() => {
    const smooth = !initialRef.current
    initialRef.current = false
    const echoes = scrollEchoesRef.current
    const echoIndex = echoes.lastIndexOf(value)
    if (echoIndex !== -1) {
      scrollEchoesRef.current = echoes.slice(echoIndex + 1)
      return
    }
    scrollEchoesRef.current = []
    scrollToTab(value, smooth)
  }, [value])

  // 覆盖页让路结束、重新启用时把滚动位置对齐到当前页。
  // ⚠️ 不要跟着 `value` 一起跑：会抢在 `[value]` 的平滑滚动前面做一次无动画的
  // 瞬移，点击胶囊切页就看不到动画了（只依赖 enabled）。
  useEffect(() => {
    if (!enabled) return
    const el = scrollerRef.current
    if (!el) return
    const width = el.clientWidth || window.innerWidth
    if (Math.abs(el.scrollLeft - indexOfTab(valueRef.current) * width) > 1) {
      scrollToTab(valueRef.current, false)
    }
  }, [enabled])

  useEffect(
    () => () => {
      if (animFrameRef.current !== null) window.cancelAnimationFrame(animFrameRef.current)
      animatingRef.current = false
    },
    []
  )

  /**
   * 跟手滑动时**立即**把当前最近页报给外壳，让底部胶囊的选中态与页面同步走，
   * 不再等滚动停止后再延迟切换。点击胶囊的程序滚动期间 `animatingRef` 为真，
   * 不从中途位置反推目标页（否则会闪现回原页）。
   */
  const handleScroll = (): void => {
    if (animatingRef.current) return
    const el = scrollerRef.current
    if (!el) return
    const width = el.clientWidth || window.innerWidth
    if (!width) return
    const index = Math.max(
      0,
      Math.min(pagesRef.current.length - 1, Math.round(el.scrollLeft / width))
    )
    const tab = pagesRef.current[index]?.key
    if (!tab || tab === valueRef.current) return
    // 先记下来，避免同一页边界连续 scroll 事件重复上报；[value] effect 消费这个回声
    valueRef.current = tab
    scrollEchoesRef.current.push(tab)
    onChangeRef.current(tab)
  }

  return (
    <div
      ref={scrollerRef}
      onScroll={handleScroll}
      onTouchStart={cancelAnimation}
      onWheel={cancelAnimation}
      className={cn(
        'no-scrollbar flex h-full w-full overflow-y-hidden overscroll-x-contain',
        enabled ? 'snap-x snap-mandatory overflow-x-auto' : 'overflow-x-hidden'
      )}
    >
      {pages.map((page) => (
        <div
          key={page.key}
          aria-hidden={value !== page.key || undefined}
          inert={value !== page.key || undefined}
          className="relative h-full w-full shrink-0 snap-center snap-always overflow-hidden"
        >
          {page.content}
        </div>
      ))}
    </div>
  )
}
