"use client";

/**
 * 手机版子级页面通用顶栏：左侧返回，中间标题（或标题槽位），右侧放操作图标。
 * 样式以已归档会话列表的顶栏为准：h-14、顶部安全区、圆形返回键、单行截断标题。
 */
import type { ReactNode } from 'react'
import { ChevronLeft } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

const BACK_BUTTON =
  '-ml-2 flex size-10 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

export function MobileSubpageHeader({
  title,
  onBack,
  backLabel,
  right,
  titleSlotRef,
  className
}: {
  /** 标题文本；使用 `titleSlotRef` 时可省略 */
  title?: ReactNode
  onBack: () => void
  /** 返回按钮的无障碍名称与悬停提示 */
  backLabel: string
  /** 右侧操作区（图标按钮等） */
  right?: ReactNode
  /** 标题槽位（会话详情由 ConversationTab portal 标题进来） */
  titleSlotRef?: (node: HTMLDivElement | null) => void
  className?: string
}) {
  return (
    <header
      className={cn(
        'box-content flex h-14 shrink-0 items-center gap-1 bg-background px-3',
        className
      )}
      style={{ paddingTop: 'var(--safe-area-inset-top, 0px)' }}
    >
      <button
        type="button"
        aria-label={backLabel}
        title={backLabel}
        onClick={onBack}
        className={BACK_BUTTON}
      >
        <ChevronLeft className="size-6" />
      </button>
      {titleSlotRef ? (
        <div ref={titleSlotRef} className="flex min-w-0 flex-1 items-center" />
      ) : (
        <h1 className="min-w-0 flex-1 truncate text-lg font-medium text-foreground">
          {title}
        </h1>
      )}
      {right ? (
        <div className="-mr-2 flex shrink-0 items-center gap-0.5">{right}</div>
      ) : null}
    </header>
  )
}
