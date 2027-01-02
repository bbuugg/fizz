/** 防止「工具调用成功判定」把拒绝 / 报错算成成功，或漏认旧历史里的中文成功回执。 */
import { describe, expect, it } from 'vitest'
import type { AgentMessagePart } from '@fizz/workspace/message-types'
import { toolCallSucceeded } from './tool-call-status'

const call = (output: unknown, extra: Record<string, unknown> = {}): AgentMessagePart =>
  ({
    type: 'tool-call',
    toolCallId: 'call-1',
    toolName: 'write',
    input: { file_path: 'docs/guide.md', content: 'x' },
    output,
    ...extra
  }) as AgentMessagePart

describe('toolCallSucceeded', () => {
  it('认得英文成功回执与旧历史里的中文回执', () => {
    expect(toolCallSucceeded(call('<content>\nCreated file\n</content>'))).toBe(true)
    expect(toolCallSucceeded(call('<content>\nUpdated file\n</content>'))).toBe(true)
    expect(toolCallSucceeded(call('The file docs/guide.md has been updated'))).toBe(true)
    expect(toolCallSucceeded(call('已写入 docs/guide.md'))).toBe(true)
    expect(toolCallSucceeded(call('已应用修改'))).toBe(true)
  })

  it('剥开 {output} 包装后再判', () => {
    expect(
      toolCallSucceeded(call({ output: '<content>\nCreated file\n</content>' }))
    ).toBe(true)
  })

  it('拒绝 / 报错 / 非工具调用一律不算成功', () => {
    expect(toolCallSucceeded(call('<content>\nThe file was not written (read-only mode)\n</content>'))).toBe(false)
    expect(toolCallSucceeded(call('<content>\nCreated file\n</content>', { isError: true }))).toBe(false)
    expect(toolCallSucceeded({ type: 'text', text: '已写入' } as AgentMessagePart)).toBe(false)
  })
})
