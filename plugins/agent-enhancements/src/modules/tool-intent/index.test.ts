// 防止 intent 注入的位置 / 校验回填 / 标题提取 / 提示词段被改坏（工具卡标题全靠它们）。
import { describe, expect, it, vi } from 'vitest'
import { asSchema, jsonSchema } from 'ai'
import plugin, { INTENT_HINT, TOOL_INTENT_FIELD, intentFromInputText, injectIntent } from './index'

type PluginContext = Parameters<typeof plugin.apply>[0]

function context() {
  const ctx = {
    inject: vi.fn<PluginContext['inject']>(),
    prompt: { section: vi.fn() },
    tools: { decorate: vi.fn() },
    hooks: { on: vi.fn() }
  }
  ctx.inject.mockImplementation((_deps, cb) => { cb(ctx as unknown as PluginContext); return () => {} })
  plugin.apply(ctx as unknown as PluginContext)
  return ctx
}

const objectTool = (properties: Record<string, unknown>, required: string[] = []) => ({
  description: 'x',
  inputSchema: jsonSchema({ type: 'object', properties, required } as never),
  execute: async () => 'ok'
})

describe('工具意图插件', () => {
  it('三半按能力各自声明依赖，提示词带一段约定', () => {
    const ctx = context()
    expect(ctx.inject.mock.calls.map(([deps]) => deps)).toEqual([['tools'], ['hooks'], ['prompt']])
    const [id, text, opts] = ctx.prompt.section.mock.calls[0]!
    expect(id).toBe('tool-intent')
    expect(text()).toBe(INTENT_HINT)
    expect(opts).toEqual({ priority: 5 })
  })

  it('把 intent 注入第一位并放进 required；校验后摘掉（工具 / MCP 拿到干净入参）', async () => {
    const tools = await injectIntent({
      write: objectTool({ path: { type: 'string' }, content: { type: 'string' } }, ['path'])
    })
    const schema = tools.write as { inputSchema: Parameters<typeof asSchema>[0] }
    const json = await asSchema(schema.inputSchema).jsonSchema
    expect(Object.keys(json.properties ?? {})[0]).toBe(TOOL_INTENT_FIELD)
    expect(json.required?.[0]).toBe(TOOL_INTENT_FIELD)
    expect(Object.keys(json.properties ?? {})).toEqual([TOOL_INTENT_FIELD, 'path', 'content'])
    const parsed = await asSchema(schema.inputSchema).validate!({
      [TOOL_INTENT_FIELD]: '  修复类型错误  ',
      path: 'a.ts',
      content: 'x'
    })
    expect(parsed).toMatchObject({ success: true })
    expect(parsed.success && parsed.value).toEqual({ path: 'a.ts', content: 'x' })
  })

  it('跳过 todowrite、非对象 schema、根 $ref 与已有同名字段的工具', async () => {
    const todo = { description: 't', execute: async () => [] }
    const refTool = { description: 'r', inputSchema: jsonSchema({ $ref: '#/x' } as never), execute: async () => 1 }
    const ownIntent = objectTool({ [TOOL_INTENT_FIELD]: { type: 'string' }, q: { type: 'string' } })
    const stringTool = { description: 's', inputSchema: jsonSchema({ type: 'string' } as never), execute: async () => 'x' }
    const tools = await injectIntent({ todowrite: todo, ref: refTool, own: ownIntent, str: stringTool })
    expect(tools.todowrite).toBe(todo)
    expect(tools.ref).toBe(refTool)
    expect(tools.own).toBe(ownIntent)
    expect(tools.str).toBe(stringTool)
  })

  it('从半截 JSON 里抠标题；todowrite 不表态；下游标注字段保留', () => {
    expect(intentFromInputText('{"intent":"修复类型错误","path":"a')).toBe('修复类型错误')
    expect(intentFromInputText('{"path":"a')).toBe('')
    const ctx = context()
    const listener = ctx.hooks.on.mock.calls.find(([name]) => name === 'tool:annotate')![1] as (
      info: { toolCallId: string; toolName: string; inputText: string; phase: string },
      next: () => { label?: string } & Record<string, unknown>
    ) => { label?: string } & Record<string, unknown>
    const info = { toolCallId: 't1', toolName: 'write', inputText: '{"intent":"修复类型错误","pa', phase: 'streaming' }
    expect(listener(info, () => ({}))).toEqual({ label: '修复类型错误' })
    // around：下游的字段要留着，本插件只覆盖 label
    expect(listener(info, () => ({ label: '下游', future: 1 }))).toEqual({ label: '修复类型错误', future: 1 })
    expect(listener({ ...info, toolName: 'todowrite' }, () => ({ label: '更新清单' }))).toEqual({ label: '更新清单' })
    expect(listener({ ...info, inputText: '{"pa' }, () => ({}))).toEqual({})
  })
})
