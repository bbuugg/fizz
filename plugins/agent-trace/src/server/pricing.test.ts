import { describe, expect, it } from 'vitest'
import { PriceBook } from './pricing'
import type { SessionMessageFact } from '@fizz/plugin'

const fact = (overrides: Partial<SessionMessageFact> = {}): SessionMessageFact => ({
  id: 'm1', conversationId: 'c1', workspaceId: 'w1', role: 'assistant', createdAt: 1,
  modelId: 'deepseek-chat', inputTokens: 1_000_000, outputTokens: 500_000, toolCalls: 0, toolNames: [], textChars: 0,
  ...overrides
})

describe('PriceBook', () => {
  it('按「输入,输出[,缓存]」解析每百万 Token 单价并只计算已配置模型', () => {
    const book = new PriceBook({ 'deepseek-chat': '2,8,0.5' })
    expect(book.size).toBe(1)
    // 未命中缓存 40 万 × 2 + 缓存 60 万 × 0.5 + 输出 50 万 × 8 = 0.8 + 0.3 + 4.0 = 5.1
    expect(book.costOf(fact({ inputTokens: 1_000_000, cachedInputTokens: 600_000 }))).toBeCloseTo(5.1, 6)
    // 未配单价的模型不估算，返回 null 而非 0
    expect(book.costOf(fact({ modelId: 'unknown-model' }))).toBeNull()
    // 缺 usage 的消息不估算
    expect(book.costOf(fact({ inputTokens: undefined, outputTokens: undefined }))).toBeNull()
  })

  it('支持末尾 * 通配，精确规则优先于通配规则，非法规则被忽略', () => {
    const book = new PriceBook({
      'gpt-*': '10,20',
      'gpt-4o': '5,15',
      'bad': 'abc,def',
      'neg': '-1,5'
    })
    expect(book.size).toBe(2)
    // 精确 gpt-4o：未命中缓存 10 万 * 5 = 0.5
    expect(book.costOf(fact({ modelId: 'gpt-4o', inputTokens: 100_000, outputTokens: 0 }))).toBeCloseTo(0.5, 6)
    // 通配 gpt-*：1M * 10 = 10（缓存单价缺省时按输入单价）
    expect(book.costOf(fact({ modelId: 'gpt-4.1', inputTokens: 1_000_000, cachedInputTokens: 1_000_000, outputTokens: 0 }))).toBeCloseTo(10, 6)
    expect(book.priceFor('bad')).toBeUndefined()
    expect(book.priceFor('neg')).toBeUndefined()
  })

  it('忽略用户消息与非有限价格输入', () => {
    const book = new PriceBook({ 'm': '1,2' })
    expect(book.costOf(fact({ role: 'user', modelId: 'm' }))).toBeNull()
  })
})
