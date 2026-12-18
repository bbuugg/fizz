"use client";

/**
 * 面板右上角菜单入口的统一触发器：自动布局与面板操作共用同一颗幽灵按钮，
 * 保证两颗入口的尺寸、颜色、悬停提示与点击反馈完全一致。
 */
import type { ReactNode } from 'react'
import { Button } from '@fizz/ui/button'
import { PopoverTrigger } from '@fizz/ui/popover'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

export type PanelMenuBadgeTone = 'primary' | 'muted' | 'danger'

const BADGE_TONE_CLASS: Record<PanelMenuBadgeTone, string> = {
  primary: 'bg-primary text-primary-foreground',
  muted: 'bg-muted-foreground text-background',
  danger: 'bg-destructive text-white'
}

export function PanelMenuTrigger({
  label,
  icon,
  triggerClassName,
  badge,
  badgeTone = 'primary',
  badgeLabel
}: {
  label: string
  icon: ReactNode
  triggerClassName?: string
  /** 入口右上角徽标；空值不渲染 */
  badge?: ReactNode
  badgeTone?: PanelMenuBadgeTone
  badgeLabel?: string
}) {
  return (
    <IconTip label={label} side="bottom">
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={label}
          className={cn('relative size-[28px] text-muted-foreground', triggerClassName)}
        >
          {icon}
          {badge !== undefined && badge !== null && badge !== false && badge !== '' ? (
            <span
              aria-hidden={badgeLabel ? undefined : true}
              aria-label={badgeLabel}
              title={badgeLabel}
              className={cn(
                'pointer-events-none absolute -top-0.5 -right-0.5 min-w-3.5 rounded-full px-0.5 text-center text-[0.5625rem] leading-3.5 font-medium tabular-nums',
                BADGE_TONE_CLASS[badgeTone]
              )}
            >
              {badge}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
    </IconTip>
  )
}
