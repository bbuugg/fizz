import type { ProviderUsage, UsageError, UsageMetric, UsageSnapshot } from '../shared/types'

export type Translate = (key: string, vars?: Record<string, string | number>) => string

export function translateOr(t: Translate, key: string, fallback?: string): string {
  const translated = t(key)
  if (translated !== key) return translated
  return fallback ?? key
}

export function metricPercent(metric: UsageMetric): number | undefined {
  if (typeof metric.percent === 'number' && Number.isFinite(metric.percent)) {
    return Math.max(0, Math.min(100, metric.percent))
  }
  if (typeof metric.used === 'number' && typeof metric.total === 'number' && metric.total > 0) {
    return Math.max(0, Math.min(100, (metric.used / metric.total) * 100))
  }
  if (typeof metric.remaining === 'number' && typeof metric.total === 'number' && metric.total > 0) {
    return Math.max(0, Math.min(100, 100 - (metric.remaining / metric.total) * 100))
  }
  return undefined
}

export function formatCompact(value: number): string {
  const abs = Math.abs(value)
  if (abs >= 1_000_000_000) return `${trimZero(value / 1_000_000_000)}B`
  if (abs >= 1_000_000) return `${trimZero(value / 1_000_000)}M`
  if (abs >= 1_000) return `${trimZero(value / 1_000)}K`
  return String(Math.round(value * 100) / 100)
}

function trimZero(value: number): string {
  return value.toFixed(1).replace(/\.0$/, '')
}

export function formatCurrency(value: number, symbol = '$'): string {
  const abs = Math.abs(value)
  if (abs >= 1) return `${symbol}${value.toFixed(2)}`
  if (abs === 0) return `${symbol}0.00`
  const fixed = value.toFixed(4).replace(/0+$/, '')
  const parts = fixed.split('.')
  if (parts[1] && parts[1].length < 2) return `${symbol}${parts[0]}.${parts[1].padEnd(2, '0')}`
  return `${symbol}${fixed}`
}

export function formatMetricNumber(value: number, format?: UsageMetric['format'], unit?: string): string {
  if (format === 'currency') return formatCurrency(value, unit || '$')
  if (format === 'tokens') return formatCompact(value)
  if (format === 'percent') return `${Math.round(value)}%`
  const rounded = Math.round(value * 100) / 100
  if (Math.abs(rounded) >= 10000) return formatCompact(rounded)
  return rounded.toLocaleString('en-US')
}

export function metricLabel(metric: UsageMetric, t: Translate): string {
  let label: string
  if (metric.key === 'window_generic' && metric.windowMinutes !== undefined) {
    label = t('{n} 分钟窗口', { n: metric.windowMinutes })
    if (label === '{n} 分钟窗口') label = `${metric.windowMinutes}m`
  } else {
    label = translateOr(t, metric.key, metric.label)
  }
  return metric.name ? `${label} · ${metric.name}` : label
}

export function metricValue(metric: UsageMetric, t: Translate): string {
  if (metric.unlimited) return t('无限')
  const percent = metricPercent(metric)
  if (metric.format === 'percent' && percent !== undefined) return `${Math.round(percent)}%`
  if (typeof metric.remaining === 'number') return formatMetricNumber(metric.remaining, metric.format, metric.unit)
  if (typeof metric.used === 'number') return formatMetricNumber(metric.used, metric.format, metric.unit)
  if (typeof metric.total === 'number') return formatMetricNumber(metric.total, metric.format, metric.unit)
  if (percent !== undefined) return `${Math.round(percent)}%`
  return '—'
}

export function metricSubline(metric: UsageMetric, t: Translate): string | undefined {
  if (metric.unlimited) return undefined
  const parts: string[] = []
  if (typeof metric.used === 'number' && typeof metric.total === 'number' && metric.format !== 'percent') {
    parts.push(`${t('used')} ${formatMetricNumber(metric.used, metric.format, metric.unit)}`)
    parts.push(`${t('total')} ${formatMetricNumber(metric.total, metric.format, metric.unit)}`)
  } else if (typeof metric.remaining === 'number' && typeof metric.total === 'number' && metric.format !== 'percent') {
    parts.push(`${t('remaining')} ${formatMetricNumber(metric.remaining, metric.format, metric.unit)}`)
    parts.push(`${t('total')} ${formatMetricNumber(metric.total, metric.format, metric.unit)}`)
  }
  return parts.length ? parts.join(' / ') : undefined
}

export function formatReset(resetsAt: number | undefined, t: Translate, now = Date.now()): string | undefined {
  if (resetsAt === undefined) return undefined
  const diff = resetsAt - now
  if (diff <= 0) return t('即将重置')
  const minutes = Math.ceil(diff / 60_000)
  if (minutes < 60) return t('{n} 分钟后重置', { n: Math.max(1, minutes) })
  const hours = Math.ceil(diff / 3_600_000)
  if (hours < 48) return t('{n} 小时后重置', { n: hours })
  const days = Math.ceil(diff / 86_400_000)
  return t('{n} 天后重置', { n: days })
}

export function formatRelative(ts: number, t: Translate, now = Date.now()): string {
  const diff = Math.max(0, now - ts)
  if (diff < 60_000) return t('刚刚')
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 60) return t('{n} 分钟前', { n: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('{n} 小时前', { n: hours })
  const days = Math.floor(hours / 24)
  return t('{n} 天前', { n: days })
}

export function providerName(provider: ProviderUsage, t: Translate): string {
  if (provider.id === 'relay') {
    const custom = provider.name && provider.name !== '中转站'
    return custom ? provider.name : translateOr(t, 'provider.relay', provider.name)
  }
  return translateOr(t, `provider.${provider.id}`, provider.name)
}

export function providerKindLabel(provider: ProviderUsage, t: Translate): string {
  if (provider.kind === 'balance') return t('按量余额')
  if (provider.kind === 'quota') return t('订阅额度')
  return t('本地用量')
}

export function sourceLabel(source: string | undefined, t: Translate): string | undefined {
  if (!source) return undefined
  return translateOr(t, `source.${source}`, source)
}

export function formatError(error: UsageError | undefined, t: Translate): string {
  if (!error) return ''
  const detail = error.detail?.trim()
  let text = t(error.key, { detail: detail ?? '' })
  if (text === error.key) text = detail ? `${error.key}: ${detail}` : error.key
  return text
    .replace(/\{detail\}/g, detail ?? '')
    .replace(/（\s*）/g, '')
    .replace(/\(\s*\)/g, '')
    .replace(/[：:]\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function summaryForSnapshot(snapshot: UsageSnapshot | null, t: Translate): string {
  if (!snapshot) return ''
  const ok = snapshot.providers.filter((p) => p.status === 'ok')
  const quotaProviders = ok.filter((p) => p.kind === 'quota')
  const balanceProviders = ok.filter((p) => p.kind === 'balance')
  const localProviders = ok.filter((p) => p.kind === 'local')

  let highestPercent: number | undefined
  const considerPercent = (provider: ProviderUsage) => {
    for (const metric of provider.metrics) {
      if (metric.unlimited || metric.key === 'cache_hit') continue
      const percent = metricPercent(metric)
      if (percent !== undefined && (highestPercent === undefined || percent > highestPercent)) {
        highestPercent = percent
      }
    }
  }
  quotaProviders.forEach(considerPercent)
  if (highestPercent !== undefined) return `${Math.round(highestPercent)}%`

  for (const provider of balanceProviders) {
    for (const metric of provider.metrics) {
      if (metric.format === 'currency' && typeof metric.remaining === 'number') {
        return formatCurrency(metric.remaining, metric.unit || '$')
      }
    }
  }
  balanceProviders.forEach(considerPercent)
  if (highestPercent !== undefined) return `${Math.round(highestPercent)}%`

  for (const provider of localProviders) {
    const today = provider.metrics.find((m) => m.key === 'today_tokens')
    if (today && typeof today.used === 'number') return formatCompact(today.used)
  }
  return ''
}

export function visibleProviders(snapshot: UsageSnapshot | null): ProviderUsage[] {
  if (!snapshot) return []
  return snapshot.providers.filter((p) => p.status !== 'unconfigured')
}

export function unconfiguredProviders(snapshot: UsageSnapshot | null): ProviderUsage[] {
  if (!snapshot) return []
  return snapshot.providers.filter((p) => p.status === 'unconfigured')
}
