"use client"
import { getLanguage, subscribeLanguage, t } from '@fizz/i18n'
import { useSyncExternalStore } from 'react'

/**
 * 日期选择器（只选日，不含时间）：shadcn 的 `Calendar` + `Popover` 组合。
 *
 * 与 `DateTimePicker` 同源同风格，只是去掉时 / 分两列。不用原生 `<input type="date">`：
 * 日历面板由浏览器画、样式跟不了主题，各平台长得完全不一样。
 */
import * as React from "react"
import { Calendar as CalendarIcon } from "lucide-react"
import { zhCN } from "react-day-picker/locale"
import { cn } from "cn"
import { Button } from "./button"
import { Calendar } from "./calendar"
import { Popover, PopoverContent, PopoverTrigger } from "./popover"

/** `YYYY-MM-DD`（本地时区） */
function formatDate(date: Date): string {
  const pad = (n: number): string => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

export interface DatePickerProps {
  /** 当前值；`undefined` / `null` = 还没选 */
  value?: Date | null
  /** 选好 / 清除时回调（清除给 `undefined`） */
  onChange: (value: Date | undefined) => void
  /** 没有值时的占位文案 */
  placeholder?: string
  /** 挂到触发按钮上，配合 `<Label htmlFor>` 使用 */
  id?: string
  ariaLabel?: string
  disabled?: boolean
  className?: string
  /** 日历语言，默认中文 */
  locale?: React.ComponentProps<typeof Calendar>["locale"]
}

export function DatePicker({
  value,
  onChange,
  placeholder,
  id,
  ariaLabel,
  disabled,
  className,
  locale = zhCN
}: DatePickerProps) {
  useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage)
  const placeholderText = placeholder ?? t('选择日期')
  const [open, setOpen] = React.useState(false)
  const selected = value ?? undefined
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          // 这个控件可能被放进 `<form>`：不写死 button 的话点开会直接提交表单
          type="button"
          id={id}
          aria-label={ariaLabel}
          variant="outline"
          disabled={disabled}
          data-empty={!selected}
          className={cn(
            "w-full justify-start text-left font-normal data-[empty=true]:text-muted-foreground",
            className
          )}
        >
          <CalendarIcon className="size-4 shrink-0" />
          {selected ? formatDate(selected) : placeholderText}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto gap-0 p-0">
        <Calendar
          mode="single"
          selected={selected}
          onSelect={day => {
            onChange(day)
            setOpen(false)
          }}
          autoFocus
          locale={locale}
          showOutsideDays={false}
        />
        {selected && (
          <div className="flex justify-end border-t border-border/60 p-1">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7"
              onClick={() => {
                onChange(undefined)
                setOpen(false)
              }}
            >
              {t('清除')}
            </Button>
          </div>
        )}
      </PopoverContent>
    </Popover>
  )
}
