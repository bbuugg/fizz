"use client"
/**
 * 工具条右上角的小型分段切换（统一/并排、预览/编辑）：
 * 灰底胶囊 + 选中格白底浮起，与 GitHub 的观感一致。
 */
import type { ReactNode } from 'react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'

export interface SegmentedOption<T extends string> {
  value: T
  label: string
  /** 传 icon 渲染纯图标格（24×24 + IconTip）；不传则渲染文字格 */
  icon?: ReactNode
}

export function SegmentedToggle<T extends string>({
  value,
  onChange,
  options,
  className
}: {
  value: T
  onChange: (value: T) => void
  options: readonly SegmentedOption<T>[]
  className?: string
}) {
  return (
    <div className={cn('flex shrink-0 items-center gap-0.5 rounded-md bg-muted p-0.5', className)}>
      {options.map((option) => {
        const active = value === option.value
        if (!option.icon) {
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(option.value)}
              className={cn(
                'flex h-6 items-center justify-center rounded-[4px] px-2.5 text-xs font-medium whitespace-nowrap transition-colors',
                active
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {option.label}
            </button>
          )
        }
        return (
          <IconTip key={option.value} label={option.label}>
            <button
              type="button"
              aria-label={option.label}
              aria-pressed={active}
              onClick={() => onChange(option.value)}
              className={cn(
                'flex size-6! items-center justify-center rounded-[4px]',
                active
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:text-foreground'
              )}
            >
              {option.icon}
            </button>
          </IconTip>
        )
      })}
    </div>
  )
}
