/** 防止压缩后证据摊平丢条目（工具调用 id、工具结果、纯文本），或摘要超预算。 */
import { describe, expect, it } from 'vitest'
import { externalHistoryEvidence, historyEvidence, summarizeToolEvidence } from './history'
import type { AgentChatMessage } from '@fizz/workspace/message-types'

it('外部只收脱敏证据，不回灌思考、授权、附件正文和回查工具输出', () => {
  const entries = externalHistoryEvidence([{ id: 'old', role: 'assistant', createdAt: 0, parts: [
    { type: 'reasoning', text: 'private' },
    { type: 'text', text: 'token=private 保留结论' },
    { type: 'tool-call', toolCallId: 't', toolName: 'read', input: { headers: { key: 'private' } },
      output: { nested: { accessToken: 'private' }, data: 'data:image/png;base64,cHJpdmF0ZQ==', text: 'Bearer private' } },
    { type: 'tool-call', input: {}, toolCallId: 'r', toolName: 'mcp__fizz-history__history_read', output: 'private' },
    { type: 'tool-call', toolCallId: 'r2', toolName: 'read_handoff_history', input: {}, output: 'private' }
  ] }])
  expect(entries).toHaveLength(2)
  expect(JSON.stringify(entries)).not.toMatch(/private|cHJpdmF0ZQ/)
  expect(entries[0]?.text).toContain('保留结论')
})

const history: AgentChatMessage[] = [{ id: 'a1', role: 'assistant', createdAt: 1, parts: [
  { type: 'text', text: '修改完成，未验证' },
  { type: 'tool-call', toolCallId: 't1', toolName: 'run_command', input: { command: 'typecheck' },
    output: `${'x'.repeat(9000)}TS2322` }
] }]

describe('会话证据摊平', () => {
  it('长命令日志保留中段错误与尾部退出状态，且不超预算', () => {
    const text = `${'start\n'.repeat(1000)}error TS2322: incompatible type\n${'noise\n'.repeat(1000)}[exit code: 1]`
    const summary = summarizeToolEvidence('run_command', text, 2000)
    expect(summary).toContain('error TS2322')
    expect(summary).toContain('[exit code: 1]')
    expect(summary.length).toBeLessThanOrEqual(2000)
    expect(summarizeToolEvidence('read', 'short')).toBe('short')
  })

  it('文本与带输出的工具调用都带上消息 id / 工具 id', () => {
    const entries = historyEvidence(history)
    expect(entries).toHaveLength(2)
    expect(entries[0]).toMatchObject({ messageId: 'a1', text: '修改完成，未验证' })
    expect(entries[0]).not.toHaveProperty('toolCallId')
    expect(entries[1]).toMatchObject({ messageId: 'a1', toolCallId: 't1' })
    expect(entries[1]!.text).toContain('TS2322')
  })

  it('工具返回非零 exitCode 时标记失败', () => {
    const entries = historyEvidence([{ id: 'a2', role: 'assistant', createdAt: 2, parts: [
      { type: 'tool-call', input: {}, toolCallId: 't2', toolName: 'run_command', output: { exitCode: 1 } }
    ] }])
    expect(entries).toEqual([{ messageId: 'a2', role: 'assistant', toolCallId: 't2', toolName: 'run_command', status: 'error',
      text: JSON.stringify({ toolName: 'run_command', input: {}, output: { exitCode: 1 } }) }])
  })
})
