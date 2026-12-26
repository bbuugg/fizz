/**
 * 设置里的单选控件：点击弹出锚定浮层，选项纵向排列、当前项高亮打勾，不跳二级页面。
 *
 * - `SettingsChoicePopover`：整行设置项（左侧标题 / 说明，右侧当前值 + 切换箭头），
 *   直接作为 `SettingsGroup` 的子节点使用，适合识别语言、识别服务、明暗、标签样式、
 *   会话标题模型这类「就是几个选项选一个」的设置。
 * - `SettingsInlineChoice`：紧凑触发器，显示当前值、点击同样弹出带勾选的列表，用于
 *   放不下整行标题 / 说明的紧凑位置（如通知音效的试听音色）。
 *   ⚠️ **弹窗内**的单选不走这里：用 `Segmented`（见 `shared/components/Segmented.tsx`）。
 */
import { useState, type ReactNode } from 'react'
import { Check, ChevronsUpDown } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@fizz/ui/popover'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

export interface SettingsChoicePopoverOption<T extends string = string> {
  value: T
  label: string
}

function ChoiceMenu<T extends string>({
  title,
  value,
  options,
  onSelect,
  footer,
  align = 'end'
}: {
  title: string
  value: T
  options: readonly SettingsChoicePopoverOption<T>[]
  onSelect: (value: T) => void
  footer?: ReactNode
  align?: 'start' | 'end'
}) {
  return (
    <PopoverContent
      side="bottom"
      align={align}
      sideOffset={6}
      className="w-60 max-w-[calc(100vw-2rem)] gap-0 overflow-hidden rounded-2xl p-1.5"
    >
      <div role="listbox" aria-label={title} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {options.map((option) => {
          const selected = option.value === value
          return (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={selected}
              onClick={() => onSelect(option.value)}
              className={cn(
                'flex min-h-9 w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm transition-colors',
                selected
                  ? 'text-primary'
                  : 'text-foreground hover:bg-primary-soft active:bg-primary-soft focus-visible:outline-2 focus-visible:outline-ring'
              )}
            >
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {selected && <Check aria-hidden className="size-4 shrink-0 text-primary" />}
            </button>
          )
        })}
      </div>
      {footer ? <div className="mt-1 shrink-0 border-t border-border/60 px-3 py-2">{footer}</div> : null}
    </PopoverContent>
  )
}

export function SettingsChoicePopover<T extends string>({
  title,
  description,
  icon,
  valueLabel,
  options,
  value,
  onSelect,
  footer,
  disabled = false
}: {
  title: string
  description?: string
  icon?: ReactNode
  valueLabel: string
  options: readonly SettingsChoicePopoverOption<T>[]
  value: T
  onSelect: (value: T) => void
  footer?: ReactNode
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          disabled={disabled}
          className="flex min-h-11 w-full items-center gap-3 px-3.5 py-3 text-left transition-colors hover:bg-primary-soft active:bg-primary-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-expanded:bg-primary-soft"
        >
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5 text-sm text-foreground">
              {icon && (
                <span aria-hidden className="shrink-0 text-muted-foreground">
                  {icon}
                </span>
              )}
              <span className="min-w-0 truncate">{title}</span>
            </span>
            {description && (
              <span className="mt-0.5 block text-xs leading-4 text-muted-foreground">
                {description}
              </span>
            )}
          </span>
          <span className="max-w-[45%] shrink-0 truncate text-right text-[0.8125rem] text-muted-foreground">
            {valueLabel}
          </span>
          <ChevronsUpDown aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <ChoiceMenu
        title={title}
        value={value}
        options={options}
        footer={footer}
        onSelect={(next) => {
          onSelect(next)
          setOpen(false)
        }}
      />
    </Popover>
  )
}

export function SettingsInlineChoice<T extends string>({
  ariaLabel,
  value,
  valueLabel,
  options,
  onSelect,
  disabled = false,
  align = 'start',
  className
}: {
  ariaLabel: string
  value: T
  /** 不传时显示当前选项的 label */
  valueLabel?: string
  options: readonly SettingsChoicePopoverOption<T>[]
  onSelect: (value: T) => void
  disabled?: boolean
  align?: 'start' | 'end'
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const current = options.find((option) => option.value === value)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          disabled={disabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={ariaLabel}
          className={cn(
            'inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-lg border border-transparent bg-muted px-2.5 text-xs text-foreground shadow-none transition-colors hover:bg-primary-soft active:bg-primary-soft focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 aria-expanded:bg-primary-soft',
            className
          )}
        >
          <span className="min-w-0 truncate">{valueLabel ?? current?.label ?? value}</span>
          <ChevronsUpDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <ChoiceMenu
        title={ariaLabel}
        value={value}
        options={options}
        align={align}
        onSelect={(next) => {
          onSelect(next)
          setOpen(false)
        }}
      />
    </Popover>
  )
}
