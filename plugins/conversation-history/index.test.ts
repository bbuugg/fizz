// 防止压缩后的证据无法分页找回，或检索工具接受跨会话访问参数（证据源只给当前会话）。
import { describe, expect, it, vi } from 'vitest'
import plugin from './index'

interface Evidence {
  messageId: string
  toolCallId?: string
  text: string
}

/** 工具只从注册表取，直接跑 `execute`（与其它插件测试一样，不经过 AI SDK） */
interface ToolLike {
  execute(input: Record<string, unknown>, options: unknown): Promise<unknown>
}

type PluginContext = Parameters<typeof plugin.apply>[0]
const options = { toolCallId: 'test', messages: [], context: {} }

const history: Evidence[] = [
  { messageId: 'a1', toolCallId: 't1', text: `${'x'.repeat(9000)}TS2322` },
  { messageId: 'a1', text: '修改完成，未验证' }
]

function context(entries: () => readonly Evidence[]): (name: string) => ToolLike {
  const registered = new Map<string, ToolLike>()
  const ctx = {
    inject: vi.fn<PluginContext['inject']>(),
    tools: {
      register: vi.fn((name: string, tool: unknown) => {
        registered.set(name, tool as ToolLike)
      })
    },
    conversation: { evidence: entries }
  }
  ctx.inject.mockImplementation((_deps, cb) => cb(ctx as unknown as PluginContext))
  plugin.apply(ctx as unknown as PluginContext)
  return (name) => {
    const tool = registered.get(name)
    if (!tool) throw new Error(`未注册工具：${name}`)
    return tool
  }
}

describe('会话历史回溯插件', () => {
  it('只注册两个只读工具，且不声明任何设置项', () => {
    const ctx = { inject: vi.fn<PluginContext['inject']>(), tools: { register: vi.fn() } }
    ctx.inject.mockImplementation((_deps, cb) => cb(ctx as unknown as PluginContext))
    plugin.apply(ctx as unknown as PluginContext)
    expect(ctx.inject.mock.calls.map(([deps]) => deps)).toEqual([['conversation', 'tools']])
  })

  it('按字面搜索尾部错误并返回原始来源', async () => {
    const tool = context(() => history)('history_search')
    const matches = (await tool.execute({ query: 'ts2322', limit: 10 }, options)) as {
      messageId: string
      toolCallId?: string
      excerpt: string
    }[]
    expect(matches).toHaveLength(1)
    expect(matches[0]).toMatchObject({ messageId: 'a1', toolCallId: 't1' })
    expect(matches[0]!.excerpt).toContain('TS2322')
  })

  it('按工具 id 分页读取，并拒绝当前历史之外的 id', async () => {
    const tool = context(() => history)('history_read')
    const first = await tool.execute({ messageId: 'a1', toolCallId: 't1', offset: 0, limit: 100 }, options)
    expect(first).toMatchObject({ offset: 0, nextOffset: 100 })
    const missing = await tool.execute({ messageId: 'other-conversation', offset: 0, limit: 100 }, options)
    expect(missing).toHaveProperty('error')
  })

  it('证据源每次现取：本轮新跑完的工具立刻可被检索', async () => {
    const live: Evidence[] = []
    const tool = context(() => live)('history_search')
    expect(await tool.execute({ query: 'TS2322', limit: 10 }, options)).toEqual([])
    live.push(...history)
    expect(await tool.execute({ query: 'TS2322', limit: 10 }, options)).toHaveLength(1)
  })

  it('只用稳定工具调用 id 找回跨轮落盘后的证据', async () => {
    const tool = context(() => history)('history_read')
    const result = await tool.execute({ toolCallId: 't1', offset: 9000, limit: 1000 }, options)
    expect(result).toMatchObject({ messageId: 'a1', toolCallId: 't1', nextOffset: null })
    expect(result).toHaveProperty('text', expect.stringContaining('TS2322'))
    expect(await tool.execute({ offset: 0, limit: 100 }, options)).toHaveProperty('error')
  })
})
