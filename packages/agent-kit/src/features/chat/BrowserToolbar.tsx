import { useEffect, useRef, type ReactNode } from 'react'
import { CircleAlert, Eye, Hand, Monitor, Smartphone, SquareTerminal, TriangleAlert, Users } from 'lucide-react'
import type { BrowserControl, BrowserDisplay } from '@fizz/workspace/browser-types'
import { Button } from '@fizz/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger } from '@fizz/ui/select'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'

export function IconAction({
  title,
  children,
  onClick,
  pressed,
  disabled,
  variant = 'ghost'
}: {
  title: string
  children: ReactNode
  onClick: () => void
  pressed?: boolean
  disabled?: boolean
  variant?: 'ghost' | 'bare'
}) {
  return (
    <IconTip label={title} side="bottom">
      <Button
        type="button"
        size="icon-sm"
        variant={variant}
        aria-label={title}
        aria-pressed={pressed}
        aria-disabled={disabled}
        className={cn(
          'size-7 min-h-6 min-w-6 aria-pressed:text-primary',
          disabled && 'opacity-40'
        )}
        onClick={() => {
          if (!disabled) onClick()
        }}
      >
        {children}
      </Button>
    </IconTip>
  )
}

export function BrowserToolbar({ children }: { children: ReactNode }) {
  const tr = useT()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const bar = ref.current!
    if ('focusGroup' in HTMLElement.prototype) return
    const buttons = Array.from(bar.querySelectorAll('button'))
    const focus = (e?: FocusEvent) =>
      buttons.forEach((b, i) => {
        b.tabIndex = e ? (b === e.target ? 0 : -1) : i ? -1 : 0
      })
    const key = (e: KeyboardEvent) => {
      const i = buttons.indexOf(e.target as HTMLButtonElement)
      const step = getComputedStyle(bar).direction === 'rtl' ? -1 : 1
      const index = (
        { Home: 0, End: buttons.length - 1, ArrowRight: i + step, ArrowLeft: i - step } as Record<
          string,
          number
        >
      )[e.key]
      if (index === undefined || i < 0) return
      e.preventDefault()
      buttons[(index + buttons.length) % buttons.length].focus()
    }
    focus()
    bar.addEventListener('focusin', focus)
    bar.addEventListener('keydown', key)
    return () => {
      bar.removeEventListener('focusin', focus)
      bar.removeEventListener('keydown', key)
    }
  }, [])
  return (
    <div
      role="toolbar"
      {...{ focusgroup: 'toolbar wrap' }}
      ref={ref}
      aria-label={tr('浏览器工具')}
      className="flex shrink-0 snap-x items-center gap-1 overflow-x-auto no-scrollbar px-2 py-1"
    >
      {children}
    </div>
  )
}

export function BrowserStatus({ display, control, setControl, errors, warnings, debug, activity, toggleDebug, showAI, showDisplay, displayControl, children }: {
  display: BrowserDisplay
  control: BrowserControl
  setControl: (mode: BrowserControl) => void
  errors: number
  warnings: number
  debug: boolean
  activity?: string
  toggleDebug: () => void
  showAI: () => void
  showDisplay?: () => void
  displayControl?: ReactNode
  children: ReactNode
}) {
  const tr = useT()
  const modes = {
    shared: { icon: Users, label: tr('协作') },
    manual: { icon: Hand, label: tr('手动接管') },
    observe: { icon: Eye, label: tr('仅观察') }
  }
  const ModeIcon = modes[control].icon
  const dimensions = `${display.width} × ${display.height}`
  const devTitle = errors || warnings
    ? tr('开发者工具 · {errors} 个错误，{warnings} 个警告', { errors, warnings })
    : tr('开发者工具')
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 px-2 py-1 text-xs text-muted-foreground">
      <IconTip label={devTitle}>
        <Button variant="ghost" size="xs" aria-label={devTitle} aria-pressed={debug} onClick={toggleDebug}
          className="h-7 gap-1.5 tabular-nums aria-pressed:bg-accent aria-pressed:text-foreground">
          <SquareTerminal className="size-4" />
          {errors > 0 && <span className="flex items-center gap-1 text-destructive"><CircleAlert />{errors}</span>}
          {warnings > 0 && <span className="flex items-center gap-1"><TriangleAlert />{warnings}</span>}
        </Button>
      </IconTip>
      {displayControl ?? (
        <Button size="xs" variant="ghost" className="h-7 tabular-nums" disabled={control === 'observe'} onClick={showDisplay}>
          {display.mode === 'mobile' ? <Smartphone className="size-3.5" /> : <Monitor className="size-3.5" />}
          {dimensions}
        </Button>
      )}
      {children}
      <div className="ml-auto flex min-w-0 max-w-full items-center gap-1">
        <IconTip label={activity || tr('已连接')}>
          <Button size="xs" variant="ghost" aria-label={activity || tr('已连接')} onClick={showAI}
            className="h-7 min-w-6 shrink gap-1.5">
            <span className={cn('size-1.5 shrink-0 rounded-full bg-primary', activity && 'motion-safe:animate-pulse')} />
            <span className="hidden max-w-40 truncate @md:inline">{activity || tr('已连接')}</span>
          </Button>
        </IconTip>
        <Select value={control} onValueChange={setControl}>
          <SelectTrigger variant="muted" aria-label={tr('控制权')} className="h-7! gap-1.5 px-2 py-0 text-xs text-foreground">
            <ModeIcon className="size-3.5" />{modes[control].label}
          </SelectTrigger>
          <SelectContent align="end" className="w-max min-w-40">
            {Object.entries(modes).map(([value, { icon: Icon, label }]) => (
              <SelectItem key={value} value={value}>
                <span className="flex items-center gap-2 whitespace-nowrap">
                  <Icon className="size-4" />
                  {value === 'shared' && control === 'manual' ? tr('交还 AI') : label}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )
}
