/**
 * token 估算的刻度（CJK 加权）；防止富工具结果中的图片 base64 被当成文本计费。
 */
import { describe, expect, it } from 'vitest'
import { estimateBaseTokens, estimateMessagesTokens, estimateTokens } from './context'
import type { Message } from '@earendil-works/pi-ai'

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
    const message: Message = {role:'toolResult',timestamp:0,toolCallId:'c1',toolName:'read',isError:false,content:[{type:'text',text:'x'.repeat(4000)}]}
    expect(estimateMessagesTokens([message])).toBeGreaterThan(990)
  })

  it('富工具结果按文本与图片分别估算，不计算 base64 字符数', () => {
    const message: Message = {role:'toolResult',timestamp:0,toolCallId:'shot',toolName:'browser_take_screenshot',isError:false,content:[{ type: 'text', text: 'abcd' },{type:'image',data:'A'.repeat(800_000),mimeType:'image/png'}]}
    expect(estimateMessagesTokens([message])).toBe(1201)
  })
})

describe('estimateBaseTokens（渐进加载）', () => {
  const tool = (description: string, extra: Record<string, unknown> = {}) => ({
    description,
    parameters: { type: 'object', properties: {} },
    execute: async () => 'ok',
    ...extra
  })

  it('deferLoading 的工具本轮不下发、不计入估算；其余工具照算', async () => {
    const eager = tool('读取文件')
    const deferred = tool('很长的描述'.repeat(100), { deferLoading: true })
    const withDeferred = await estimateBaseTokens('', { read: eager, mcp: deferred })
    const withoutDeferred = await estimateBaseTokens('', { read: eager })
    expect(withoutDeferred).toBeGreaterThan(0)
    expect(withDeferred).toBe(withoutDeferred)
  })
})
