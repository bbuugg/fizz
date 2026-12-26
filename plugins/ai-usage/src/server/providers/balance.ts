import type { UsageDetail, UsageMetric } from '../../shared/types'
import { ProviderError } from '../errors'
import { apiUrl, currencySymbol, fetchJson, num } from '../http'
import type { ProviderData } from './types'

function pushIfNumber(metrics: UsageMetric[], metric: UsageMetric): void {
  const hasValue =
    metric.remaining !== undefined ||
    metric.used !== undefined ||
    metric.total !== undefined ||
    metric.percent !== undefined
  if (hasValue) metrics.push(metric)
}

export function parseDeepSeek(data: Record<string, any>): ProviderData {
  const infos: Array<Record<string, any>> = Array.isArray(data?.balance_infos) ? data.balance_infos : []
  if (!infos.length) throw new ProviderError('err_unavailable', 'balance_infos empty')
  const info = infos.find((item) => item?.currency === 'CNY') ?? infos[0]
  const symbol = currencySymbol(info?.currency)
  const metrics: UsageMetric[] = []
  pushIfNumber(metrics, { key: 'balance', remaining: num(info?.total_balance), format: 'currency', unit: symbol })
  pushIfNumber(metrics, { key: 'granted', remaining: num(info?.granted_balance), format: 'currency', unit: symbol })
  pushIfNumber(metrics, { key: 'topped_up', remaining: num(info?.topped_up_balance), format: 'currency', unit: symbol })
  if (!metrics.length) throw new ProviderError('err_unavailable')
  return { metrics, source: 'api' }
}

export async function fetchDeepSeek(key: string): Promise<ProviderData> {
  const data = await fetchJson<Record<string, any>>('https://api.deepseek.com/user/balance', {
    headers: { Authorization: `Bearer ${key}` },
    secrets: [key]
  })
  return parseDeepSeek(data)
}

export function parseMoonshot(data: Record<string, any>): ProviderData {
  const d = (data?.data ?? data) as Record<string, any>
  const metrics: UsageMetric[] = []
  pushIfNumber(metrics, { key: 'balance', remaining: num(d?.available_balance), format: 'currency', unit: '¥' })
  pushIfNumber(metrics, { key: 'voucher', remaining: num(d?.voucher_balance), format: 'currency', unit: '¥' })
  pushIfNumber(metrics, { key: 'cash', remaining: num(d?.cash_balance), format: 'currency', unit: '¥' })
  if (!metrics.length) throw new ProviderError('err_unavailable')
  return { metrics, source: 'api' }
}

export async function fetchMoonshot(key: string, baseUrl: string): Promise<ProviderData> {
  const data = await fetchJson<Record<string, any>>(apiUrl(baseUrl, '/v1/users/me/balance'), {
    headers: { Authorization: `Bearer ${key}` },
    secrets: [key]
  })
  return parseMoonshot(data)
}

export function parseSiliconFlow(data: Record<string, any>): ProviderData {
  const d = (data?.data ?? data) as Record<string, any>
  const metrics: UsageMetric[] = []
  pushIfNumber(metrics, { key: 'balance', remaining: num(d?.balance), format: 'currency', unit: '¥' })
  pushIfNumber(metrics, { key: 'topped_up', remaining: num(d?.chargeBalance), format: 'currency', unit: '¥' })
  pushIfNumber(metrics, { key: 'total', remaining: num(d?.totalBalance), format: 'currency', unit: '¥' })
  if (!metrics.length) throw new ProviderError('err_unavailable')
  return { metrics, source: 'api' }
}

export async function fetchSiliconFlow(key: string, baseUrl: string): Promise<ProviderData> {
  const data = await fetchJson<Record<string, any>>(apiUrl(baseUrl, '/v1/user/info'), {
    headers: { Authorization: `Bearer ${key}` },
    secrets: [key]
  })
  return parseSiliconFlow(data)
}

export function parseOpenRouter(
  keyData: Record<string, any> | null,
  creditsData?: Record<string, any> | null
): ProviderData {
  const key = (keyData?.data ?? keyData ?? {}) as Record<string, any>
  const credits = (creditsData?.data ?? creditsData ?? {}) as Record<string, any>
  let limit = num(key?.limit)
  let remaining = num(key?.limit_remaining)
  let usage = num(key?.usage)

  if (limit === undefined && remaining === undefined && creditsData) {
    const totalCredits = num(credits?.total_credits)
    const totalUsage = num(credits?.total_usage)
    if (totalCredits !== undefined) {
      limit = totalCredits
      usage = totalUsage ?? usage
      remaining = totalCredits - (totalUsage ?? 0)
    }
  }
  if (remaining === undefined && limit !== undefined && usage !== undefined) {
    remaining = Math.max(0, limit - usage)
  }

  const metrics: UsageMetric[] = []
  if (remaining !== undefined || limit !== undefined || usage !== undefined) {
    metrics.push({
      key: 'balance',
      remaining,
      total: limit,
      used: usage,
      format: 'currency',
      unit: '$'
    })
  }
  const details: UsageDetail[] = []
  if (typeof key?.label === 'string' && key.label.trim()) {
    details.push({ key: 'detail_key_label', value: key.label.trim() })
  }
  if (key?.is_free_tier === true) {
    details.push({ key: 'detail_free_tier', value: '' })
  }
  if (!metrics.length) throw new ProviderError('err_unavailable')
  return { metrics, details: details.length ? details : undefined, source: 'api' }
}

export async function fetchOpenRouter(key: string): Promise<ProviderData> {
  const headers = { Authorization: `Bearer ${key}` }
  let keyData: Record<string, any> | null = null
  try {
    const res = await fetchJson<Record<string, any>>('https://openrouter.ai/api/v1/key', {
      headers,
      secrets: [key]
    })
    keyData = (res?.data ?? res) as Record<string, any>
  } catch (err) {
    if (err instanceof ProviderError) throw err
    keyData = null
  }

  const limit = num(keyData?.limit)
  const remaining = num(keyData?.limit_remaining)
  if (limit === undefined && remaining === undefined) {
    const credits = await fetchJson<Record<string, any>>('https://openrouter.ai/api/v1/credits', {
      headers,
      secrets: [key]
    })
    return parseOpenRouter(keyData, credits)
  }
  return parseOpenRouter(keyData)
}
