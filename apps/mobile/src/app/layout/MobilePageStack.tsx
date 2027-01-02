"use client";

/**
 * 手机版通用页面栈：在基础页（`base`）之上叠多层整页，支持任意层级的：
 * - 进场：新推入的页面从右侧滑入；
 * - 返回：`onBack` / 跟手右滑返回上一级；`open: false` 时滑出右侧；
 * - 常驻页：`open: false` 只滑到屏外、保留挂载（会话页 / 归档页这类不能丢现场的页）；
 *   不再需要的离场页可由调用方等 `MOBILE_PAGE_LEAVE_MS` 后从数组里移除；
 * - 层级：z-index 自动递增，永远叠在底部胶囊导航（z-40）之上。
 *
 * 调用方只需要维护页面数组（push / 标记 open / 移除），不用自己管 z 层级和进出场。
 */
import { type ReactNode } from 'react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { SwipeBackLayer } from '@/app/layout/SwipeBackLayer'

/** 滑出动画时长（含余量）：调用方移除已关闭页面节点时等这么久 */
export const MOBILE_PAGE_LEAVE_MS = 340

// 胶囊导航在 z-40：页面层从 z-50 起向上叠，自然遮住胶囊。
const SCRIM_Z = ['z-[45]', 'z-[55]', 'z-[65]', 'z-[75]', 'z-[85]']
const LAYER_Z = ['z-50', 'z-[60]', 'z-[70]', 'z-[80]', 'z-[90]']

export interface MobileStackPage {
  key: string
  content: ReactNode
  /**
   * 是否在栈内显示，默认 true。
   * false = 仅保留挂载、停在右侧屏外（用于会话页 / 归档页这类常驻且要保留现场的页面）。
   */
  open?: boolean
  /** 该层自己的返回动作；不传时退回栈的 `onPop` */
  onBack?: () => void
  /** 是否允许跟手右滑返回，默认 true */
  swipeBack?: boolean
  /** Skip the right-to-left entry motion for a route that is the stack's initial destination. */
  animateOnMount?: boolean
  /** 页面层附加类名（底色等） */
  layerClassName?: string
}

function zClass(index: number, table: readonly string[]): string {
  return table[Math.max(0, Math.min(index, table.length - 1))]
}

export function MobilePageStack({
  base,
  pages,
  onPop,
  active = true,
  className,
  baseClassName
}: {
  /** 栈底常驻页面 */
  base: ReactNode
  /** 栈内页面（从底到顶）；带 `open` 的常驻页也放在这里 */
  pages: readonly MobileStackPage[]
  /** 未指定 `onBack` 时的默认返回动作 */
  onPop: () => void
  /** 是否允许右滑返回（外层被更高层覆盖时传 false） */
  active?: boolean
  className?: string
  baseClassName?: string
}) {
  const openPages = pages.filter((page) => page.open !== false)
  const topOpenKey = openPages.length ? openPages[openPages.length - 1].key : null

  return (
    // 用 `overflow-clip` 而不是 `overflow-hidden`：离屏页停在 `translateX(屏宽)`，
    // `overflow-hidden` 仍是滚动容器，聚焦 / 滚动进视口会改它的 scrollLeft。
    <div className={cn('relative h-full min-h-0 w-full overflow-clip', className)}>
      <div
        aria-hidden={openPages.length > 0 || undefined}
        inert={openPages.length > 0 || undefined}
        className={cn('absolute inset-0 z-0 flex flex-col', baseClassName)}
      >
        {base}
      </div>

      {pages.map((page, index) => {
        const open = page.open !== false
        const isTop = open && page.key === topOpenKey
        return (
          <SwipeBackLayer
            key={page.key}
            active={open}
            enabled={active && isTop && page.swipeBack !== false}
            animateOnMount={page.animateOnMount}
            onBack={page.onBack ?? onPop}
            // 层级按页面在栈数组里的位置算，而不是「当前打开页的序号」：
            // 关闭中的页 `open=false` 已经退出打开列表，若仍按打开序号回落到 0，
            // 退场动画会被压到下层页面下面、看起来像瞬间消失。
            className={cn(zClass(index, LAYER_Z), page.layerClassName)}
            scrimClassName={zClass(index, SCRIM_Z)}
          >
            <div
              aria-hidden={!isTop || undefined}
              inert={!isTop || undefined}
              className="flex h-full min-h-0 min-w-0 flex-col"
            >
              {page.content}
            </div>
          </SwipeBackLayer>
        )
      })}
    </div>
  )
}
