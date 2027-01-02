/** 防回归：只搜索正文，忽略思考、工具和附件；各正文段的命中序号必须与渲染定位一致。 */
import { describe, expect, it } from 'vitest'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import { matchTextChunks, searchMessages } from './message-search'

describe('searchMessages', () => {
  const message: AgentChatMessage = { id: 'm', role: 'assistant', createdAt: 1, parts: [
    { type: 'text', text: 'Needle needle' },
    { type: 'reasoning', text: 'needle in reasoning' },
    { type: 'compaction-summary', text: 'needle in summary' },
    { type: 'tool-call', toolCallId: 't', toolName: 'read', input: {}, output: 'needle in result' },
    { type: 'tool-call', toolCallId: 't2', toolName: 'read', input: {}, output: 'NEEDLE', isError: true },
    { type: 'file', name: 'needle.png', mediaType: 'image/png', url: '/needle.png' },
    { type: 'text', text: 'last needle' },
  ] }
  it('大小写无关，只计正文；每段独立编号，不受过程里的同名文字干扰', () => {
    expect(searchMessages([message], ' needle ')).toEqual([
      { messageId: 'm', partIndex: 0, occurrence: 0 },
      { messageId: 'm', partIndex: 0, occurrence: 1 },
      { messageId: 'm', partIndex: 6, occurrence: 0 },
    ])
    expect(searchMessages([message], ' ')).toEqual([])
  })
  it('用户正文同样参与；思考和正文交替的旧碎片按显示口径合并', () => {
    const user: AgentChatMessage = { id: 'u', role: 'user', createdAt: 0, parts: [
      { type: 'text', text: 'nee' },
      { type: 'reasoning', text: 'needle' },
      { type: 'text', text: 'dle' },
    ] }
    expect(searchMessages([user], 'needle')).toEqual([{ messageId: 'u', partIndex: 0, occurrence: 0 }])
    expect(searchMessages([{ ...message, parts: message.parts.filter(part => part.type !== 'text') }], 'needle')).toEqual([])
  })
  it('命中数有上限，消息版本更新后失效', () => {
    expect(searchMessages(Array.from({ length: 10_000 }, (_, i) => ({ ...message, id: String(i) })), 'needle', 3)).toHaveLength(3)
    expect(searchMessages([{ ...message, parts: [] }], 'needle')).toEqual([])
  })
})

describe('matchTextChunks', () => {
  it('粗体 / 代码高亮切开的多个文本节点仍能正确定位到第几个匹配', () => {
    expect(matchTextChunks(['nee', 'dle needle nee', 'dle'], 'needle')).toEqual([
      { startChunk: 0, startOffset: 0, endChunk: 1, endOffset: 3 },
      { startChunk: 1, startOffset: 4, endChunk: 1, endOffset: 10 },
      { startChunk: 1, startOffset: 11, endChunk: 2, endOffset: 3 },
    ])
  })
  it('节点边界不偏移，不匹配重叠项，遵守上限', () => {
    expect(matchTextChunks(['', 'AA', '', 'aa'], 'aa', 1)).toEqual([
      { startChunk: 1, startOffset: 0, endChunk: 1, endOffset: 2 },
    ])
    expect(matchTextChunks(['aa', 'aa'], 'aaa')).toHaveLength(1)
    expect(matchTextChunks(['body'], '')).toEqual([])
  })
})
