import { Progress } from '@fizz/ui/progress'
import { cn } from './context'
import { monitorTrend } from './monitor-trend'

export const LOAD_TEXT_CLASS = {
  normal: '', elevated: 'text-amber-500', critical: 'text-destructive'
}

export function loadLevel(percent: number): keyof typeof LOAD_TEXT_CLASS {
  return percent >= 90 ? 'critical' : percent >= 75 ? 'elevated' : 'normal'
}

export const pct = Math.round

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.max(0, Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10)))
  const value = bytes / 1024 ** index
  return `${index === 0 || value >= 100 ? Math.round(value) : value.toFixed(1)} ${units[index]}`
}

export function formatRate(bytesPerSec: number): string {
  return `${formatBytes(bytesPerSec)}/s`
}

export function formatUptime(sec: number, t: (key: string, vars: Record<string, number>) => string): string {
  if (!Number.isFinite(sec) || sec <= 0) return '—'
  if (sec < 60) return t('{n} 秒', { n: Math.floor(sec) })
  const m = Math.floor(sec / 60)
  const h = Math.floor(m / 60)
  const d = Math.floor(h / 24)
  if (d > 0) return t('{d} 天 {h} 时', { d, h: h % 24 })
  if (h > 0) return t('{h} 时 {m} 分', { h, m: m % 60 })
  return t('{m} 分', { m })
}

export function Sparkline({ label, solid, dashed = [], scale = 'percent', height }: {
  label: string
  solid: (number | undefined)[]
  dashed?: (number | undefined)[]
  scale?: 'percent' | 'auto'
  height: number
}) {
  const { solidPath, dashedPath } = monitorTrend(solid, dashed, height, scale)
  return (
    <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" style={{ height }}
      className="w-full" role="img" aria-label={label} fill="none" strokeWidth={1.5}>
      <path d={solidPath} stroke="var(--foreground)" vectorEffect="non-scaling-stroke" />
      {dashedPath && <path d={dashedPath} stroke="var(--muted-foreground)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
    </svg>
  )
}

export function UsageBar({ label, used, total, percent }: {
  label: string
  used: number
  total: number
  percent: number
}) {
  return (
    <div className="space-y-0.5">
      <div className="flex items-baseline justify-between gap-2 text-[0.6875rem]">
        <span className="truncate text-muted-foreground">{label}</span>
        <span className={cn('shrink-0 tabular-nums text-foreground', LOAD_TEXT_CLASS[loadLevel(percent)])}>
          {formatBytes(used)} / {formatBytes(total)} · {pct(percent)}%
        </span>
      </div>
      <Progress aria-label={label} value={percent} className="h-1.5" />
    </div>
  )
}
