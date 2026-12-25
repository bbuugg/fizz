/**
 * 模型计价规则（纯函数，插件内业务逻辑 —— 宿主刻意没有模型价格表，价格只由用户在插件设置里填）。
 *
 * 规则值格式：`输入单价,输出单价[,缓存命中单价]`（每百万 Token，非负有限数字）。
 * 规则键：模型 ID，支持 `*` 通配（如 `deepseek-*`）；精确匹配优先，通配越长越具体越优先。
 * 缓存单价省略时，缓存命中部分按普通输入单价计。
 */
import type { SessionMessageFact } from '@fizz/plugin'

export interface ModelPrice {
  /** 每百万未缓存输入 token 的价格 */
  inputPerM: number
  /** 每百万输出 token 的价格 */
  outputPerM: number
  /** 每百万缓存命中输入 token 的价格 */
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

  /**
   * 单条助手消息事实的费用估算；没有 usage、没有模型、或模型未配单价时返回 null（不计价，绝不臆造）。
   */
  costOf(fact: SessionMessageFact): number | null {
    if (fact.role !== 'assistant') return null
    if (typeof fact.inputTokens !== 'number' || typeof fact.outputTokens !== 'number') return null
    const price = this.priceFor(fact.modelId)
    if (!price) return null
    const cached = Math.min(Math.max(0, fact.cachedInputTokens ?? 0), Math.max(0, fact.inputTokens))
    const freshInput = Math.max(0, fact.inputTokens - cached)
    return (freshInput * price.inputPerM + cached * price.cachedPerM + fact.outputTokens * price.outputPerM) / 1_000_000
  }
}
