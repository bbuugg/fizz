import type { UsageMetric } from '../../shared/types'
import { ProviderError } from '../errors'
import { apiUrl, assertHttpUrl, fetchJson, num } from '../http'
import type { RelayMode } from '../settings'
import type { ProviderData } from './types'

function ymd(ms: number): string {
  const d = new Date(ms)
  const m = String(d.getUTCMonth() + 1).padStart(2, '0')
  const day = String(d.getUTCDate()).padStart(2, '0')
  return `${d.getUTCFullYear()}-${m}-${day}`
}

export function parseOpenAiBilling(
  sub: Record<string, any>,
  usageRes: Record<string, any>
): ProviderData {
  const total = num(sub?.hard_limit_usd) ?? num(sub?.system_hard_limit_usd)
  const rawUsage = num(usageRes?.total_usage)
  const used = rawUsage !== undefined ? rawUsage / 100 : undefined
  const metrics: UsageMetric[] = []
  if (total !== undefined || used !== undefined) {
    metrics.push({
      key: 'balance',
      remaining: total !== undefined && used !== undefined ? Math.max(0, total - used) : undefined,
      total,
      used,
      format: 'currency',
      unit: '$'
    })
  }
  if (!metrics.length) throw new ProviderError('err_unavailable')
  return { metrics, source: 'api' }
}

export function parseOneApiToken(res: Record<string, any>): ProviderData {
  if (res?.code === false) {
    throw new ProviderError('err_upstream', String(res?.message ?? 'token usage failed'))
  }
  const d = (res?.data ?? res) as Record<string, any>
  const granted = num(d?.total_granted)
  const used = num(d?.total_used)
  const available = num(d?.total_available ?? d?.total_remaining)
  const unlimited = d?.unlimited_quota === true
  const metrics: UsageMetric[] = []
  if (unlimited) {
    metrics.push({ key: 'quota_unlimited', unlimited: true, format: 'number' })
    if (used !== undefined) metrics.push({ key: 'quota_used', used, format: 'number' })
  } else {
    const total = granted ?? (available !== undefined && used !== undefined ? available + used : undefined)
    if (available !== undefined || total !== undefined || used !== undefined) {
      metrics.push({
        key: 'quota_remaining',
        remaining: available,
        total,
        used,
        format: 'number'
      })
    }
  }
  if (!metrics.length) throw new ProviderError('err_unavailable')
  return { metrics, source: 'api' }
}

export function parseNewApiUser(res: Record<string, any>): ProviderData {
  if (res?.success === false) {
    throw new ProviderError('err_upstream', String(res?.message ?? 'user self failed'))
  }
  const d = (res?.data ?? res) as Record<string, any>
  const remaining = num(d?.quota)
  const used = num(d?.used_quota)
  if (remaining === undefined && used === undefined) throw new ProviderError('err_unavailable')
  const total = remaining !== undefined && used !== undefined ? remaining + used : undefined
  return {
    metrics: [{ key: 'quota_remaining', remaining, total, used, format: 'number' }],
    source: 'api'
  }
}

async function tryFetch<T>(url: string, token: string): Promise<T> {
  return fetchJson<T>(url, {
    headers: { Authorization: `Bearer ${token}` },
    secrets: [token],
    timeoutMs: 6_000
  })
}

async function fetchOpenAiBilling(base: string, token: string, now: number): Promise<ProviderData> {
  const subPaths = ['/v1/dashboard/billing/subscription', '/dashboard/billing/subscription']
  let sub: Record<string, any> | null = null
  let lastErr: unknown
  for (const path of subPaths) {
    try {
      sub = await tryFetch<Record<string, any>>(apiUrl(base, path), token)
      break
    } catch (err) {
      lastErr = err
    }
  }
  if (!sub) throw lastErr instanceof Error ? lastErr : new ProviderError('err_unavailable')

  const nowDate = new Date(now)
  const monthStart = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth(), 1)
  const tomorrow = now + 24 * 60 * 60 * 1000
  const usageQuery = `start_date=${ymd(monthStart)}&end_date=${ymd(tomorrow)}`
  const usagePaths = [
    `/v1/dashboard/billing/usage?${usageQuery}`,
    `/dashboard/billing/usage?${usageQuery}`
  ]
  let usageRes: Record<string, any> | null = null
  for (const path of usagePaths) {
    try {
      usageRes = await tryFetch<Record<string, any>>(apiUrl(base, path), token)
      break
    } catch (err) {
      lastErr = err
    }
  }
  if (!usageRes) throw lastErr instanceof Error ? lastErr : new ProviderError('err_unavailable')
  return parseOpenAiBilling(sub, usageRes)
}

async function fetchOneApiToken(base: string, token: string): Promise<ProviderData> {
  const res = await tryFetch<Record<string, any>>(apiUrl(base, '/api/usage/token/'), token)
  return parseOneApiToken(res)
}

async function fetchNewApiUser(base: string, token: string, userId: string): Promise<ProviderData> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` }
  if (userId) headers['New-Api-User'] = userId
  const res = await fetchJson<Record<string, any>>(apiUrl(base, '/api/user/self'), {
    headers,
    secrets: [token]
  })
  return parseNewApiUser(res)
}

export async function fetchRelay(
  baseUrl: string,
  token: string,
  userId: string,
  mode: RelayMode,
  now: number
): Promise<ProviderData> {
  const base = assertHttpUrl(baseUrl, 'relayBaseUrl')
  if (mode === 'openai-billing') return fetchOpenAiBilling(base, token, now)
  if (mode === 'one-api') return fetchOneApiToken(base, token)
  if (mode === 'new-api') {
    if (userId) {
      try {
        return await fetchNewApiUser(base, token, userId)
      } catch (err) {
        if (err instanceof ProviderError && err.key !== 'err_unavailable') throw err
      }
    }
    return fetchOneApiToken(base, token)
  }

  // auto：依次尝试 OpenAI 账单接口 → One-API Token 用量 → New-API 用户信息
  const errors: unknown[] = []
  try {
    return await fetchOpenAiBilling(base, token, now)
  } catch (err) {
    errors.push(err)
  }
  try {
    return await fetchOneApiToken(base, token)
  } catch (err) {
    errors.push(err)
  }
  if (userId) {
    try {
      return await fetchNewApiUser(base, token, userId)
    } catch (err) {
      errors.push(err)
    }
  }
  const first = errors[0]
  if (first instanceof ProviderError && first.key === 'err_invalid_url') throw first
  throw new ProviderError('err_relay_unsupported')
}
