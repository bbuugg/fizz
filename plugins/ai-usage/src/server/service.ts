import type { ProviderUsage, UsageSnapshot } from '../shared/types'
import { UnconfiguredError, errorFromUnknown } from './errors'
import { buildProviders } from './providers'
import type { PluginCtx, ProviderAdapter, ProviderData } from './providers/types'
import type { UsageSettings } from './settings'

interface CacheEntry {
  at: number
  data: ProviderUsage
}

const ERROR_TTL_MS = 60_000
const UNCONFIGURED_TTL_MS = 5 * 60_000

export class UsageService {
  private readonly cache = new Map<string, CacheEntry>()
  private readonly inflight = new Map<string, Promise<ProviderUsage>>()

  constructor(
    private readonly ctx: PluginCtx,
    private readonly settings: UsageSettings
  ) {}

  async snapshot(force: boolean): Promise<UsageSnapshot> {
    const now = Date.now()
    const providers = buildProviders(this.ctx, this.settings)
    const results = await Promise.all(providers.map((provider) => this.resolve(provider, force, now)))
    return {
      providers: results,
      fetchedAt: Date.now(),
      refreshIntervalMs: this.settings.refreshIntervalMs
    }
  }

  private async resolve(provider: ProviderAdapter, force: boolean, now: number): Promise<ProviderUsage> {
    const cached = this.cache.get(provider.id)
    if (!force && cached) {
      const ttl = this.ttlFor(provider, cached.data)
      if (now - cached.at < ttl) return cached.data
    }
    const pending = this.inflight.get(provider.id)
    if (pending) return pending

    const promise = this.fetchOne(provider, cached)
      .then((data) => {
        this.cache.set(provider.id, { at: Date.now(), data })
        return data
      })
      .finally(() => {
        this.inflight.delete(provider.id)
      })
    this.inflight.set(provider.id, promise)
    return promise
  }

  private ttlFor(provider: ProviderAdapter, data: ProviderUsage): number {
    const base = provider.ttlMs ?? this.settings.refreshIntervalMs
    if (data.status === 'unconfigured') return Math.min(base, UNCONFIGURED_TTL_MS)
    if (data.status === 'error' || data.stale) return Math.min(base, ERROR_TTL_MS)
    return base
  }

  private async fetchOne(provider: ProviderAdapter, cached?: CacheEntry): Promise<ProviderUsage> {
    const now = Date.now()
    try {
      const data: ProviderData = await provider.fetch(now)
      return {
        id: provider.id,
        name: provider.name,
        kind: provider.kind,
        status: 'ok',
        metrics: data.metrics,
        details: data.details,
        source: data.source,
        updatedAt: now
      }
    } catch (err) {
      const info = errorFromUnknown(err)
      if (err instanceof UnconfiguredError) {
        return {
          id: provider.id,
          name: provider.name,
          kind: provider.kind,
          status: 'unconfigured',
          metrics: [],
          error: info,
          updatedAt: now
        }
      }
      if (cached && cached.data.status === 'ok') {
        return {
          ...cached.data,
          stale: true,
          error: info,
          updatedAt: cached.data.updatedAt
        }
      }
      return {
        id: provider.id,
        name: provider.name,
        kind: provider.kind,
        status: 'error',
        metrics: [],
        error: info,
        updatedAt: now
      }
    }
  }
}
