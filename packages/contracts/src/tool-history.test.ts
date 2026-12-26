/** 防止并行工具串结果、孤儿事件生成残卡，以及旧历史在归一化时丢失有效结果。 */
import { describe, expect, it } from 'vitest'
import { foldToolResult, normalizeHistoryMessages, type AgentMessagePart } from './types'

const call = (toolCallId: string) => ({ type: 'tool-call' as const, toolCallId, toolName: 'read', input: {} })
const result = (toolCallId: string) => ({ type: 'tool-result' as const, toolCallId, toolName: 'read', output: 'failed', isError: true })

describe('工具历史归一化', () => {
  it('收口时移除流式字段，不修改旧快照，也不追加孤儿结果', () => {
    const before = { ...call('b'), liveOutput: { stdout: 'partial', stderr: '' }, inputText: '{' }
    const parts: AgentMessagePart[] = [call('a'), before]
    foldToolResult(parts, result('b'))
    foldToolResult(parts, result('missing'))
    expect(parts).toEqual([call('a'), { ...call('b'), output: 'failed', isError: true }])
    expect(before.liveOutput.stdout).toBe('partial')
  })

  it('旧记录按消息与委派隔离，保留已有输出，合并独立结果并丢弃孤儿', () => {
    const parts = [call('a'), { ...call('b'), output: false }, result('b'), result('a'), result('missing'),
      { ...call('parent'), delegation: { parts: [call('b'), result('b')] } }]
    const messages = normalizeHistoryMessages(JSON.parse(JSON.stringify([{ parts }, { parts: [result('a')] }])))
    expect(messages[0]?.parts).toEqual([{ ...call('a'), output: 'failed', isError: true }, { ...call('b'), output: false },
      { ...call('parent'), delegation: { parts: [{ ...call('b'), output: 'failed', isError: true }] } }])
    expect(messages[1]?.parts).toEqual([])
  })
})
