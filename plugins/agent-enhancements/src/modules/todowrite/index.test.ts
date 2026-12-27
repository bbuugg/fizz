/** 防止待办清单的工具名 / schema 字段 / 原样返回语义被改动（界面与提示词都按它约定）。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { asSchema } from 'ai'
import plugin, { TODOWRITE_DESCRIPTION, TODOWRITE_PLANNING_SECTION } from './index'

interface ToolLike {
  description?: string
  inputSchema?: Parameters<typeof asSchema>[0]
  execute(input: { todos: unknown[] }, options: unknown): Promise<unknown>
}

type PluginContext = Parameters<typeof plugin.apply>[0]
const options = { toolCallId: 't', messages: [], context: {} }

function context(config?: Record<string, unknown>): { name: string; tool: ToolLike; promptSection: ReturnType<typeof vi.fn>; opts: Record<string, unknown> } {
  const registered: { name?: string; tool?: ToolLike; opts?: Record<string, unknown> } = {}
  const promptSection = vi.fn()
  const ctx = {
    inject: vi.fn<PluginContext['inject']>(),
    tools: {
      register: vi.fn((name: string, tool: unknown, opts?: unknown) => {
        registered.name = name
        registered.tool = tool as ToolLike
        registered.opts = opts as Record<string, unknown>
      })
    },
    prompt: { section: promptSection }
  }
  ctx.inject.mockImplementation((_deps, cb) => { cb(ctx as unknown as PluginContext); return () => {} })
  plugin.apply(ctx as unknown as PluginContext, config)
  if (!registered.name || !registered.tool) throw new Error('插件没有注册 todowrite')
  return { name: registered.name, tool: registered.tool, promptSection, opts: registered.opts ?? {} }
}

describe('todowrite 插件', () => {
  it('工具名固定为 todowrite，依赖 tools 与 prompt，规划提示词随插件注册', () => {
    const prompt = { section: vi.fn() }
    const ctx = { inject: vi.fn<PluginContext['inject']>(), tools: { register: vi.fn() }, prompt }
    ctx.inject.mockImplementation((_deps, cb) => { cb(ctx as unknown as PluginContext); return () => {} })
    plugin.apply(ctx as unknown as PluginContext)
    expect(ctx.inject.mock.calls.map(([deps]) => deps)).toEqual([['tools', 'prompt']])
    const { name, promptSection } = context()
    expect(name).toBe('todowrite')
    expect(promptSection.mock.calls[0]?.[1]()).toBe(TODOWRITE_PLANNING_SECTION)
    expect(promptSection).toHaveBeenCalledWith('todowrite:planning', expect.any(Function), {
      priority: 5,
      source: 'todowrite'
    })
  })

  it('设置项 planningPrompt 可覆盖默认提示词；留空则不注入提示词段', () => {
    const custom = context({ planningPrompt: '  只在我需要时用 todowrite  ' })
    expect(custom.promptSection.mock.calls[0]?.[1]()).toBe('只在我需要时用 todowrite')
    expect(custom.promptSection).toHaveBeenCalledWith('todowrite:planning', expect.any(Function), {
      priority: 5,
      source: 'todowrite'
    })

    const empty = context({ planningPrompt: '   ' })
    expect(empty.promptSection).not.toHaveBeenCalled()
    // 提示词关掉不影响工具本身
    expect(empty.name).toBe('todowrite')
  })

  it('设置项 toolDescription 可手动改写工具描述；留空回退默认；注册带 pluginId', () => {
    const custom = context({ toolDescription: '  自定义的待办工具说明  ' })
    expect(custom.tool.description).toBe('自定义的待办工具说明')
    expect(custom.opts.pluginId).toBe('agent-enhancements')
    expect(custom.opts.label).toBe('更新待办清单')
    expect(custom.opts.icon).toBe('list')

    const fallback = context({ toolDescription: '   ' })
    expect(fallback.tool.description).toBe(TODOWRITE_DESCRIPTION)
  })

  it('plugin.json 的工具描述默认值与代码常量一致', () => {
    const manifest = JSON.parse(
      readFileSync(new URL('../../../plugin.json', import.meta.url), 'utf8')
    ) as { settings?: Array<{ id?: string; default?: unknown }> }
    const setting = manifest.settings?.find((item) => item.id === 'todowrite.toolDescription')
    // Windows 下源码是 CRLF、JSON 是 LF，按换行归一后逐字一致
    expect(String(setting?.default).replace(/\r\n/g, '\n')).toBe(
      TODOWRITE_DESCRIPTION.replace(/\r\n/g, '\n')
    )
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
