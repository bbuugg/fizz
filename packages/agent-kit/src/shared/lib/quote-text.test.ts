/**
 * 引用定位口径（`createQuoteTextSelector` / `findQuoteText`）。
 *
 * 防的回归：
 * - 归一化（块之间补 `\n`、连续空白折一格）之后偏移对不上，点了引用只滚到消息、不高亮；
 * - 同一段文字在一条消息里出现多次时高亮错了那一处（上下文消歧失效）；
 * - 原文变了（消息被编辑）却硬给一个错位置 —— 找不到就该返回 null。
 */
import { describe, expect, it } from 'vitest'
import {
  createQuoteTextSelector,
  findQuoteText,
  normalizeQuoteWhitespace
} from './quote-text'

describe('createQuoteTextSelector', () => {
  it('空白折叠后偏移仍然指向同一段文字', () => {
    const text = 'hello\n\n  world  again'
    const selector = createQuoteTextSelector(text, 9, 14)
    expect(selector?.text).toBe('world')
    const normalized = normalizeQuoteWhitespace(text)
    expect(normalized.slice(selector!.start, selector!.end)).toBe('world')
  })

  it('空白选区（只有换行 / 空格）不算引用', () => {
    expect(createQuoteTextSelector('a\n\nb', 1, 3)).toBeNull()
  })
})

describe('findQuoteText', () => {
  const text = '第一段\n\n验证通过：63 个断言；PHPStan 无错误。\n\n结尾'

  it('按偏移 + 上下文精确命中', () => {
    const selector = createQuoteTextSelector(text, 8, 24)
    expect(selector).not.toBeNull()
    expect(findQuoteText(text, selector!)).toEqual({
      start: selector!.start,
      end: selector!.end
    })
  })

  it('偏移漂了也能靠上下文找回', () => {
    const selector = createQuoteTextSelector(text, 8, 24)!
    const drifted = { ...selector, start: selector.start + 5, end: selector.end + 5 }
    expect(findQuoteText(text, drifted)).toEqual({
      start: selector.start,
      end: selector.end
    })
  })

  it('原文只出现一次时，偏移和上下文全错也能找回', () => {
    const selector = { text: 'PHPStan', start: 0, end: 7, prefix: '', suffix: '' }
    const found = findQuoteText(text, selector)
    // 返回的是**归一化文本**里的下标（`resolveQuoteRange` 再换算回 DOM）
    expect(normalizeQuoteWhitespace(text).slice(found!.start, found!.end)).toBe('PHPStan')
  })

  it('原文已经不存在时返回 null（调用方只滚动到消息）', () => {
    expect(
      findQuoteText(text, { text: '这段没了', start: 0, end: 4, prefix: '', suffix: '' })
    ).toBeNull()
  })
})
