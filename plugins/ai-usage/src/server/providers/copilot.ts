import type { UsageDetail, UsageMetric } from '../../shared/types'
import { ProviderError, errorFromUnknown } from '../errors'
import { clampPercent, fetchJson, num } from '../http'
import { readCopilotToken } from '../local-cli'
import type { UsageSettings } from '../settings'
import type { ProviderData } from './types'

function resetAt(data: Record<string, any>): number | undefined {
  const raw = data?.quota_reset_date_utc ?? data?.quota_reset_date
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  const text = raw.trim()
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : Date.parse(text)
  return Number.isFinite(parsed) ? parsed : undefined
}

function snapshotMetric(key: string, snapshot: any, resetsAt?: number): UsageMetric | null {
  if (!snapshot || typeof snapshot !== 'object') return null
  if (snapshot.unlimited === true) {
    return { key, unlimited: true, format: 'number', ...(resetsAt !== undefined ? { resetsAt } : {}) }
  }
  const entitlement = num(snapshot.entitlement)
  const remaining = num(snapshot.remaining)
  const percentRemaining = num(snapshot.percent_remaining)
  const used = entitlement !== undefined && remaining !== undefined ? Math.max(0, entitlement - remaining) : undefined
  let percent: number | undefined
  if (percentRemaining !== undefined) percent = clampPercent(100 - percentRemaining)
  else if (entitlement !== undefined && entitlement > 0 && remaining !== undefined) {
    percent = clampPercent(((entitlement - remaining) / entitlement) * 100)
  }
  if (entitlement === undefined && remaining === undefined && percent === undefined) return null
  return {
    key,
    used,
    total: entitlement,
    remaining,
    percent,
    format: 'number',
    ...(resetsAt !== undefined ? { resetsAt } : {})
  }
}

export function parseCopilotUsage(data: Record<string, any>): { metrics: UsageMetric[]; details?: UsageDetail[] } {
  const resetsAt = resetAt(data)
  const snapshots = (data?.quota_snapshots ?? {}) as Record<string, any>
  const metrics: UsageMetric[] = []
  const mapping: Array<[string, string]> = [
    ['premium_interactions', 'copilot_premium'],
    ['chat', 'copilot_chat'],
    ['completions', 'copilot_completions']
  ]
  for (const [sourceKey, metricKey] of mapping) {
    const metric = snapshotMetric(metricKey, snapshots[sourceKey], resetsAt)
    if (metric) metrics.push(metric)
  }
  const details: UsageDetail[] = []
  if (typeof data?.copilot_plan === 'string' && data.copilot_plan.trim()) {
    details.push({ key: 'detail_plan', value: data.copilot_plan.trim() })
  }
  return { metrics, details: details.length ? details : undefined }
}

export async function fetchCopilot(settings: UsageSettings): Promise<ProviderData> {
  const tokenInfo = await readCopilotToken(settings)
  const url = 'https://api.github.com/copilot_internal/user'
  const baseHeaders: Record<string, string> = {
    Accept: 'application/json',
    'Editor-Version': 'vscode/1.95.0',
    'Editor-Plugin-Version': 'copilot-chat/0.22.0',
    'User-Agent': 'GitHubCopilotChat/0.22.0'
  }
  let lastErr: unknown
  for (const auth of [`token ${tokenInfo.token}`, `Bearer ${tokenInfo.token}`]) {
    try {
      const data = await fetchJson<Record<string, any>>(url, {
        headers: { ...baseHeaders, Authorization: auth },
        secrets: [tokenInfo.token],
        timeoutMs: 12000
      })
      const parsed = parseCopilotUsage(data)
      if (!parsed.metrics.length) throw new ProviderError('err_unavailable')
      return { ...parsed, source: 'api' }
    } catch (err) {
      lastErr = err
      const status = (err as { status?: number }).status
      if (status !== 401 && status !== 403) break
    }
  }
  const info = errorFromUnknown(lastErr)
  throw new ProviderError(info.key, info.detail)
}
