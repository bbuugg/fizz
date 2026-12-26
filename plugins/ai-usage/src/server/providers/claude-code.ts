import type { UsageDetail, UsageMetric } from '../../shared/types'
import { ProviderError, errorFromUnknown } from '../errors'
import { clampPercent, fetchJson, num, toIsoMs } from '../http'
import { readClaudeCredentials, scanClaudeTranscripts } from '../local-cli'
import type { UsageSettings } from '../settings'
import type { ProviderData } from './types'

function windowMetric(key: string, window: any): UsageMetric | null {
  if (!window || typeof window !== 'object') return null
  const utilization = num(window.utilization)
  const resetsAt = toIsoMs(window.resets_at ?? window.resetsAt)
  if (utilization === undefined && resetsAt === undefined) return null
  const metric: UsageMetric = { key, format: 'percent' }
  if (utilization !== undefined) metric.percent = clampPercent(utilization)
  if (resetsAt !== undefined) metric.resetsAt = resetsAt
  return metric
}

export function parseClaudeUsage(data: Record<string, any>): { metrics: UsageMetric[] } {
  const metrics: UsageMetric[] = []
  const fiveHour = windowMetric('claude_five_hour', data?.five_hour ?? data?.fiveHour)
  const week = windowMetric('claude_week', data?.seven_day ?? data?.sevenDay)
  const weekSonnet = windowMetric('claude_week_sonnet', data?.seven_day_sonnet ?? data?.sevenDaySonnet)
  const weekOpus = windowMetric('claude_week_opus', data?.seven_day_opus ?? data?.sevenDayOpus)
  for (const metric of [fiveHour, week, weekSonnet, weekOpus]) {
    if (metric) metrics.push(metric)
  }

  if (!metrics.length && Array.isArray(data?.limits)) {
    for (const item of data.limits as Array<Record<string, any>>) {
      const kind = typeof item?.kind === 'string' ? item.kind.toLowerCase() : ''
      const percent = num(item?.percent ?? item?.utilization)
      const resetsAt = toIsoMs(item?.resets_at ?? item?.resetsAt)
      if (percent === undefined && resetsAt === undefined) continue
      const key =
        kind === 'session' || kind.includes('five')
          ? 'claude_five_hour'
          : kind.includes('opus')
            ? 'claude_week_opus'
            : kind.includes('sonnet')
              ? 'claude_week_sonnet'
              : 'claude_week'
      if (metrics.some((m) => m.key === key)) continue
      metrics.push({
        key,
        format: 'percent',
        ...(percent !== undefined ? { percent: clampPercent(percent) } : {}),
        ...(resetsAt !== undefined ? { resetsAt } : {})
      })
    }
  }
  return { metrics }
}

export async function fetchClaudeCode(settings: UsageSettings, now: number): Promise<ProviderData> {
  const creds = await readClaudeCredentials(settings)
  const expired = creds.expiresAt !== undefined && creds.expiresAt <= now + 60_000

  if (!expired) {
    try {
      const data = await fetchJson<Record<string, any>>('https://api.anthropic.com/api/oauth/usage', {
        headers: {
          Authorization: `Bearer ${creds.accessToken}`,
          'anthropic-beta': 'oauth-2025-04-20',
          'User-Agent': 'claude-code/2.0.0'
        },
        secrets: [creds.accessToken],
        timeoutMs: 12000
      })
      const { metrics } = parseClaudeUsage(data)
      if (!metrics.length) throw new ProviderError('err_unavailable')
      const details: UsageDetail[] = []
      const plan = [creds.subscriptionType, creds.rateLimitTier].filter(Boolean).join(' · ')
      if (plan) details.push({ key: 'detail_plan', value: plan })
      return { metrics, details: details.length ? details : undefined, source: 'api' }
    } catch (err) {
      const fallback = await fallbackTranscripts(creds.configDir, now)
      if (fallback) return fallback
      const info = errorFromUnknown(err)
      throw new ProviderError(info.key, info.detail)
    }
  }

  const fallback = await fallbackTranscripts(creds.configDir, now)
  if (fallback) return fallback
  throw new ProviderError('err_expired_credentials', creds.path)
}

async function fallbackTranscripts(configDir: string, now: number): Promise<ProviderData | null> {
  try {
    const usage = await scanClaudeTranscripts(configDir, now)
    if (!usage || usage.weekTokens <= 0) return null
    const metrics: UsageMetric[] = [
      { key: 'week_tokens', used: usage.weekTokens, format: 'tokens' },
      { key: 'today_tokens', used: usage.todayTokens, format: 'tokens' }
    ]
    return { metrics, source: 'local-logs' }
  } catch {
    return null
  }
}
