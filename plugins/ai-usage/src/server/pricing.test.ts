/**
 * 防回归：模型单价规则解析与费用估算口径（缓存命中部分按缓存单价，不重复计普通输入）。
 */
import { describe, expect, it } from 'vitest'
import { PriceBook } from './pricing'

describe('PriceBook', () => {
  it('按通配规则计算输入 / 输出 / 缓存费用', () => {
    const book = new PriceBook({ 'deepseek-*': '2,8,0.5' })
    expect(
      book.costOf({ role: 'assistant', modelId: 'deepseek-chat', inputTokens: 1_000_000, outputTokens: 0 })
    ).toBe(2)
    expect(
      book.costOf({
        role: 'assistant',
        modelId: 'deepseek-chat',
        inputTokens: 1_000_000,
        outputTokens: 0,
        cachedInputTokens: 1_000_000
      })
    ).toBe(0.5)
    expect(
      book.costOf({ role: 'assistant', modelId: 'deepseek-chat', inputTokens: 1_000_000, outputTokens: 1_000_000 })
    ).toBe(10)
  })

  it('精确匹配优先于通配，未配置单价返回 null', () => {
    const book = new PriceBook({ 'gpt-*': '1,2', 'gpt-4o': '3,4' })
    expect(book.priceFor('gpt-4o')?.inputPerM).toBe(3)
    expect(book.priceFor('gpt-4o-mini')?.inputPerM).toBe(1)
    expect(book.costOf({ role: 'assistant', modelId: 'unknown', inputTokens: 100, outputTokens: 100 })).toBeNull()
    expect(book.costOf({ role: 'user', modelId: 'gpt-4o', inputTokens: 100, outputTokens: 100 })).toBeNull()
  })

  it('忽略非法规则值', () => {
    const book = new PriceBook({ bad: 'abc', negative: '-1,2', onlyOne: '3', good: '1,1' })
    expect(book.size).toBe(1)
    expect(book.priceFor('bad')).toBeUndefined()
    expect(book.priceFor('good')?.outputPerM).toBe(1)
  })
})
