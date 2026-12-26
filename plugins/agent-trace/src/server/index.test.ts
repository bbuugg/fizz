/** 防回归：上下文洞察插件通过通用 ctx.trace / ctx.sessions 服务接线，不依赖宿主按 id 特判。 */
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import { sanitizeTraceData } from '@fizz/plugin'
import { readPluginManifest } from '@fizz/plugin/loader'
import plugin from './index'

type SanitizeFn = (value: unknown, mode?: 'metrics' | 'redacted' | 'detailed') => unknown

function makeCtx(config: Record<string, unknown> = {}, sanitizeImpl?: SanitizeFn) {
  const handlers = new Map<string, (payload: any) => unknown>()
  let traceListener: ((batch: any) => Promise<void>) | undefined
  let traceMode: string | undefined
  const rpcNames: string[] = []
  const mockSessions = {
    listWorkspaces: vi.fn(async () => [{ id: 'w1', name: 'W1', path: '/w1' }]),
    listConversations: vi.fn(async () => [
      { id: 'c1', title: '测试会话', workspaceId: 'w1', createdAt: Date.now() - 1000, updatedAt: Date.now(), messageCount: 2 }
    ]),
    getConversation: vi.fn(async (id: string) =>
      id === 'missing' ? undefined : {
        id: 'c1', title: '测试会话', workspaceId: 'w1', createdAt: 1, updatedAt: 2,
        messages: [{ id: 'm1', role: 'assistant', createdAt: 1, usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
          parts: [{ type: 'text', text: 'api_key=secret123' }, { type: 'tool-call', toolCallId: 't1', toolName: 'read', input: { path: 'a.ts' } }] }]
      }
    ),
    listMessageFacts: vi.fn(async () => [])
  }
  const ctx = {
    inject: (_deps: string[], fn: (ctx: any) => unknown) => fn(ctx),
    storage: { resolve: (path: string) => `/tmp/fizz-agent-trace-test-${path}` },
    trace: {
      subscribe: (listener: (batch: any) => Promise<void>, mode?: string) => { traceListener = listener; traceMode = mode },
      sanitize: (value: unknown, mode?: 'metrics' | 'redacted' | 'detailed') => {
        if (sanitizeImpl) return sanitizeImpl(value, mode)
        // 与宿主清洗器行为一致的最小测试替身：metrics 模式把内容键替换掉
        const modeResolved = mode ?? 'metrics'
        if (modeResolved !== 'metrics') return value
        const walk = (v: unknown): unknown => {
          if (Array.isArray(v)) return v.map(walk)
          if (v && typeof v === 'object') {
            return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, val]) =>
              ['input', 'output', 'text', 'message', 'title'].includes(k) ? [k, '[NOT CAPTURED]'] : [k, walk(val)]
            ))
          }
          return v
        }
        return walk(value)
      }
    },
    sessions: mockSessions,
    rpc: { handle: (name: string, fn: (payload: any) => unknown) => { handlers.set(name, fn); rpcNames.push(name) } }
  }
  plugin.apply(ctx as any, config)
  return { handlers, rpcNames, mockSessions, getTraceListener: () => traceListener, getTraceMode: () => traceMode }
}

describe('agent-trace / 上下文洞察 registration', () => {
  it('plugin.json 使用通用 eager 声明并静态声明全部设置项', async () => {
    const dir = fileURLToPath(new URL('../../', import.meta.url))
    const { manifest } = await readPluginManifest(dir)
    expect(manifest.id).toBe('agent-trace')
    expect(manifest.name).toBe('上下文洞察')
    expect(manifest.eager).toBe(true)
    expect(manifest.settings?.map((item) => item.id)).toEqual(['capture', 'retentionDays', 'maxMiB', 'currency', 'priceRules'])
  })

  it('订阅 ctx.trace 而非专用 hook，注册 dashboard / conversationDetail 及追踪 RPC', () => {
    const h = makeCtx()
    expect(h.getTraceListener()).toBeTypeOf('function')
    expect(h.getTraceMode()).toBe('metrics')
    expect(h.rpcNames).toEqual(['dashboard', 'conversationDetail', 'list', 'detail', 'clear'])
    expect(h.mockSessions.listWorkspaces).not.toHaveBeenCalled()
  })

  it('会话详情走 ctx.sessions.getConversation 并按 metrics 档位清洗正文，拒绝无效 ID', async () => {
    const h = makeCtx({ capture: 'metrics' })
    expect(h.getTraceMode()).toBe('metrics')
    await expect(h.handlers.get('conversationDetail')!({ id: 'missing' })).rejects.toThrow('会话不存在')
    await expect(h.handlers.get('conversationDetail')!({ id: 123 })).rejects.toThrow('无效会话 ID')
    expect(() => h.handlers.get('detail')!({ id: 1 })).toThrow('无效追踪 ID')
    await expect(h.handlers.get('clear')!({})).rejects.toThrow('请确认')

    const detail = await h.handlers.get('conversationDetail')!({ id: 'c1' }) as any
    expect(detail.title).toBe('[NOT CAPTURED]')
    expect(detail.messages[0].usage).toEqual({ inputTokens: 100, outputTokens: 20, totalTokens: 120 })
    expect(detail.messages[0].parts[0].text).toBe('[NOT CAPTURED]')
    expect(h.mockSessions.getConversation).toHaveBeenCalledWith('c1')
  })

  it('长会话会话详情逐项清洗，不被节点预算截成字符串（防前端 parts.map 崩溃）', async () => {
    const h = makeCtx({ capture: 'metrics' }, (value, mode) => sanitizeTraceData(value, mode ?? 'metrics'))
    const big = {
      id: 'c-big', title: '长会话', workspaceId: 'w1', createdAt: 1, updatedAt: 2,
      messages: Array.from({ length: 120 }, (_, i) => ({
        id: `m${i}`, role: i % 2 === 0 ? 'user' : 'assistant', createdAt: i,
        usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 },
        parts: [
          { type: 'text', text: 'hello '.repeat(20) },
          { type: 'tool-call', toolCallId: `t${i}`, toolName: 'read', input: { path: `f${i}.ts`, nested: { deep: { a: 1, b: 2 } } }, output: 'ok' },
          { type: 'text', text: 'second' },
          { type: 'text', text: 'third' },
          { type: 'text', text: 'fourth' },
          { type: 'text', text: 'fifth' }
        ]
      }))
    }
    h.mockSessions.getConversation.mockResolvedValueOnce(big)
    const detail = await h.handlers.get('conversationDetail')!({ id: 'c-big' }) as any
    expect(detail.title).toBe('[NOT CAPTURED]')
    expect(Array.isArray(detail.messages)).toBe(true)
    expect(detail.messages).toHaveLength(100)
    for (const message of detail.messages) {
      expect(Array.isArray(message.parts)).toBe(true)
      expect(message.parts).toHaveLength(6)
    }
    expect(detail.messages[0].parts[0].text).toBe('[NOT CAPTURED]')
    expect(Array.isArray(detail.traces)).toBe(true)
  })

  it('dashboard RPC 调用通用 ctx.sessions 聚合返回洞察结构', async () => {
    const h = makeCtx()
    const data = await h.handlers.get('dashboard')!({}) as any
    expect(h.mockSessions.listConversations).toHaveBeenCalled()
    expect(h.mockSessions.listMessageFacts).toHaveBeenCalled()
    expect(data.kpis).toBeDefined()
    expect(data.conversations).toHaveLength(1)
    expect(data.conversations[0].title).toBe('测试会话')
  })
})
