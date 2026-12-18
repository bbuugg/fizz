/** 防回归：引用预览按文字宽度限长，但显示用的短文本不能截坏 emoji / 组合字，也不能修改原文。 */
import { describe, expect, it } from 'vitest'
import { fitQuotePreview } from './quote-preview'

const measure = (text: string): number => Array.from(text).length

describe('可折行引用的预览预算', () => {
  it('短引用保持完整，正好达到预算也不加省略号', () => {
    expect(fitQuotePreview('hello', 5, measure)).toBe('hello')
    expect(fitQuotePreview('', 5, measure)).toBe('')
  })

  it('长的无空格内容保留前缀并计入省略号宽度', () => {
    const text = 'bf6e2d7265b8d52041b96ceb8feff2cc483cd94f'
    expect(fitQuotePreview(text, 12, measure)).toBe('bf6e2d7265b…')
    expect(text).toBe('bf6e2d7265b8d52041b96ceb8feff2cc483cd94f')
  })

  it('使用真实测量宽度而不是固定字符数', () => {
    const proportional = (text: string): number => Array.from(text).reduce((n, char) => n + (char === 'W' ? 3 : 1), 0)
    expect(fitQuotePreview('WWWiii', 8, proportional)).toBe('WW…')
    expect(fitQuotePreview('iiiiii', 8, proportional)).toBe('iiiiii')
  })

  it('不截断字素，组合字和 emoji 仍是完整字符', () => {
    expect(fitQuotePreview('e\u0301abc', 3, measure)).toBe('e\u0301…')
    expect(fitQuotePreview('👨‍👩‍👧‍👦abc', 9, measure)).toBe('👨‍👩‍👧‍👦a…')
  })

  it('空间不足时不会返回超预算的省略号', () => {
    expect(fitQuotePreview('abc', 0, measure)).toBe('')
    expect(fitQuotePreview('abc', 1, measure)).toBe('…')
  })

  it('超长原文只对前缀做测量，不把整段丢给 Segmenter', () => {
    const huge = 'x'.repeat(200000)
    let longest = 0
    const measured = (text: string): number => {
      longest = Math.max(longest, text.length)
      return Array.from(text).length
    }
    const preview = fitQuotePreview(huge, 12, measured)
    expect(preview).toBe('xxxxxxxxxxx…')
    expect(longest).toBeLessThan(5000)
  })
})
