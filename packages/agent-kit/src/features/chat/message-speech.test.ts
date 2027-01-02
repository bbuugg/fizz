/** 防回归：朗读只对已开启 TTS 的 AI 正文开放，不读思考、工具或用户消息。 */
import { describe, expect, it } from 'vitest'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import { canReadMessage, markdownToSpeechText, messageSpeechText } from './message-speech'

const message: AgentChatMessage = {
  id: 'answer', role: 'assistant', createdAt: 1,
  parts: [
    { type: 'reasoning', text: 'private reasoning' },
    { type: 'text', text: '第一段' },
    { type: 'tool-call', toolCallId: 'tool', toolName: 'read', input: { path: 'secret' }, output: 'secret output' },
    { type: 'text', text: '第二段' }
  ]
}

describe('message speech', () => {
  it('removes Markdown syntax while preserving readable content', () => {
    expect(markdownToSpeechText(
      '# 标题\n\n**重点** 和 *强调*，`代码`。\n\n- 第一项\n- [链接文字](https://example.com)\n\n> 引用内容\n\n| 名称 | 值 |\n| --- | --- |\n| A | B |\n\n```ts\nconst value = 1\n```'
    )).toBe('标题\n\n重点 和 强调，代码。\n第一项\n链接文字\n引用内容\n\n名称 值\n\nA B\nconst value = 1')
  })

  it('keeps markdown punctuation that is ordinary message content', () => {
    expect(markdownToSpeechText('版本 1.2.3\nC++\nprice: $5')).toBe('版本 1.2.3\nC++\nprice: $5')
  })

  it('reads text parts in order, excluding reasoning and tools', () => {
    expect(messageSpeechText(message)).toBe('第一段\n\n第二段')
  })
  it('hides the action when output is disabled', () => {
    expect(canReadMessage(message, 'none')).toBe(false)
  })
  it('allows browser, automatic and plugin output', () => {
    for (const provider of ['browser', 'auto', 'edge-tts']) expect(canReadMessage(message, provider)).toBe(true)
  })
  it('hides the action for user messages and empty or tool-only replies', () => {
    expect(canReadMessage({ ...message, role: 'user' }, 'auto')).toBe(false)
    expect(canReadMessage({ ...message, parts: [] }, 'auto')).toBe(false)
    expect(canReadMessage({ ...message, parts: [{ type: 'text', text: '  \n ' }] }, 'auto')).toBe(false)
    expect(canReadMessage({ ...message, parts: message.parts.filter(p => p.type !== 'text') }, 'auto')).toBe(false)
  })
})
