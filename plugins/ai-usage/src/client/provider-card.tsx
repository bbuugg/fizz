import * as React from 'react'
import { AlertCircle } from 'lucide-react'
import type { ProviderUsage, UsageMetric } from '../shared/types'
import {
  formatError,
  formatReset,
  metricLabel,
  metricPercent,
  metricSubline,
  metricValue,
  providerKindLabel,
  providerName,
  sourceLabel,
  translateOr,
  type Translate
} from './format'

function toneFor(percent: number | undefined): 'warn' | 'danger' | undefined {
  if (percent === undefined) return undefined
  if (percent >= 90) return 'danger'
  if (percent >= 70) return 'warn'
  return undefined
}

function MetricBlock({
  metric,
  t,
  now,
  primary
}: {
  metric: UsageMetric
  t: Translate
  now: number
  primary?: boolean
}) {
  const label = metricLabel(metric, t)
  const value = metricValue(metric, t)
  const percent = metric.unlimited ? undefined : metricPercent(metric)
  const reset = formatReset(metric.resetsAt, t, now)
  const sub = metricSubline(metric, t)
  const tone = toneFor(percent)
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-xs text-muted-foreground" title={label}>
          {label}
        </span>
        <span
          className={
            primary
              ? 'shrink-0 text-base font-semibold tabular-nums text-foreground'
              : 'shrink-0 text-xs font-medium tabular-nums text-foreground'
          }
        >
          {value}
        </span>
      </div>
      {percent !== undefined && (
        <div className="aiu-bar mt-1.5" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)}>
          <div
            className="aiu-bar-fill"
            data-tone={tone}
            style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
          />
        </div>
      )}
      {(sub || reset) && (
        <div className="mt-1 flex flex-wrap items-center justify-between gap-x-2 text-[11px] text-muted-foreground">
          <span>{sub ?? ''}</span>
          {reset && <span className="shrink-0">{reset}</span>}
        </div>
      )}
    </div>
  )
}

export function ProviderCard({
  provider,
  t,
  now,
  detailed = false
}: {
  provider: ProviderUsage
  t: Translate
  now: number
  detailed?: boolean
}) {
  const name = providerName(provider, t)
  const kind = providerKindLabel(provider, t)
  const errorText = formatError(provider.error, t)
  const source = sourceLabel(provider.source, t)
  const [primary, ...rest] = provider.metrics
  const details = provider.details ?? []

  return (
    <div className="rounded-xl border border-border/60 bg-background/50 p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-sm font-medium text-foreground" title={name}>
              {name}
            </span>
            <span className="shrink-0 rounded bg-foreground/5 px-1.5 py-0.5 text-[10px] text-muted-foreground">
              {kind}
            </span>
            {provider.stale && (
              <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] text-amber-600 dark:text-amber-400">
                {t('数据已过期')}
              </span>
            )}
          </div>
          {provider.stale && errorText && (
            <div className="mt-1 flex items-start gap-1 text-[11px] text-amber-600 dark:text-amber-400">
              <AlertCircle className="mt-px size-3 shrink-0" />
              <span className="break-words">{errorText}</span>
            </div>
          )}
        </div>
        {source && (detailed || provider.source !== 'api') && (
          <span className="shrink-0 text-[10px] text-muted-foreground">{source}</span>
        )}
      </div>

      {provider.status === 'error' && errorText && (
        <div
          role="alert"
          className="mt-2 flex items-start gap-1.5 rounded-lg bg-destructive/10 px-2 py-1.5 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
          <span className="break-words">{errorText}</span>
        </div>
      )}

      {primary && (
        <div className="mt-2">
          <MetricBlock metric={primary} t={t} now={now} primary />
        </div>
      )}

      {rest.length > 0 && (
        <div className={detailed ? 'mt-2.5 grid gap-2 sm:grid-cols-2' : 'mt-2 space-y-2'}>
          {rest.map((metric, index) => (
            <MetricBlock key={`${metric.key}-${metric.name ?? index}`} metric={metric} t={t} now={now} />
          ))}
        </div>
      )}

      {details.length > 0 && (
        <div className="mt-2 space-y-0.5 border-t border-border/50 pt-2 text-[11px] text-muted-foreground">
          {details.map((detail, index) => {
            const label = detail.label ?? (detail.key ? translateOr(t, detail.key) : '')
            return (
              <div key={`${detail.key ?? detail.label ?? index}`} className="flex justify-between gap-2">
                <span className="shrink-0">{label}</span>
                {detail.value && <span className="truncate text-foreground/80">{detail.value}</span>}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
