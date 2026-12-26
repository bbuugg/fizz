import type { UsageDetail, UsageMetric } from '../../shared/types'
import { ProviderError, errorFromUnknown } from '../errors'
import { clampPercent, fetchJson, num, toIsoMs } from '../http'
import { readCodexAuth, scanCodexRateLimits } from '../local-cli'
import type { UsageSettings } from '../settings'
import type { ProviderData } from './types'

function windowKey(minutes?: number): string {
  if (minutes !== undefined) {
    if (minutes >= 240 && minutes <= 360) return 'window_5h'
    if (minutes >= 9000) return 'window_week'
  }
  return 'window_generic'
}

function parseWindow(window: any, now: number): UsageMetric | null {
  if (!window || typeof window !== 'object') return null
  const usedPercent = num(window.used_percent ?? window.usedPercent)
  const seconds = num(window.limit_window_seconds) ?? num(window.window_seconds)
  const minutesField = num(window.window_minutes) ?? num(window.limit_window_minutes)
  const minutes =
    seconds !== undefined && seconds > 0
      ? Math.round(seconds / 60)
      : minutesField !== undefined
        ? Math.round(minutesField)
        : undefined

  let resetsAt = toIsoMs(window.reset_at ?? window.resets_at)
  if (resetsAt === undefined) {
    const after = num(window.reset_after_seconds ?? window.resets_in_seconds)
    if (after !== undefined) resetsAt = now + after * 1000
  }
  if (usedPercent === undefined && resetsAt === undefined) return null
  const metric: UsageMetric = { key: windowKey(minutes), format: 'percent' }
  if (usedPercent !== undefined) metric.percent = clampPercent(usedPercent)
  if (resetsAt !== undefined) metric.resetsAt = resetsAt
  if (minutes !== undefined) metric.windowMinutes = minutes
  return metric
}

export function parseCodexUsage(data: Record<string, any>, now: number): { metrics: UsageMetric[]; details?: UsageDetail[] } {
  const rl = (data?.rate_limit ?? data?.rate_limits ?? data ?? {}) as Record<string, any>
  const metrics: UsageMetric[] = []
  const primary = parseWindow(rl?.primary_window ?? rl?.primary, now)
  const secondary = parseWindow(rl?.secondary_window ?? rl?.secondary, now)
  if (primary) metrics.push(primary)
  if (secondary) metrics.push(secondary)

  const credits = (data?.credits ?? rl?.credits) as Record<string, any> | undefined
  if (credits && typeof credits === 'object') {
    if (credits.unlimited === true) {
      metrics.push({ key: 'codex_credits', unlimited: true, format: 'currency', unit: '$' })
    } else {
      const balance = num(credits.balance)
      if (balance !== undefined) {
        metrics.push({ key: 'codex_credits', remaining: balance, format: 'currency', unit: '$' })
      }
    }
  }

  const details: UsageDetail[] = []
  const plan = data?.plan_type ?? data?.planType
  if (typeof plan === 'string' && plan.trim()) details.push({ key: 'detail_plan', value: plan.trim() })
  return { metrics, details: details.length ? details : undefined }
}

export async function fetchCodex(settings: UsageSettings, now: number): Promise<ProviderData> {
  const auth = await readCodexAuth(settings)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.accessToken}`,
    Accept: 'application/json',
    'User-Agent': 'codex_cli_rs/0.50.0'
  }
  if (auth.accountId) headers['ChatGPT-Account-Id'] = auth.accountId

  const urls = [
    'https://chatgpt.com/backend-api/wham/usage',
    'https://chatgpt.com/backend-api/codex/usage'
  ]
  let lastErr: unknown
  for (const url of urls) {
    try {
      const data = await fetchJson<Record<string, any>>(url, {
        headers,
        secrets: [auth.accessToken],
        timeoutMs: 12000
      })
      const parsed = parseCodexUsage(data, now)
      if (parsed.metrics.length) return { ...parsed, source: 'api' }
      lastErr = new ProviderError('err_unavailable')
    } catch (err) {
      lastErr = err
      const status = (err as { status?: number }).status
      if (status === 401 || status === 403) break
    }
  }

  const local = await fallbackLocalRateLimits(auth.codexDir, now)
  if (local) return local
  const info = errorFromUnknown(lastErr)
  throw new ProviderError(info.key, info.detail)
}

async function fallbackLocalRateLimits(codexDir: string, now: number): Promise<ProviderData | null> {
  try {
    const found = await scanCodexRateLimits(codexDir, now)
    if (!found) return null
    const parsed = parseCodexUsage({ rate_limit: found.rateLimits }, now)
    if (!parsed.metrics.length) return null
    return { ...parsed, source: 'local-logs' }
  } catch {
    return null
  }
}
