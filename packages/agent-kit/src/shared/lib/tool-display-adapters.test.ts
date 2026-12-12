/**
 * 工具展示适配器的来源边界。
 *
 * 防的回归：外部 Agent 复用 `read` / `edit` 这类工具名时，UI 不能因为名字相同
 * 就套用内置参数字段；未知工具也不能丢掉原始调用数据而被强行归类。
 * Pi 不发 name/rawInput 的终端调用也必须从 title 取完整命令，不能只剩一个空卡片。
 */
import { describe, expect, it } from 'vitest'
import type { AgentMessagePart } from '@fizz/contracts/types'
import {
  registerToolDisplayAdapter,
  isAcpToolDisplaySource,
  toolDisplayAdapterIdOf,
  toolDisplayOf
} from './tool-display-adapters'

const call = (extra: Partial<Extract<AgentMessagePart, { type: 'tool-call' }>> = {}) =>
  ({
    type: 'tool-call',
    toolCallId: 'call-1',
    toolName: 'read',
    input: {},
    ...extra
  }) as Extract<AgentMessagePart, { type: 'tool-call' }>

describe('tool display adapters', () => {
  it('uses the builtin schema only for an explicitly builtin call', () => {
    const display = toolDisplayOf(call({
      toolAdapterId: 'builtin',
      input: { file_path: 'src/app.ts' }
    }))
    expect(toolDisplayAdapterIdOf(call({ toolAdapterId: 'builtin' }))).toBe('builtin')
    expect(display.semantic).toBe('file-read')
    expect(display.filePath).toBe('src/app.ts')
  })

  it('reserves ACP-only direct rendering for ACP sources', () => {
    expect(isAcpToolDisplaySource(call({ toolAdapterId: 'acp:agent-1' }))).toBe(true)
    expect(isAcpToolDisplaySource(call({ toolAdapterId: 'builtin' }))).toBe(false)
    expect(isAcpToolDisplaySource(call({ toolAdapterId: 'unknown:agent' }))).toBe(false)
  })

  it('does not treat an ACP call with a colliding name as builtin', () => {
    const display = toolDisplayOf(call({
      toolAdapterId: 'acp:open_code',
      toolAdapterProfile: 'open_code',
      toolName: 'read',
      acpKind: 'execute',
      input: { command: 'pnpm test', file_path: 'not-a-file-target' }
    }))
    expect(toolDisplayAdapterIdOf(call({ toolAdapterId: 'acp:open_code' }))).toBe('acp:open_code')
    expect(display.semantic).toBe('command')
    expect(display.value).toBeUndefined()
    expect(display.filePath).toBeUndefined()
  })

  it('does not guess an ACP schema from the tool name when ACP kind is absent', () => {
    const display = toolDisplayOf(call({
      toolAdapterId: 'acp:open_code',
      toolName: 'read',
      input: { file_path: 'src/app.ts' }
    }))
    expect(display.semantic).toBe('generic')
    expect(display.filePath).toBeUndefined()
    expect(display.detail).toBeUndefined()
  })

  it('does not apply loose path aliases to explicitly sourced ACP calls', () => {
    const display = toolDisplayOf(call({
      toolAdapterId: 'acp:custom',
      toolName: 'read',
      acpKind: 'read',
      input: { file_path: 'src/app.ts' }
    }))
    expect(display.semantic).toBe('file-read')
    expect(display.value).toBeUndefined()
    expect(display.previewDetailFields).toBeUndefined()
  })

  it('keeps unknown adapter namespaces generic instead of applying builtin fields', () => {
    const display = toolDisplayOf(call({
      toolAdapterId: 'unknown:agent',
      toolName: 'read',
      input: { file_path: 'src/app.ts' }
    }))
    expect(display.semantic).toBe('generic')
    expect(display.filePath).toBeUndefined()
  })

  it('keeps unknown tools generic instead of guessing their fields', () => {
    const input = { path: 'src/app.ts', command: 'echo hi' }
    const display = toolDisplayOf(call({
      toolAdapterId: 'acp:custom',
      toolName: 'custom_file_thing',
      input
    }))
    expect(display.semantic).toBe('generic')
    expect(display.detail).toBeUndefined()
    expect(input).toEqual({ path: 'src/app.ts', command: 'echo hi' })
  })

  it('prefers an exact agent adapter over the ACP fallback', () => {
    const dispose = registerToolDisplayAdapter({
      id: 'acp:pi',
      resolve: () => ({ semantic: 'named', value: 'custom tool', detail: 'custom tool' })
    })
    try {
      expect(toolDisplayOf(call({ toolAdapterId: 'acp:pi', acpKind: 'read' })).detail).toBe('custom tool')
    } finally {
      dispose()
    }
  })

  it.each([
    ['open_code', { filePath: 'a.ts' }, ['path', 'filePath'], ['newString']],
    ['pi', { path: 'a.ts' }, ['path'], ['newText']],
    ['claude_code', { file_path: 'a.ts' }, ['file_path'], ['new_string']],
    // CodeBuddy 的 Edit / MultiEdit 都是 kind=edit + file_path
    ['code_buddy', { file_path: 'a.ts' }, ['file_path'], ['new_string']]
  ] as const)('maps %s edit fields from its declared input schema', (profile, input, pathFields, textFields) => {
    const display = toolDisplayOf(call({
      toolAdapterId: 'acp:configured-agent',
      toolAdapterProfile: profile,
      toolName: 'edit',
      acpKind: 'edit',
      input
    }))
    expect(display.value).toBe('a.ts')
    expect(display.filePath).toBe('a.ts')
    expect(display.previewDetailFields).toEqual(pathFields)
    expect(display.previewTextFields).toEqual(textFields)
  })

  it('maps CodeBuddy MultiEdit / Write by its declared tool names', () => {
    const edit = toolDisplayOf(call({
      toolAdapterId: 'acp:configured-agent',
      toolAdapterProfile: 'code_buddy',
      toolName: 'Edit',
      acpKind: 'edit',
      input: { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' }
    }))
    expect(edit.filePath).toBe('src/a.ts')

    const multi = toolDisplayOf(call({
      toolAdapterId: 'acp:configured-agent',
      toolAdapterProfile: 'code_buddy',
      toolName: 'MultiEdit',
      acpKind: 'edit',
      input: { file_path: 'src/a.ts', edits: [] }
    }))
    expect(multi.semantic).toBe('file-edit')
    expect(multi.filePath).toBe('src/a.ts')

    const write = toolDisplayOf(call({
      toolAdapterId: 'acp:configured-agent',
      toolAdapterProfile: 'code_buddy',
      toolName: 'Write',
      acpKind: 'edit',
      input: { file_path: 'src/a.ts', content: 'next' }
    }))
    // CodeBuddy 的 Write 在 ACP 里也是 kind=edit（协议只有 edit 这一类）；语义按 kind 走
    expect(write.semantic).toBe('file-edit')
    expect(write.filePath).toBe('src/a.ts')
    expect(write.previewTextFields).toEqual(['content'])
  })

  it.each([
    ['open_code', 'shell', { command: 'pnpm test' }],
    ['pi', 'bash', { command: 'pnpm test' }],
    ['claude_code', 'Bash', { command: 'pnpm test' }],
    ['code_buddy', 'PowerShell', { command: 'Get-ChildItem' }]
  ] as const)('maps %s execute command only from its declared tool schema', (profile, toolName, input) => {
    const display = toolDisplayOf(call({
      toolAdapterId: 'acp:configured-agent',
      toolAdapterProfile: profile,
      toolName,
      acpKind: 'execute',
      input
    }))
    expect(display.semantic).toBe('command')
    expect(display.value).toBe(Object.values(input)[0])
    expect(display.detail).toBe(`$ ${Object.values(input)[0]}`)
  })

  it('does not accept another agent profile path alias for a Claude Code call', () => {
    const display = toolDisplayOf(call({
      toolAdapterId: 'acp:configured-agent',
      toolAdapterProfile: 'claude_code',
      toolName: 'Edit',
      acpKind: 'edit',
      title: 'Edit file',
      input: { path: 'a.ts' }
    }))
    expect(display.value).toBeUndefined()
    expect(display.detail).toBe('Edit file')
    expect(display.previewDetailFields).toEqual(['file_path'])
  })

  it('reads the full Pi terminal command from title without requiring a tool name', () => {
    const command = 'printf "hello\\n"\nprintf "world\\n"'
    const display = toolDisplayOf(call({
      toolAdapterId: 'acp:configured-agent', toolAdapterProfile: 'pi',
      toolName: 'tool', acpKind: 'execute', title: command, input: { title: command },
    }))
    expect(display.semantic).toBe('command')
    expect(display.value).toBe(command)
    expect(display.detail).toBe('$ printf "hello\\n" printf "world\\n"')
  })

  it('does not echo the Pi bash placeholder as a command and prefers explicit command input', () => {
    const part = call({
      toolAdapterId: 'acp:configured-agent', toolAdapterProfile: 'pi',
      toolName: 'tool', acpKind: 'execute', title: 'bash',
    })
    expect(toolDisplayOf(part).value).toBeUndefined()
    expect(toolDisplayOf({ ...part, input: { command: 'echo hi' } }).value).toBe('echo hi')
    expect(toolDisplayOf({ ...part, title: 'old command', input: { command: 'echo hi' } }).value).toBe('echo hi')
  })

  it.each(['read', 'write', 'edit'])('recognizes the Pi %s title when name is absent', (name) => {
    const display = toolDisplayOf(call({
      toolAdapterId: 'acp:configured-agent', toolAdapterProfile: 'pi', toolName: 'tool',
      acpKind: name === 'read' ? 'read' : 'edit', title: name, input: { path: 'src/a.ts' },
    }))
    expect(display.value).toBe('src/a.ts')
    expect(display.filePath).toBe('src/a.ts')
  })

  it('does not treat another agent title as a command or programmatic tool name', () => {
    const display = toolDisplayOf(call({
      toolAdapterId: 'acp:configured-agent', toolAdapterProfile: 'claude_code',
      toolName: 'tool', acpKind: 'execute', title: 'Running a command',
    }))
    expect(display.value).toBeUndefined()
  })

  it('keeps legacy ACP title/path inference only for old ACP metadata', () => {
    const part = call({ toolName: 'edit', title: 'src/app.ts', input: { filePath: 'src/app.ts' } })
    const display = toolDisplayOf(part)
    expect(toolDisplayAdapterIdOf(part)).toBe('acp')
    expect(display.semantic).toBe('file-edit')
    expect(display.detail).toBe('src/app.ts')
  })
})
