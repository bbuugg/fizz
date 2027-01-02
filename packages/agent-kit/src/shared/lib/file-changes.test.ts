/** 防止「本轮改动汇总卡」漏文件 / 把失败的写入算进去 / 把增删行数算错（含重复编辑合并）。 */
import { describe, expect, it } from 'vitest'
import type { AgentChatMessage, AgentMessagePart } from '@fizz/workspace/message-types'
import { fileChangeDisplayPath, fileChangesOf, isOutsideWorkspace } from './file-changes'

const EDIT_OK = 'The file x has been updated successfully.'
const WRITE_OK = '<content>\nCreated file\n</content>'
const WRITE_REFUSED = '<content>\nThe file was not written (read-only mode)\n</content>'

const editCall = (path: string, before: string, after: string): AgentMessagePart =>
  ({
    type: 'tool-call',
    toolCallId: `${path}:${before}`,
    toolName: 'edit',
    input: { file_path: path, old_string: before, new_string: after },
    output: EDIT_OK
  }) as AgentMessagePart

const writeCall = (path: string, content: string, output = WRITE_OK): AgentMessagePart =>
  ({
    type: 'tool-call',
    toolCallId: `${path}:write`,
    toolName: 'write',
    input: { file_path: path, content },
    output
  }) as AgentMessagePart

const assistantMessage = (...parts: AgentMessagePart[]): AgentChatMessage => ({
  id: 'assistant-1',
  role: 'assistant',
  parts,
  createdAt: 0
})

describe('fileChangesOf', () => {
  it('ACP 的 5000 行整文件快照换行风格变化，只统计真实修改的一行', () => {
    const rows = Array.from({ length: 5000 }, (_, i) => `line ${i}`)
    const oldText = rows.join('\r\n')
    rows[2400] = 'updated'
    const message = assistantMessage({
      type: 'tool-call', toolCallId: 'edit-large', toolName: 'edit', toolAdapterId: 'acp', input: {},
      acpContent: [{ type: 'diff', path: 'large.ts', oldText, newText: rows.join('\n') }]
    })
    expect(fileChangesOf(message)).toEqual([{ path: 'large.ts', additions: 1, deletions: 1 }])
  })
  it('旧消息复用统计结果，新 parts 才重新计算，避免流式帧反复计算历史 diff', () => {
    const message = assistantMessage(editCall('a.ts', 'a', 'b'))
    const first = fileChangesOf(message)
    expect(fileChangesOf(message)).toBe(first)
    expect(fileChangesOf({ ...message })).toBe(first)
    expect(fileChangesOf({ ...message, parts: [...message.parts, writeCall('b.ts', 'x')] })).toHaveLength(2)
  })
  it('按 edit 的前后文本算增删行数', () => {
    expect(
      fileChangesOf(assistantMessage(editCall('src/app.ts', 'a\nb\nc', 'a\nB\nc\nd')))
    ).toEqual([{ path: 'src/app.ts', additions: 2, deletions: 1 }])
  })

  it('edit 的 edits 数组逐条累计增删行数', () => {
    expect(
      fileChangesOf(
        assistantMessage({
          type: 'tool-call',
          toolCallId: 'multi-edit',
          toolName: 'edit',
          input: {
            file_path: 'src/a.ts',
            edits: [
              { old_string: 'a', new_string: 'a\nb' },
              { old_string: 'x\ny', new_string: 'z' }
            ]
          },
          output: EDIT_OK
        } as AgentMessagePart)
      )
    ).toEqual([{ path: 'src/a.ts', additions: 2, deletions: 2 }])
  })

  it('write 算作全新增（结尾换行不多算一行）', () => {
    expect(fileChangesOf(assistantMessage(writeCall('docs/guide.md', 'a\nb\n')))).toEqual([
      { path: 'docs/guide.md', additions: 2, deletions: 0 }
    ])
  })

  it('同一文件的多处编辑合并成一行，按首次出现排序', () => {
    expect(
      fileChangesOf(
        assistantMessage(
          editCall('src/a.ts', 'x', 'y'),
          writeCall('src/b.ts', '1\n2\n3'),
          editCall('src/a.ts', 'p\nq', 'p\nq\nr')
        )
      )
    ).toEqual([
      { path: 'src/a.ts', additions: 2, deletions: 1 },
      { path: 'src/b.ts', additions: 3, deletions: 0 }
    ])
  })

  it('只认成功的调用：被权限拒绝的写入不算改动', () => {
    expect(
      fileChangesOf(
        assistantMessage(
          writeCall('src/refused.ts', 'x', WRITE_REFUSED),
          { ...editCall('src/broken.ts', 'a', 'b'), isError: true } as AgentMessagePart
        )
      )
    ).toEqual([])
  })

  it('外部 agent 按自己报的 acpContent diff 计数，不按内置字段猜', () => {
    expect(
      fileChangesOf(
        assistantMessage({
          type: 'tool-call',
          toolCallId: 'acp-1',
          toolName: 'edit',
          toolAdapterId: 'acp',
          input: { filePath: 'src/acp.ts', oldString: 'a', newString: 'b' },
          output: EDIT_OK,
          acpContent: [
            { type: 'diff', path: 'src/acp.ts', oldText: 'a\nb', newText: 'a\nB\nc' },
            { type: 'diff', path: 'src/other.ts', oldText: 'x', newText: 'y' },
            { type: 'content', content: { type: 'text', text: 'done' } }
          ]
        } as AgentMessagePart)
      )
    ).toEqual([
      { path: 'src/acp.ts', additions: 2, deletions: 1 },
      { path: 'src/other.ts', additions: 1, deletions: 1 }
    ])
  })

  it('外部 agent 没有 diff 内容时不入账（入参字段不是内置形状）', () => {
    expect(
      fileChangesOf(
        assistantMessage({
          type: 'tool-call',
          toolCallId: 'acp-2',
          toolName: 'edit',
          toolAdapterId: 'acp',
          input: { filePath: 'src/acp.ts', oldString: 'a', newString: 'b' },
          output: EDIT_OK
        } as AgentMessagePart)
      )
    ).toEqual([])
  })

  it('报错的外部 agent 调用即使带 diff 也不入账', () => {
    expect(
      fileChangesOf(
        assistantMessage({
          type: 'tool-call',
          toolCallId: 'acp-3',
          toolName: 'edit',
          toolAdapterId: 'acp',
          isError: true,
          input: { filePath: 'src/acp.ts' },
          acpContent: [{ type: 'diff', path: 'src/acp.ts', oldText: 'a', newText: 'b' }]
        } as AgentMessagePart)
      )
    ).toEqual([])
  })

  it('用户消息与没有工具调用的消息返回空', () => {
    expect(
      fileChangesOf({ ...assistantMessage(writeCall('a.txt', 'x')), role: 'user' })
    ).toEqual([])
    expect(fileChangesOf(assistantMessage())).toEqual([])
  })
})

describe('isOutsideWorkspace', () => {
  it('工作区根之下的绝对路径 / 相对路径都算项目内', () => {
    expect(isOutsideWorkspace('d:/repo/src/a.ts', 'd:/repo')).toBe(false)
    expect(isOutsideWorkspace('d:\\repo\\src\\a.ts', 'd:/repo')).toBe(false)
    expect(isOutsideWorkspace('src/a.ts', 'd:/repo')).toBe(false)
  })

  it('汇总卡对越界相对路径标记项目外，保留原文且不提供跳转', () => {
    expect(isOutsideWorkspace('../dt/a.php', '/repo')).toBe(true)
    expect(fileChangeDisplayPath('../dt/a.php', '/repo')).toBe('../dt/a.php')
    expect(isOutsideWorkspace('src/../a.php', '/repo')).toBe(false)
  })

  it('别的目录 / 不知道工作区根时的绝对路径算项目外', () => {
    expect(isOutsideWorkspace('d:/other/src/a.ts', 'd:/repo')).toBe(true)
    expect(isOutsideWorkspace('d:/repo/src/a.ts', '')).toBe(true)
  })
})

describe('fileChangeDisplayPath', () => {
  it('工作区内显示相对路径（与文件面板一致）', () => {
    expect(fileChangeDisplayPath('d:/repo/src/a.ts', 'd:/repo')).toBe('src/a.ts')
    expect(fileChangeDisplayPath('d:\\repo\\src\\a.ts', 'd:/repo')).toBe('src/a.ts')
    expect(fileChangeDisplayPath('./src/a.ts', 'd:/repo')).toBe('src/a.ts')
  })

  it('工作区外保持原样（配「项目外」标签）', () => {
    expect(fileChangeDisplayPath('d:/other/src/a.ts', 'd:/repo')).toBe('d:/other/src/a.ts')
  })
})
