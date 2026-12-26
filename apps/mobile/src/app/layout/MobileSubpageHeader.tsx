"use client";

/**
 * 手机版子级页面通用顶栏：左侧返回，中间标题（或标题槽位），右侧放操作图标。
 * 底色铺在包含安全区的 header 上，避免下层文字透出。设置页通过 className 继承页面底色。返回键与右侧
 * 操作按钮统一用液态玻璃按钮，中间标题保持无底无边框的原始文字样式并居中；整体收紧到
 * 40px 一档。标题槽位保持原节点，供会话页 portal 标题进来。
 *
 * 右侧只提供摆放槽位，不再在外面套一层 `LiquidGlassSurface`：右侧可能是返回 null 的
 * 面板菜单（新对话没有登记操作时），套表面会留下一个没有图标的空玻璃胶囊；每个操作
 * 按钮自己就是一颗液态玻璃钮，与左侧返回键同一材质。
 *
 * 标题层用绝对定位居中，不参与 flex 布局：否则 `flex-1` 的标题会占满左右按钮之间
 * 的剩余空间，右侧没有操作时（设置首页 / 设置项页）标题中心被右侧空白拉偏，看起来居右。
 */
import type { ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { LiquidGlassButton } from '@fizz/ui/liquid-glass'

/** 顶栏左右两侧图标按钮共用的液态玻璃按钮尺寸 / 焦点 / 颜色，返回键与操作键必须一致 */
export const MOBILE_HEADER_GLASS_BUTTON =
  'flex min-h-10 min-w-10 shrink-0 items-center justify-center p-0 text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'

const TITLE_ROW =
  'flex min-h-10 min-w-0 flex-1 items-center justify-center px-2'

const ACTIONS_SLOT =
  'ml-auto flex min-h-10 shrink-0 items-center justify-center gap-1 empty:hidden'

export function MobileSubpageHeader({
  title,
  onBack,
  backLabel,
  right,
  titleSlotRef,
  left,
  safeAreaTop = true,
  className
}: {
  /** 标题文本；使用 `titleSlotRef` 时可省略 */
  title?: ReactNode
  /** 一级页面没有上一页时不传，顶栏不画返回键 */
  onBack?: () => void
  /** 返回按钮的无障碍名称与悬停提示 */
  backLabel?: string
  /** 右侧操作区（图标按钮等） */
  right?: ReactNode
  /** 标题槽位（会话详情由 ConversationTab portal 标题进来） */
  titleSlotRef?: (node: HTMLDivElement | null) => void
  /** 返回键右侧的页面自定义操作区（设置页通过 portal 挂载） */
  left?: ReactNode
  /** 父层已预留顶部安全区时关闭，避免 Android 状态栏高度重复叠加。 */
  safeAreaTop?: boolean
  className?: string
}) {
  const backAriaLabel = backLabel ?? (typeof title === 'string' ? title : undefined)
  return (
    <header
      data-slot="mobile-subpage-header"
      className={cn('relative z-10 box-content shrink-0 bg-background', className)}
      style={{ paddingTop: safeAreaTop ? 'var(--safe-area-inset-top, 0px)' : undefined }}
    >
      <div className="relative flex min-h-14 items-center gap-1.5 px-1.5">
        {onBack ? (
          <LiquidGlassButton
            tone="contrast"
            aria-label={backAriaLabel}
            title={backLabel}
            onClick={onBack}
            className={MOBILE_HEADER_GLASS_BUTTON}
          >
            <ArrowLeft aria-hidden className="size-5" />
          </LiquidGlassButton>
        ) : null}
        {left ? <div data-slot="mobile-header-left" className="flex min-h-10 shrink-0 items-center gap-1">{left}</div> : null}
        {/* 左右各留出 40px 按钮位 + 边距：标题按整条顶栏居中，同时不压到两侧按钮 */}
        <div className="pointer-events-none absolute inset-x-0 top-1/2 flex -translate-y-1/2 justify-center px-[3.25rem]">
          {titleSlotRef ? (
            <div
              ref={titleSlotRef}
              data-slot="mobile-header-title"
              className={cn(TITLE_ROW, 'pointer-events-auto')}
            />
          ) : (
            <h1 className={cn(TITLE_ROW, 'pointer-events-auto text-base font-medium text-foreground')}>
              <span className="min-w-0 truncate text-center">{title}</span>
            </h1>
          )}
        </div>
        {right ? (
          <div data-slot="mobile-header-actions" className={ACTIONS_SLOT}>
            {right}
          </div>
        ) : null}
      </div>
    </header>
  )
}
