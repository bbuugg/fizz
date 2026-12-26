import type { UsageDetail, UsageMetric } from '../../shared/types'
import { ProviderError, errorFromUnknown, redactSecrets } from '../errors'
import { fetchJson, num, toIsoMs } from '../http'
import { readGeminiCredentials } from '../local-cli'
import type { UsageSettings } from '../settings'
import type { ProviderData } from './types'

const BASE = 'https://cloudcode-pa.googleapis.com/v1internal'

function projectIdFrom(data: Record<string, any>): string | undefined {
  const project = data?.cloudaicompanionProject
  if (typeof project === 'string' && project.trim()) return project.trim()
  if (project && typeof project === 'object' && typeof project.id === 'string' && project.id.trim()) {
    return project.id.trim()
  }
  const fallback = data?.project
  if (typeof fallback === 'string' && fallback.trim()) return fallback.trim()
  return undefined
}

export function parseGeminiQuota(data: Record<string, any>): { metrics: UsageMetric[]; details?: UsageDetail[] } {
  const buckets: Array<Record<string, any>> = Array.isArray(data?.buckets) ? data.buckets : []
  const metrics: UsageMetric[] = []
  for (const bucket of buckets) {
    const fraction = num(bucket?.remainingFraction ?? bucket?.remaining_fraction)
    const resetsAt = toIsoMs(bucket?.resetTime ?? bucket?.reset_time)
    if (fraction === undefined && resetsAt === undefined) continue
    const modelId = typeof bucket?.modelId === 'string' ? bucket.modelId : typeof bucket?.model_id === 'string' ? bucket.model_id : undefined
    const metric: UsageMetric = { key: 'gemini_quota', format: 'percent' }
    if (modelId) metric.name = modelId
    if (fraction !== undefined) metric.percent = Math.max(0, Math.min(100, (1 - fraction) * 100))
    if (resetsAt !== undefined) metric.resetsAt = resetsAt
    metrics.push(metric)
  }
  metrics.sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1))
  return { metrics: metrics.slice(0, 8) }
}

export async function fetchGemini(settings: UsageSettings, now: number): Promise<ProviderData> {
  const creds = await readGeminiCredentials(settings)
  if (creds.expiresAt !== undefined && creds.expiresAt <= now + 60_000) {
    throw new ProviderError('err_expired_credentials', creds.path)
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${creds.accessToken}`,
    'Content-Type': 'application/json',
    'User-Agent': 'gemini-cli/0.1.0'
  }
  const secrets = [creds.accessToken]

  let project = settings.geminiProjectId
  const details: UsageDetail[] = []
  try {
    if (!project) {
      const assist = await fetchJson<Record<string, any>>(`${BASE}:loadCodeAssist`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          metadata: { ideType: 'IDE_UNSPECIFIED', platform: process.platform, pluginType: 'GEMINI' }
        }),
        secrets,
        timeoutMs: 12000
      })
      project = projectIdFrom(assist) ?? ''
      const tier = assist?.currentTier
      const tierName = typeof tier?.name === 'string' ? tier.name : typeof assist?.currentTierName === 'string' ? assist.currentTierName : ''
      if (tierName) details.push({ key: 'detail_plan', value: tierName })
    }
  } catch (err) {
    const status = (err as { status?: number }).status
    if (status === 401 || status === 403) throw new ProviderError('err_expired_credentials', creds.path)
    if (!project) {
      const info = errorFromUnknown(err)
      throw new ProviderError('err_gemini_quota', info.detail)
    }
  }

  try {
    const quota = await fetchJson<Record<string, any>>(`${BASE}:retrieveUserQuota`, {
      method: 'POST',
      headers,
      body: JSON.stringify(project ? { project } : {}),
      secrets,
      timeoutMs: 12000
    })
    const parsed = parseGeminiQuota(quota)
    if (!parsed.metrics.length) throw new ProviderError('err_unavailable')
    return { ...parsed, details: details.length ? details : parsed.details, source: 'api' }
  } catch (err) {
    const status = (err as { status?: number }).status
    if (status === 401 || status === 403) throw new ProviderError('err_expired_credentials', creds.path)
    if (err instanceof ProviderError && err.key === 'err_unavailable') {
      throw new ProviderError('err_gemini_quota', 'empty quota buckets')
    }
    const info = errorFromUnknown(err)
    throw new ProviderError('err_gemini_quota', redactSecrets(info.detail ?? info.key, secrets))
  }
}
