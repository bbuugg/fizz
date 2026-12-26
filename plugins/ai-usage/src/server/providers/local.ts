import type { UsageMetric } from '../../shared/types'
import { ProviderError } from '../errors'
import { PriceBook } from '../pricing'
import type { UsageSettings } from '../settings'
import type { ProviderAdapter, PluginCtx } from './types'

function nonNeg(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

export function startOfLocalDay(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

export function startOfLocalWeek(now: number): number {
  const d = new Date(now)
  d.setHours(0, 0, 0, 0)
  d.setDate(d.getDate() - 6)
  return d.getTime()
}

export function localProvider(ctx: PluginCtx, settings: UsageSettings): ProviderAdapter {
  const priceBook = new PriceBook(settings.priceRules)
  return {
    id: 'local',
    name: 'Fizz 本地用量',
    kind: 'local',
    ttlMs: 30_000,
    async fetch(now) {
      const sessions = ctx.sessions
      if (!sessions) throw new ProviderError('err_unavailable', 'sessions service unavailable')
      const dayStart = startOfLocalDay(now)
      const weekStart = startOfLocalWeek(now)
      const facts = await sessions.listMessageFacts({ since: weekStart, until: now + 1 })

      let todayTokens = 0
      let weekTokens = 0
      let todayInput = 0
      let weekInput = 0
      let todayCached = 0
      let weekCached = 0
      let todayCost = 0
      let weekCost = 0
      let todayCostPriced = false
      let weekCostPriced = false

      for (const fact of facts) {
        if (fact.role !== 'assistant') continue
        const input = nonNeg(fact.inputTokens)
        const output = nonNeg(fact.outputTokens)
        const total =
          typeof fact.totalTokens === 'number' && fact.totalTokens > 0 ? fact.totalTokens : input + output
        const cached = Math.min(nonNeg(fact.cachedInputTokens), input)
        const cost = priceBook.costOf(fact)
        const isToday = fact.createdAt >= dayStart

        weekTokens += total
        weekInput += input
        weekCached += cached
        if (cost !== null) {
          weekCost += cost
          weekCostPriced = true
        }
        if (isToday) {
          todayTokens += total
          todayInput += input
          todayCached += cached
          if (cost !== null) {
            todayCost += cost
            todayCostPriced = true
          }
        }
      }

      const metrics: UsageMetric[] = [
        { key: 'today_tokens', used: todayTokens, format: 'tokens' },
        { key: 'week_tokens', used: weekTokens, format: 'tokens' }
      ]
      const hitInput = todayInput > 0 ? todayInput : weekInput
      const hitCached = todayInput > 0 ? todayCached : weekCached
      if (hitInput > 0) {
        metrics.push({ key: 'cache_hit', percent: (hitCached / hitInput) * 100, format: 'percent' })
      }
      if (todayCostPriced) {
        metrics.push({ key: 'today_cost', used: todayCost, format: 'currency', unit: settings.currency })
      }
      if (weekCostPriced) {
        metrics.push({ key: 'week_cost', used: weekCost, format: 'currency', unit: settings.currency })
      }
      return { metrics, source: 'sessions' }
    }
  }
}
