/** 防止待办清单的工具名 / schema 字段 / 原样返回语义被改动（界面与提示词都按它约定）。 */
import { describe, expect, it, vi } from 'vitest'
import { asSchema } from 'ai'
import plugin, { TODOWRITE_DESCRIPTION } from './index'

interface ToolLike {
  description?: string
  inputSchema?: Parameters<typeof asSchema>[0]
  execute(input: { todos: unknown[] }, options: unknown): Promise<unknown>
}

type PluginContext = Parameters<typeof plugin.apply>[0]
const options = { toolCallId: 't', messages: [], context: {} }

function context(): { name: string; tool: ToolLike } {
  const registered: { name?: string; tool?: ToolLike } = {}
  const ctx = {
    inject: vi.fn<PluginContext['inject']>(),
    tools: {
      register: vi.fn((name: string, tool: unknown) => {
        registered.name = name
        registered.tool = tool as ToolLike
      })
    }
  }
  ctx.inject.mockImplementation((_deps, cb) => cb(ctx as unknown as PluginContext))
  plugin.apply(ctx as unknown as PluginContext)
  if (!registered.name || !registered.tool) throw new Error('插件没有注册 todowrite')
  return { name: registered.name, tool: registered.tool }
}

describe('todowrite 插件', () => {
  it('工具名固定为 todowrite，且只依赖 tools', () => {
    const ctx = { inject: vi.fn<PluginContext['inject']>(), tools: { register: vi.fn() } }
    ctx.inject.mockImplementation((_deps, cb) => cb(ctx as unknown as PluginContext))
    plugin.apply(ctx as unknown as PluginContext)
    expect(ctx.inject.mock.calls.map(([deps]) => deps)).toEqual([['tools']])
    expect(context().name).toBe('todowrite')
  })

  it('保留完整行为描述和字符串 schema', async () => {
    const { tool } = context()
    expect(tool.description).toBe(TODOWRITE_DESCRIPTION)
    expect(tool.description).toContain("don't batch completions")
    expect(tool.description).toContain('cancelled')
    const schema = JSON.stringify(await asSchema(tool.inputSchema!).jsonSchema)
    expect(schema).toContain('Priority level of the task: high, medium, low')
    expect(schema).toContain('Brief description of the task')
    expect(schema).toContain('Current status of the task: pending, in_progress, completed, cancelled')
    expect(schema).toContain('The updated todo list')
    expect(schema).not.toContain('"enum"')
    expect(schema).toContain('"priority"')
  })

  it('原样返回整份列表，支持取消及空列表，不改写命令', async () => {
    const { tool } = context()
    const todos = [{ content: ' npm run check -- --flag  ', priority: 'high', status: 'cancelled' }]
    expect(await tool.execute({ todos }, options)).toEqual(todos)
    expect(await tool.execute({ todos: [] }, options)).toEqual([])
  })
})
