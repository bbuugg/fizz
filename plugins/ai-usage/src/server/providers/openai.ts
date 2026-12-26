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

export async function fetchOpenAIAdmin(
  adminKey: string,
  orgId: string,
  now: number
): Promise<ProviderData> {
  const startSec = Math.floor(utcMonthStart(now) / 1000)
  const endSec = Math.floor(now / 1000) + 1
  const todayStartSec = Math.floor(utcTodayStart(now) / 1000)
  const headers: Record<string, string> = {
    Authorization: `Bearer ${adminKey}`,
    'OpenAI-Organization': orgId
  }
  if (!orgId) delete headers['OpenAI-Organization']

  const base = 'https://api.openai.com/v1/organization'
  const costsUrl = `${base}/costs?start_time=${startSec}&end_time=${endSec}&bucket_width=1d&limit=31`
  const usageUrl = `${base}/usage/completions?start_time=${startSec}&end_time=${endSec}&bucket_width=1d&limit=31`

  const [costsRes, usageRes] = await Promise.allSettled([
    fetchJson<Record<string, any>>(costsUrl, { headers, secrets: [adminKey] }),
    fetchJson<Record<string, any>>(usageUrl, { headers, secrets: [adminKey] })
  ])

  if (costsRes.status === 'rejected' && usageRes.status === 'rejected') {
    throw costsRes.reason
  }

  const metrics: UsageMetric[] = []
  let symbol = '$'

  if (costsRes.status === 'fulfilled') {
    let monthCost = 0
    let todayCost = 0
    let currency: unknown = 'usd'
    for (const bucket of (costsRes.value?.data ?? []) as Array<Record<string, any>>) {
      const bucketStart = num(bucket?.start_time) ?? 0
      for (const item of (bucket?.results ?? []) as Array<Record<string, any>>) {
        const amount = item?.amount as Record<string, any> | undefined
        const value = num(amount?.value)
        if (value === undefined) continue
        if (typeof amount?.currency === 'string') currency = amount.currency
        monthCost += value
        if (bucketStart >= todayStartSec) todayCost += value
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
      const bucketStart = num(bucket?.start_time) ?? 0
      for (const item of (bucket?.results ?? []) as Array<Record<string, any>>) {
        const input = num(item?.input_tokens) ?? 0
        const output = num(item?.output_tokens) ?? 0
        const tokens = input + output
        monthTokens += tokens
        if (bucketStart >= todayStartSec) todayTokens += tokens
      }
    }
    metrics.push({ key: 'month_tokens', used: monthTokens, format: 'tokens' })
    metrics.push({ key: 'today_tokens', used: todayTokens, format: 'tokens' })
  }

  if (!metrics.length) throw new ProviderError('err_unavailable')
  return { metrics, source: 'api' }
}
