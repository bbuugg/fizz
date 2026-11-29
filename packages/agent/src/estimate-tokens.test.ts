/**
 * token 估算的刻度（CJK 加权）：纯 ASCII 与 pi 原式一致，中日韩内容按宽字符计准。
 */
import { describe, expect, it } from 'vitest'
import { estimateMessagesTokens, estimateTokens } from './context'
import type { ModelMessage } from 'ai'

const ZH = '中'

describe('estimateTokens（CJK 加权刻度）', () => {
  it('空串是 0', () => {
    expect(estimateTokens('')).toBe(0)
  })

  it('纯 ASCII 与 pi 的 ceil(chars / 4) 完全一致', () => {
    expect(estimateTokens('abcd')).toBe(1)
    expect(estimateTokens('abcde')).toBe(2)
    expect(estimateTokens('x'.repeat(2000))).toBe(500)
  })

  it('汉字按 1 token 计，不再被除以 4', () => {
    expect(estimateTokens('中文')).toBe(2)
    expect(estimateTokens(ZH.repeat(400))).toBe(400)
  })

  it('中英混排：宽字符单独计、其余仍按 4 字符 1 token', () => {
    expect(estimateTokens('中文abcd')).toBe(3)
    expect(estimateTokens('，。')).toBe(2)
  })

  it('工具结果必须算进去（编码 agent 的上下文大头）', () => {
    const message: ModelMessage = {
      role: 'tool',
      content: [
        {
          type: 'tool-result',
          toolCallId: 'c1',
          toolName: 'read',
          output: { type: 'text', value: 'x'.repeat(4000) }
        }
      ]
    }
    expect(estimateMessagesTokens([message])).toBeGreaterThan(990)
  })
})
