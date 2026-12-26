import type { UsageMetric } from '../../shared/types'
import { ProviderError } from '../errors'
import { currencySymbol, fetchJson, num } from '../http'
import type { ProviderData } from './types'

function utcMonthStart(now: number): number {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)
}

function utcTodayStart(now: number): number {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
}

function bucketStartMs(bucket: Record<string, any>): number | undefined {
  const raw = bucket?.starting_at ?? bucket?.bucket_starting_at
  if (typeof raw !== 'string') return undefined
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : undefined
}

export async function fetchAnthropicAdmin(adminKey: string, now: number): Promise<ProviderData> {
  const startIso = new Date(utcMonthStart(now)).toISOString()
  const todayStart = utcTodayStart(now)
  const headers: Record<string, string> = {
    'x-api-key': adminKey,
    'anthropic-version': '2023-06-01'
  }
  const base = 'https://api.anthropic.com/v1/organizations'
  const query = `starting_at=${encodeURIComponent(startIso)}&bucket_width=1d&limit=31`
  const costUrl = `${base}/cost_report?${query}`
  const usageUrl = `${base}/usage_report/messages?${query}`

  const [costRes, usageRes] = await Promise.allSettled([
    fetchJson<Record<string, any>>(costUrl, { headers, secrets: [adminKey] }),
    fetchJson<Record<string, any>>(usageUrl, { headers, secrets: [adminKey] })
  ])

  if (costRes.status === 'rejected' && usageRes.status === 'rejected') {
    throw costRes.reason
  }

  const metrics: UsageMetric[] = []
  let symbol = '$'

  if (costRes.status === 'fulfilled') {
    let monthCost = 0
    let todayCost = 0
    let currency: unknown = 'USD'
    for (const bucket of (costRes.value?.data ?? []) as Array<Record<string, any>>) {
      const start = bucketStartMs(bucket) ?? 0
      for (const item of (bucket?.results ?? []) as Array<Record<string, any>>) {
        const amount = num(item?.amount)
        if (amount === undefined) continue
        if (typeof item?.currency === 'string') currency = item.currency
        // Anthropic cost_report 的 amount 单位是 fractional cents
        const usd = amount / 100
        monthCost += usd
        if (start >= todayStart) todayCost += usd
      }
    }
    symbol = currencySymbol(currency)
    metrics.push({ key: 'month_cost', used: monthCost, format: 'currency', unit: symbol })
    metrics.push({ key: 'today_cost', used: todayCost, format: 'currency', unit: symbol })
  }

  if (usageRes.status === 'fulfilled') {
    let monthTokens = 0
    let todayTokens = 0
    for (const bucket of (usageRes.value?.data ?? []) as Array<Record<string, any>>) {
      const start = bucketStartMs(bucket) ?? 0
      for (const item of (bucket?.results ?? []) as Array<Record<string, any>>) {
        const input = num(item?.uncached_input_tokens) ?? num(item?.input_tokens) ?? 0
        const cacheRead = num(item?.cache_read_input_tokens) ?? 0
        const cacheWrite = num(item?.cache_creation_input_tokens) ?? 0
        const output = num(item?.output_tokens) ?? 0
        const tokens = input + cacheRead + cacheWrite + output
        monthTokens += tokens
        if (start >= todayStart) todayTokens += tokens
      }
    }
    metrics.push({ key: 'month_tokens', used: monthTokens, format: 'tokens' })
    metrics.push({ key: 'today_tokens', used: todayTokens, format: 'tokens' })
  }

  if (!metrics.length) throw new ProviderError('err_unavailable')
  return { metrics, source: 'api' }
}
