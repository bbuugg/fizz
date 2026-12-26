/**
 * 模型计价规则（与 agent-trace 插件同一格式，复制一份避免跨插件依赖）。
 * 规则值格式：`输入单价,输出单价[,缓存命中单价]`（每百万 Token）。
 * 规则键支持 `*` 通配；精确匹配优先。
 */

export interface PricedFact {
  role: 'user' | 'assistant'
  modelId?: string
  inputTokens?: number
  outputTokens?: number
  cachedInputTokens?: number
}

export interface ModelPrice {
  inputPerM: number
  outputPerM: number
  cachedPerM: number
}

function parsePriceText(raw: unknown): ModelPrice | null {
  if (typeof raw !== 'string') return null
  const parts = raw
    .split(/[,，\s/]+/)
    .map((item) => item.trim())
    .filter(Boolean)
  if (parts.length < 2 || parts.length > 3) return null
  const nums = parts.map(Number)
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null
  const [inputPerM, outputPerM, cachedRaw] = nums as [number, number, number?]
  return { inputPerM, outputPerM, cachedPerM: cachedRaw ?? inputPerM }
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

interface CompiledRule {
  pattern: string
  exact: boolean
  specificity: number
  price: ModelPrice
  regex?: RegExp
}

export class PriceBook {
  private readonly rules: CompiledRule[] = []

  constructor(rawRules: unknown) {
    if (!rawRules || typeof rawRules !== 'object' || Array.isArray(rawRules)) return
    for (const [key, value] of Object.entries(rawRules as Record<string, unknown>)) {
      const pattern = key.trim()
      if (!pattern || pattern.length > 200) continue
      const price = parsePriceText(value)
      if (!price) continue
      const exact = !pattern.includes('*')
      const specificity = pattern.replace(/\*/g, '').length
      this.rules.push({
        pattern,
        exact,
        specificity,
        price,
        ...(exact ? {} : { regex: new RegExp(`^${pattern.split('*').map(escapeRegExp).join('.*')}$`, 'i') })
      })
    }
    this.rules.sort((a, b) => {
      if (a.exact !== b.exact) return a.exact ? -1 : 1
      return b.specificity - a.specificity
    })
  }

  get size(): number {
    return this.rules.length
  }

  priceFor(modelId?: string): ModelPrice | undefined {
    if (!modelId) return undefined
    for (const rule of this.rules) {
      if (rule.exact) {
        if (rule.pattern === modelId) return rule.price
        continue
      }
      if (rule.regex?.test(modelId)) return rule.price
    }
    return undefined
  }

  costOf(fact: PricedFact): number | null {
    if (fact.role !== 'assistant') return null
    if (typeof fact.inputTokens !== 'number' || typeof fact.outputTokens !== 'number') return null
    const price = this.priceFor(fact.modelId)
    if (!price) return null
    const cached = Math.min(Math.max(0, fact.cachedInputTokens ?? 0), Math.max(0, fact.inputTokens))
    const freshInput = Math.max(0, fact.inputTokens - cached)
    return (freshInput * price.inputPerM + cached * price.cachedPerM + fact.outputTokens * price.outputPerM) / 1_000_000
  }
}
