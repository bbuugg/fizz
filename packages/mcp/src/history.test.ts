/** 防回归：只向模型暴露一个工具，六种动作共享同一范围；分页、清单、工具结果能回到原文。 */
import { describe, expect, it } from 'vitest'
import { historyInputSchema, historyTools, type HistoryEntry } from './history'

const records: HistoryEntry[] = [
  { messageId: 'u1', role: 'user', text: '修复构建' },
  { messageId: 'a1', role: 'assistant', toolCallId: 't1', toolName: 'run_command', status: 'error', text: `${'x'.repeat(9000)}TS2322` },
  { messageId: 'a1', role: 'assistant', text: '修改完成，未验证' },
  { messageId: 'u2', role: 'user', text: '再试' }
]
const tools = historyTools(() => records)
const { execute } = tools.read_handoff_history
const inputSchema = historyInputSchema

describe('历史回溯工具', () => {
  it('单工具，拒绝无效动作、越界和跨会话参数', () => {
    expect(Object.keys(tools)).toEqual(['read_handoff_history'])
    for (const args of [{}, { action: 'read' }, { action: 'search' }, { action: 'unknown' },
      { action: 'overview', conversationId: 'other' }, { action: 'tools', limit: 21 },
      { action: 'read', messageId: 'a', limit: 8001 }, { action: 'around', messageId: 'a', before: 6 }]) {
      expect(inputSchema.safeParse(args).success).toBe(false)
    }
  })
  it('tools 忽略补齐的定位和邻近参数，仍按工具名、状态和关键词筛选', () => {
    const entries: HistoryEntry[] = [
      { messageId: 'a', toolCallId: 'e1', toolName: 'edit', status: 'error', text: 'provide either edits or old_string' },
      { messageId: 'b', toolCallId: 'e2', toolName: 'edit', status: 'error', text: 'not found' }
    ]
    const input = inputSchema.parse({
      action: 'tools', toolName: 'edit', status: 'error', query: 'provide either', offset: 0, limit: 10,
      messageId: 'unused', toolCallId: 'unused', before: 0, after: 0
    })
    expect(historyTools(() => entries).read_handoff_history.execute(input)).toMatchObject([{ toolCallId: 'e1' }])
  })
  it('around 不使用分页参数，补齐的读取长度不触发列表条数限制', () => {
    const input = inputSchema.parse({ action: 'around', messageId: 'a1', before: 0, after: 1, offset: 30, limit: 4000 })
    expect(execute(input)).toMatchObject([{ messageId: 'a1' }, { messageId: 'u2' }])
  })
  it('无关字段仍须符合声明的类型和范围', () => {
    expect(inputSchema.safeParse({ action: 'tools', after: '0' }).success).toBe(false)
    expect(inputSchema.safeParse({ action: 'tools', after: 6 }).success).toBe(false)
  })
  it('概况与邻近消息按消息分组，限制范围且不返回长日志', () => {
    expect(execute({ action: 'overview' })).toMatchObject({ messages: 3, tools: 1, errors: 1 })
    const context = execute({ action: 'around', toolCallId: 't1', before: 1, after: 0 })
    expect(context).toMatchObject([{ messageId: 'u1' }, { messageId: 'a1' }])
    expect(JSON.stringify(context).length).toBeLessThan(1500)
    expect(execute({ action: 'around', messageId: 'other' })).toHaveProperty('error')
  })
  it('长工具输出和工具之后的正文可按命中偏移量读取', () => {
    expect(execute({ action: 'search', query: 'ts2322' })).toMatchObject([{ messageId: 'a1', toolCallId: 't1', offset: 8880 }])
    expect(execute({ action: 'read', toolCallId: 't1', limit: 100 })).toMatchObject({ nextOffset: 100 })
    expect(execute({ action: 'read', toolCallId: 't1', offset: 9000 })).toMatchObject({ text: 'TS2322', nextOffset: null })
    const hits = execute({ action: 'search', query: '未验证' })
    if (!Array.isArray(hits) || !('offset' in hits[0]!)) throw new Error('缺少定位偏移')
    expect(execute({ action: 'read', messageId: 'a1', offset: hits[0].offset })).toMatchObject({ text: '修改完成，未验证' })
  })
  it('工具筛选用结构化结果，实时追加的工具可用，任务以最近一次成功清单为准', () => {
    const entries = [...records]
    const run = historyTools(() => entries).read_handoff_history.execute
    expect(run({ action: 'tools', toolName: 'RUN_COMMAND', status: 'error' })).toMatchObject([{ toolCallId: 't1' }])
    expect(run({ action: 'tools', status: 'success' })).toEqual([])
    const task = { content: '重跑测试', status: 'pending' }
    const todo = { messageId: 'a2', toolName: 'todowrite', toolCallId: 't2', status: 'success' as const, text: JSON.stringify({ output: [task] }) }
    entries.push(todo, { ...todo, toolCallId: 't3', status: 'error', text: '{"output":[]}' })
    expect(run({ action: 'tasks' })).toMatchObject({ messageId: 'a2', tasks: [task] })
    entries.push({ ...todo, toolCallId: 't4', text: '{"output":[]}' })
    expect(run({ action: 'tasks' })).toMatchObject({ toolCallId: 't4', tasks: [] })
  })
})
