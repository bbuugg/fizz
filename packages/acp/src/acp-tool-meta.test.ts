/**
 * 防回归：CodeBuddy 的 ACP `tool_call` **不给程序化 name**，只把工具名放在
 * `_meta["codebuddy.ai/toolName"]`。不读它会全部落成占位名 `tool`：
 * 卡片标题只剩 kind、`code_buddy` 参数字段表匹配不上、文件路径不可点、也没有流式预览。
 */
import { describe, expect, it } from 'vitest'
import { toAcpStreamEvent } from './acp'

describe('toAcpStreamEvent：CodeBuddy 的 _meta 工具名', () => {
  it('tool_call 没有 name 时读 _meta 里的程序化工具名，并保留 diff 内容', () => {
    const [event] = toAcpStreamEvent({
      sessionUpdate: 'tool_call',
      toolCallId: 't1',
      title: 'Edit `src/a.ts`',
      kind: 'edit',
      rawInput: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' },
      content: [{ type: 'diff', path: 'src/a.ts', oldText: 'a', newText: 'b' }],
      _meta: { 'codebuddy.ai/toolName': 'Edit' }
    })
    expect(event).toMatchObject({
      type: 'tool-call',
      toolName: 'Edit',
      acpKind: 'edit',
      input: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' },
      acpContent: [{ type: 'diff', path: 'src/a.ts', oldText: 'a', newText: 'b' }]
    })
  })

  it('tool_call_update 同样从 _meta 取名字', () => {
    const [event] = toAcpStreamEvent({
      sessionUpdate: 'tool_call_update',
      toolCallId: 't1',
      content: [{ type: 'content', content: { type: 'text', text: 'File updated' } }],
      _meta: { 'codebuddy.ai/toolName': 'Write' }
    })
    expect(event).toMatchObject({ type: 'tool-call', toolName: 'Write' })
  })

  it('没有 name 也没有 _meta 时仍是占位名 tool', () => {
    const [event] = toAcpStreamEvent({
      sessionUpdate: 'tool_call',
      toolCallId: 't1',
      kind: 'edit',
      rawInput: {}
    })
    expect(event).toMatchObject({ type: 'tool-call', toolName: 'tool' })
  })
})
