// 防止 ACP 外部 agent 的 edit / write 被当成内置工具：那会拼出一块空 diff（卡片头 +0 −0）、
// 而真正的改动在 acpContent 里。
import { describe, expect, it } from 'vitest'
import { builtinFileDiff } from './file-diff'
import type { AgentMessagePart } from '@fizz/workspace/message-types'

const call = (extra: Partial<Extract<AgentMessagePart, { type: 'tool-call' }>>): AgentMessagePart =>
  ({ type: 'tool-call', toolCallId: 't1', toolName: 'edit', input: {}, ...extra }) as AgentMessagePart

describe('builtinFileDiff', () => {
  it('内置 edit：用 old_string / new_string 构造对比', () => {
    const diff = builtinFileDiff(
      call({
        toolName: 'edit',
        input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' }
      })
    )
    expect(diff?.path).toBe('a.ts')
    expect(diff?.hunks[0]?.lines.map((line) => line.type)).toEqual(['del', 'add'])
  })

  it('内置 edit：edits 数组为每条替换各生成一个 hunk', () => {
    const diff = builtinFileDiff(
      call({
        toolName: 'edit',
        input: {
          file_path: 'a.ts',
          edits: [
            { old_string: 'a', new_string: 'b' },
            { old_string: 'c', new_string: 'd' }
          ]
        }
      })
    )
    expect(diff?.path).toBe('a.ts')
    expect(diff?.hunks).toHaveLength(2)
    expect(diff?.hunks[1]?.lines.map((line) => line.type)).toEqual(['del', 'add'])
  })

  it('ACP 的 edit（带 acpKind / acpContent）不走内置入参', () => {
    expect(builtinFileDiff(call({ acpKind: 'edit', input: { filePath: 'a.ts' } }))).toBeNull()
    expect(
      builtinFileDiff(
        call({
          toolName: 'edit',
          acpContent: [{ type: 'diff', path: 'a.ts', oldText: 'a', newText: 'b' }]
        })
      )
    ).toBeNull()
  })

  it('非文件类工具返回 null', () => {
    expect(builtinFileDiff(call({ toolName: 'read', input: { file_path: 'a.ts' } }))).toBeNull()
  })
})
