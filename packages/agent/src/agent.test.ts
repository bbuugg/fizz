/**
 * runAgent 在 Pi 执行器上的集成回归：
 * - 失败 / 重试 / 断点续跑与用量；
 * - 压缩事件与预算；
 * - 上下文测量、TPS、步数预算与装配清理。
 *
 * 模型请求走假网关（fetch mock）并经过真实 Pi AgentSession 的步骤调度、工具执行与步骤边界回调；
 * 不访问真实网络。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineTool as tool } from '@fizz/plugin'
import { z } from 'zod'
import type { AgentStreamEvent } from './types'
import type { AiModelConfig } from '@fizz/workspace/model-settings'

const fetchMock = vi.hoisted(() => vi.fn<typeof fetch>())

vi.mock('./resolve-model', () => ({ debugHttpFetch: fetchMock }))

vi.mock('@earendil-works/pi-coding-agent', async importOriginal => {
  const sdk = await importOriginal<typeof import('@earendil-works/pi-coding-agent')>()
  const create = sdk.SettingsManager.inMemory.bind(sdk.SettingsManager)
  vi.spyOn(sdk.SettingsManager, 'inMemory').mockImplementation(settings =>
    create({ ...settings, retry: { ...settings?.retry, baseDelayMs: 1 } }))
  return sdk
})

const {
  buildTurnUsage,
  createTurnGenClock,
  isOutputDelta,
  markTurnOutputDelta,
  runAgent
} = await import('./agent')

type Part = Record<string, unknown>

const sse = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`

/** 把测试里声明的 AI SDK 风格 part 序列转成 OpenAI 兼容 SSE 网关响应。 */
function fakeStream(parts: Part[], opts: { finish?: string; usage?: Record<string, unknown> } = {}): Promise<Response> {
  const finish = opts.finish ?? 'stop'
  const wireFinish = finish === 'tool-calls' ? 'tool_calls' : finish === 'content-filter' ? 'content_filter' : finish
  const usage = opts.usage ?? { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
  const encoder = new TextEncoder()
  const chunks: string[] = []
  let error: Error | undefined
  let toolIndex = 0
  for (const part of parts) {
    if (part.type === 'text-delta') {
      chunks.push(sse({ id: 'chatcmpl-x', model: 'm1', object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { role: 'assistant', content: String(part.text ?? '') }, finish_reason: null }] }))
    } else if (part.type === 'tool-call') {
      chunks.push(sse({ id: 'chatcmpl-x', model: 'm1', object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{
          index: toolIndex++, id: String(part.toolCallId), type: 'function',
          function: { name: String(part.toolName), arguments: JSON.stringify(part.input ?? {}) }
        }] }, finish_reason: null }] }))
    } else if (part.type === 'error') {
      error = part.error instanceof Error ? part.error : new Error(String(part.error))
    }
  }
  if (!error) {
    chunks.push(sse({ id: 'chatcmpl-x', model: 'm1', object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: {}, finish_reason: wireFinish }],
      usage: {
        prompt_tokens: Number(usage.inputTokens ?? 0),
        completion_tokens: Number(usage.outputTokens ?? 0),
        total_tokens: Number(usage.totalTokens ?? Number(usage.inputTokens ?? 0) + Number(usage.outputTokens ?? 0))
      } }))
  }
  let index = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(encoder.encode(chunks[index++]!))
        return
      }
      if (error) {
        controller.error(error)
        return
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    }
  })
  return Promise.resolve(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }))
}

function parseBody(init: RequestInit | undefined): Record<string, unknown> {
  return JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
}

function bodyOf(index: number): Record<string, unknown> {
  return parseBody(fetchMock.mock.calls[index]?.[1] as RequestInit | undefined)
}

function isSummary(init: RequestInit | undefined): boolean {
  return String(init?.body ?? '').includes('context summarization assistant')
}

const UPSTREAM_ERROR = '503 upstream overloaded'
const MID_STREAM_ERROR = '429 rate limit exceeded'

function baseOptions(onEvent: (event: AgentStreamEvent) => void, extra: Record<string, unknown> = {}) {
  return {
    scope: { kind: 'global', id: 'w1', name: 'W' } as const,
    history: [],
    model: {
      kind: 'openai-compatible',
      baseURL: 'https://example.invalid/v1',
      apiKey: 'sk-test',
      models: [],
      model: 'm1'
    } as unknown as AiModelConfig,
    skills: [],
    assemble: () => ({ instructions: 'SYS' }),
    maxRetries: 1,
    onEvent,
    ...extra
  }
}

function withTools(
  onEvent: (event: AgentStreamEvent) => void,
  tools: Record<string, unknown>,
  extra: Record<string, unknown> = {}
) {
  return baseOptions(onEvent, {
    assemble: () => ({
      instructions: 'SYS',
      plugins: [{ plugin: (ctx: { tools: { register: (name: string, t: unknown) => void } }) => {
        for (const [name, t] of Object.entries(tools)) ctx.tools.register(name, t)
      } }]
    }),
    ...extra
  })
}

const echoTool = (execute: (input: unknown) => Promise<unknown> = async () => 'ok') =>
  tool({ description: 'echo', parameters: z.object({}).passthrough(), execute })

type ErrorEvent = Extract<AgentStreamEvent, { type: 'error' }>
const errorEvents = (events: AgentStreamEvent[]): ErrorEvent[] =>
  events.filter((e): e is ErrorEvent => e.type === 'error')

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unexpected network request') }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('runAgent 的压缩与失败处理', () => {
  it('Pi 原生阈值压缩在助手回复后触发，摘要替换旧历史并继续当前任务', async () => {
    const events: AgentStreamEvent[] = []
    fetchMock
      .mockImplementationOnce(async () => fakeStream([{ type: 'text-delta', text: '完成' }], { usage: { inputTokens: 1900, outputTokens: 100, totalTokens: 2000 } }))
      .mockImplementationOnce(async () => fakeStream([{ type: 'text-delta', text: '摘要：已确认需求' }]))
      .mockImplementationOnce(async () => fakeStream([{ type: 'text-delta', text: '继续' }]))
    await runAgent({
      ...baseOptions((event) => events.push(event)),
      contextWindow: 2000,
      history: [
        { id: 'u1', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'old task '.repeat(100) }] },
        { id: 'u2', role: 'user', createdAt: 2, parts: [{ type: 'text', text: 'latest '.repeat(400) }] }
      ]
    })
    expect(events).toContainEqual(expect.objectContaining({ type: 'compaction-end', retainedFrom: 'u2' }))
    expect(fetchMock.mock.calls.filter(([, init]) => isSummary(init as RequestInit | undefined))).toHaveLength(1)
    const summaryRequest = fetchMock.mock.calls.find(([, init]) => isSummary(init as RequestInit | undefined))
    const prompt = String(summaryRequest?.[1]?.body ?? '')
    expect(prompt).toContain('old task')
    expect(prompt).not.toContain('latest')
  })

  it('摘要请求一发出就先推一帧空的 compaction-delta（带 before），界面不必等到第一个字', async () => {
    const order: string[] = []
    fetchMock.mockImplementation(async (_input, init) => {
      if (isSummary(init as RequestInit | undefined)) {
        order.push('request')
        return fakeStream([{ type: 'text-delta', text: '早期摘要' }])
      }
      const body = String(init?.body ?? '')
      if (!body.includes('早期摘要')) {
        return fakeStream([{ type: 'text-delta', text: '完成' }], { usage: { inputTokens: 1900, outputTokens: 100, totalTokens: 2000 } })
      }
      return fakeStream([{ type: 'text-delta', text: '继续' }])
    })
    const events: AgentStreamEvent[] = []
    await runAgent({
      ...baseOptions((event) => { events.push(event); order.push(`event:${event.type}`) }),
      contextWindow: 2000,
      history: [
        { id: 'u1', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'old task '.repeat(100) }] },
        { id: 'u2', role: 'user', createdAt: 2, parts: [{ type: 'text', text: 'latest '.repeat(400) }] }
      ]
    })
    type Delta = Extract<AgentStreamEvent, { type: 'compaction-delta' }>
    const deltas = events.filter((e): e is Delta => e.type === 'compaction-delta')
    expect(deltas[0]?.delta).toBe('')
    expect(deltas[0]?.before).toBeGreaterThan(0)
    expect(deltas.some((d) => d.delta === '早期摘要')).toBe(true)
    const start = order.indexOf('event:compaction-delta')
    expect(start).toBeGreaterThanOrEqual(0)
    expect(start).toBeLessThan(order.indexOf('request'))
  })

  it('摘要流失败时广播 compaction-abort 并保留原上下文', async () => {
    fetchMock.mockImplementation(async (_input, init) => {
      if (isSummary(init as RequestInit | undefined)) {
        return fakeStream([{ type: 'text-delta', text: '半份摘要' }, { type: 'error', error: new Error('network down') }])
      }
      const body = String(init?.body ?? '')
      if (!body.includes('半份摘要')) {
        return fakeStream([{ type: 'text-delta', text: '完成' }], { usage: { inputTokens: 1900, outputTokens: 100, totalTokens: 2000 } })
      }
      return fakeStream([{ type: 'text-delta', text: '继续' }])
    })
    const events: AgentStreamEvent[] = []
    await runAgent({
      ...baseOptions((event) => events.push(event)),
      contextWindow: 2000,
      history: [
        { id: 'u1', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'old task '.repeat(100) }] },
        { id: 'u2', role: 'user', createdAt: 2, parts: [{ type: 'text', text: 'latest '.repeat(400) }] }
      ]
    })
    expect(events.some((e) => e.type === 'compaction-abort')).toBe(true)
    expect(events.some((e) => e.type === 'compaction-end')).toBe(false)
  })

  it('没有东西可压时不发任何压缩事件（也不发空首帧）', async () => {
    fetchMock.mockImplementation(async () => fakeStream([{ type: 'text-delta', text: '完成' }]))
    const events: AgentStreamEvent[] = []
    await runAgent({ ...baseOptions((event) => events.push(event)), contextWindow: 100_000 })
    expect(events.filter((e) => e.type.startsWith('compaction'))).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('getContextWindow 在轮中被改时，下一个步骤边界的 context-usage.size 立即跟着变', async () => {
    let liveWindow = 100_000
    let step = 0
    fetchMock.mockImplementation(async () => {
      step += 1
      if (step === 1) return fakeStream([{ type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: {} }], { finish: 'tool-calls' })
      return fakeStream([{ type: 'text-delta', text: '完成' }])
    })
    const events: AgentStreamEvent[] = []
    await runAgent(withTools((event) => events.push(event), {
      echo: echoTool(async () => { liveWindow = 40_000; return 'ok' })
    }, { contextWindow: 100_000, getContextWindow: () => liveWindow, history: [] }))
    type Usage = Extract<AgentStreamEvent, { type: 'context-usage' }>
    const usage = events.filter((e): e is Usage => e.type === 'context-usage')
    expect(usage.length).toBeGreaterThan(0)
    expect(usage.at(-1)).toMatchObject({ size: 40_000 })
  })

  it('底层 next 不响应取消时仍能停止', async () => {
    const controller = new AbortController()
    fetchMock.mockImplementation(async () => new Response(new ReadableStream({
      start() { queueMicrotask(() => controller.abort()) }
    }), { headers: { 'content-type': 'text/event-stream' } }))
    const result = await runAgent({ ...baseOptions(() => {}), signal: controller.signal })
    expect(result.finishReason).toBe('aborted')
  }, 1500)

  it('抛出的上游 AbortError 也不等于用户取消', async () => {
    fetchMock.mockRejectedValueOnce(Object.assign(new Error('Request aborted'), { name: 'AbortError' }))
      .mockReturnValueOnce(fakeStream([{ type: 'text-delta', text: '恢复' }]))
    expect((await runAgent(baseOptions(() => {}))).finishReason).toBe('done')
  })

  it.each([
    ['length', 'length'],
    ['content-filter', 'content_filter'],
    ['error', 'error'],
    ['aborted', 'aborted']
  ])('上游 %s 不算完成或主动取消', async (name, finishReason) => {
    fetchMock.mockImplementation(async () => fakeStream([{ type: 'text-delta', text: '部分' }], { finish: finishReason }))
    expect((await runAgent(baseOptions(() => {}))).finishReason).toBe('error')
    if (name === 'length' || name === 'content-filter') expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('网关报告非标准 aborted 错误时遵循 Pi 判定，不当作用户取消', async () => {
    fetchMock.mockReturnValueOnce(fakeStream([{ type: 'error', error: new Error('Request aborted by upstream') }]))
      .mockReturnValueOnce(fakeStream([{ type: 'text-delta', text: '恢复' }]))
    expect((await runAgent(baseOptions(() => {}))).finishReason).toBe('error')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each(['stop'])('空白增量 + %s 仍按空响应重试', async (finishReason) => {
    fetchMock.mockImplementation(async () => fakeStream([{ type: 'text-delta', text: ' ' }], { finish: finishReason }))
    expect((await runAgent(baseOptions(() => {}))).finishReason).toBe('error')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('流内已报错且整轮无内容时，只下发一条错误（不再追加「上游返回空响应」）', async () => {
    fetchMock.mockImplementation(async () => fakeStream([{ type: 'error', error: new Error(UPSTREAM_ERROR) }]))
    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event)))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(events.filter((e) => e.type === 'retry')).toHaveLength(1)
    const errors = errorEvents(events)
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toBe(UPSTREAM_ERROR)
    expect(result.finishReason).toBe('error')
    expect(result.error).toBe(UPSTREAM_ERROR)
  })

  it('上游静默回空响应（没有任何 error part）时，仍然只报一条空响应', async () => {
    fetchMock.mockImplementation(async () => fakeStream([]))
    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event)))
    const errors = errorEvents(events)
    expect(errors).toHaveLength(1)
    expect(errors[0]!.message).toContain('empty response')
    expect(result.finishReason).toBe('error')
  })

  it('已经产出过内容 + 尾部流内 error（未执行工具）：按失败处理并允许重试，不报成 done', async () => {
    fetchMock.mockImplementation(async () =>
      fakeStream([
        { type: 'text-delta', text: '你好' },
        { type: 'error', error: new Error(MID_STREAM_ERROR) }
      ])
    )
    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event)))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(events.filter((e) => e.type === 'retry')).toHaveLength(1)
    expect(result.finishReason).toBe('error')
    expect(result.error).toBe(MID_STREAM_ERROR)
    const errors = errorEvents(events)
    expect(errors.length).toBeLessThanOrEqual(2)
    expect(errors.every((e) => e.message === MID_STREAM_ERROR)).toBe(true)
  })

  it('首个请求失败不建立可续跑断点：retry 不带 resume', async () => {
    let attempt = 0
    fetchMock.mockImplementation(async () => {
      attempt += 1
      return attempt <= 2
        ? fakeStream([{ type: 'text-delta', text: `第 ${attempt} 次半截` }, { type: 'error', error: new Error(MID_STREAM_ERROR) }])
        : fakeStream([{ type: 'text-delta', text: '完成' }])
    })
    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event)))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const retry = events.find((event) => event.type === 'retry')
    expect(retry).toMatchObject({ attempt: 1 })
    expect(retry).not.toHaveProperty('resume')
    expect(result.finishReason).toBe('error')
  })

  it('执行过工具后下一步请求失败：从检查点续跑，工具只执行一次且不重复副作用', async () => {
    const execute = vi.fn(async () => 'ok')
    let modelCall = 0
    fetchMock.mockImplementation(async () => {
      modelCall += 1
      if (modelCall === 1) {
        return fakeStream([{ type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: { path: 'a.ts' } }], { finish: 'tool-calls' })
      }
      if (modelCall === 2) return fakeStream([{ type: 'error', error: new Error(MID_STREAM_ERROR) }])
      return fakeStream([{ type: 'text-delta', text: '继续写' }])
    })
    const events: AgentStreamEvent[] = []
    const result = await runAgent(withTools((event) => events.push(event), { echo: echoTool(execute) }))
    expect(result.finishReason).toBe('done')
    expect(execute).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(events.find((e) => e.type === 'retry')).toMatchObject({ attempt: 1, resume: true })
    const resumed = bodyOf(2) as { messages: Array<{ role: string }> }
    expect(resumed.messages.some((m) => m.role === 'tool')).toBe(true)
    const streamed = events
      .filter((e): e is Extract<AgentStreamEvent, { type: 'text-delta' }> => e.type === 'text-delta')
      .map((e) => e.delta).join('')
    expect(streamed).toContain('继续写')
  })

  it('续跑中产出过内容后再失败：次数清零重计，而不是直接耗尽', async () => {
    const execute = vi.fn(async () => 'ok')
    let modelCall = 0
    fetchMock.mockImplementation(async () => {
      modelCall += 1
      if (modelCall === 1) return fakeStream([{ type: 'text-delta', text: '开头' }, { type: 'error', error: new Error(MID_STREAM_ERROR) }])
      if (modelCall === 2) return fakeStream([{ type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: {} }], { finish: 'tool-calls' })
      if (modelCall === 3) return fakeStream([{ type: 'text-delta', text: '这一步也吐了字' }, { type: 'error', error: new Error(MID_STREAM_ERROR) }])
      return fakeStream([{ type: 'text-delta', text: '写完了' }])
    })
    const events: AgentStreamEvent[] = []
    const result = await runAgent(withTools((event) => events.push(event), { echo: echoTool(execute) }))
    expect(fetchMock).toHaveBeenCalledTimes(4)
    const retries = events.filter((e): e is Extract<AgentStreamEvent, { type: 'retry' }> => e.type === 'retry')
    expect(retries).toHaveLength(2)
    expect(retries[0]).toMatchObject({ attempt: 1 })
    expect(retries[1]).toMatchObject({ attempt: 1, resume: true })
    expect(result.finishReason).toBe('done')
  })
})

describe('内置历史 MCP', () => {
  it.each([true, false])('不依赖插件加载器，按开关注册并能找回本轮工具输出（%s）', async historyMcp => {
    fetchMock.mockReset()
    fetchMock.mockReturnValueOnce(
      fakeStream([{ type: 'tool-call', toolCallId: 'fresh', toolName: 'read_handoff_history', input: { action: 'search', query: '压缩之前', limit: 1 } }], { finish: 'tool-calls' })
    ).mockReturnValueOnce(fakeStream([{ type: 'text-delta', text: 'done' }]))
    await runAgent({ ...baseOptions(() => {}), historyMcp, evidenceHistory: [
      { id: 'prior', role: 'user', parts: [{ type: 'text', text: '压缩之前' }], createdAt: 1 }
    ] })
    const tools = (bodyOf(0).tools ?? []) as Array<{ function?: { name?: string }; name?: string }>
    const names = tools.map((t) => t.function?.name ?? t.name)
    if (!historyMcp) {
      expect(names).not.toContain('read_handoff_history')
      return
    }
    expect(names).not.toContain('history_search')
    expect(names).not.toContain('history_read')
    expect(names).toContain('read_handoff_history')
    const second = JSON.stringify(bodyOf(1).messages)
    expect(second).toContain('prior')
  })
})

describe('上下文圆环 · 收尾回归', () => {
  it('自定义 profile 也装配 todowrite，而不是只在文件工具 profile 中出现', async () => {
    fetchMock.mockImplementation(async (_input, init) => {
      const tools = (parseBody(init as RequestInit).tools ?? []) as Array<{ function?: { name?: string }; name?: string }>
      expect(tools.map((t) => t.function?.name ?? t.name)).toContain('todowrite')
      return fakeStream([{ type: 'text-delta', text: 'done' }])
    })
    await runAgent(baseOptions(() => {}))
  })

  it('再次发送时沿用上轮匹配的测量，只增加新消息而不切回偏小的全量估算', async () => {
    fetchMock.mockImplementation(async () => fakeStream([{ type: 'text-delta', text: 'done' }],
      { usage: { inputTokens: 50000, outputTokens: 20, totalTokens: 50020 } }))
    const first = await runAgent(baseOptions(() => {}))
    const events: AgentStreamEvent[] = []
    await runAgent({ ...baseOptions((event) => events.push(event)), history: [
      { id: 'a', role: 'assistant', createdAt: 1, parts: [{ type: 'text', text: 'done' }], usage: first.usage },
      { id: 'u', role: 'user', createdAt: 2, parts: [{ type: 'text', text: '继续' }] }
    ] })
    const usage = events.find((event) => event.type === 'context-usage')
    expect(usage).toMatchObject({ used: 50022 })
  })

  it('最后一步完整 usage 不丢工具结果或骤降到输出量', async () => {
    let step = 0
    fetchMock.mockImplementation(async () => {
      step += 1
      if (step === 1) return fakeStream([{ type: 'tool-call', toolCallId: 'c', toolName: 'read', input: {} }], { finish: 'tool-calls' })
      return fakeStream([{ type: 'text-delta', text: 'done' }], { usage: { inputTokens: 10000, outputTokens: 20, totalTokens: 10020 } })
    })
    const events: AgentStreamEvent[] = []
    const result = await runAgent(withTools((event) => events.push(event), {
      read: echoTool(async () => '中'.repeat(4000))
    }))
    expect(result.usage?.contextTokens).toBeGreaterThanOrEqual(4000)
    expect(result.usage?.contextTokens).toBe(10020)
    const finish = events.findLast((event) => event.type === 'finish')
    if (finish?.type !== 'finish') throw new Error('missing finish')
    expect(finish.usage?.contextTokens).toBe(result.usage?.contextTokens)
  })

  it('最后一步缺输入 usage 时不骤降到输出量', async () => {
    let step = 0
    fetchMock.mockImplementation(async () => {
      step += 1
      if (step === 1) return fakeStream([{ type: 'tool-call', toolCallId: 'c', toolName: 'read', input: {} }], { finish: 'tool-calls' })
      return fakeStream([{ type: 'text-delta', text: 'done' }], { usage: { outputTokens: 20 } })
    })
    const events: AgentStreamEvent[] = []
    const result = await runAgent(withTools((event) => events.push(event), {
      read: echoTool(async () => '中'.repeat(4000))
    }))
    expect(result.usage?.contextTokens).toBeGreaterThanOrEqual(4000)
  })
})

describe('TurnUsage.tps · 端到端', () => {
  it('工具执行的 30 秒空窗不计入 TPS 分母，整轮耗时仍按墙钟报', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    let step = 0
    fetchMock.mockImplementation(async () => {
      step += 1
      if (step === 1) return fakeStream([
        { type: 'text-delta', text: 'a' },
        { type: 'text-delta', text: 'b' },
        { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: {} }
      ], { finish: 'tool-calls', usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 } })
      return fakeStream([{ type: 'text-delta', text: 'c' }],
        { usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 } })
    })
    const times = [0, 100, 200, 30_200, 30_300]
    let seen = 0
    const events: AgentStreamEvent[] = []
    try {
      const result = await runAgent(withTools((event) => {
        events.push(event)
        seen += 1
        if (times[seen] !== undefined) vi.setSystemTime(times[seen] as number)
      }, {
        echo: echoTool(async () => {
          vi.setSystemTime(30_200)
          return 'ok'
        })
      }))
      expect(result.usage?.tps).toBeGreaterThan(50)
      expect(result.usage?.durationMs).toBeGreaterThanOrEqual(30_000)
      expect(events.filter((e) => e.type === 'text-delta')).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('isOutputDelta · 只认模型自己生成的增量', () => {
  const cases: [string, AgentStreamEvent, boolean][] = [
    ['正文增量', { type: 'text-delta', delta: 'a' }, true],
    ['空占位帧（正文）', { type: 'text-delta', delta: '' }, false],
    ['思考增量', { type: 'reasoning-delta', delta: '嗯' }, true],
    ['工具入参增量', { type: 'tool-call-delta', toolCallId: 't1', inputTextDelta: '{' }, true],
    ['工具入参开始帧', { type: 'tool-call-delta', toolCallId: 't1', inputTextDelta: '' }, false],
    ['完整工具调用', { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: {} }, true],
    ['工具输出增量', { type: 'tool-output-delta', toolCallId: 't1', stream: 'stdout', delta: 'ok' }, false],
    ['工具结果', { type: 'tool-result', toolCallId: 't1', toolName: 'echo', output: 'ok' }, false],
    ['子智能体事件', { type: 'subagent-event', toolCallId: 't1', event: { type: 'text-delta', delta: '子' } }, false],
    ['收尾帧', { type: 'finish', finishReason: 'stop' }, false]
  ]
  for (const [name, event, want] of cases) {
    it(`${name} → ${want}`, () => {
      expect(isOutputDelta(event)).toBe(want)
    })
  }
})

describe('buildTurnUsage · TPS', () => {
  it('outputTokens ÷ 生成窗口秒数（保留 1 位小数）', () => {
    const usage = buildTurnUsage({ inputTokens: 100, outputTokens: 20, totalTokens: 120 }, 0, 2_000)
    expect(usage.tps).toBe(10)
    expect(usage.durationMs).toBeGreaterThan(0)
  })

  it('一个间隔都没采到时退回整轮耗时，不除零也不出天文数字', () => {
    vi.useFakeTimers()
    vi.setSystemTime(5_000)
    try {
      const usage = buildTurnUsage({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }, 0, 0)
      expect(usage.tps).toBe(1)
      expect(Number.isFinite(usage.tps)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('markTurnOutputDelta · 生成窗口', () => {
  it('首帧只记时刻（TTFT 不进分母），之后按相邻间隔累计', () => {
    const clock = createTurnGenClock()
    markTurnOutputDelta(clock, 1_000)
    markTurnOutputDelta(clock, 1_100)
    markTurnOutputDelta(clock, 1_260)
    expect(clock.genMs).toBe(260)
  })

  it('空窗（> 1s）整段丢弃，且不影响前后的累计', () => {
    const clock = createTurnGenClock()
    markTurnOutputDelta(clock, 1_000)
    markTurnOutputDelta(clock, 1_100)
    markTurnOutputDelta(clock, 31_100)
    markTurnOutputDelta(clock, 31_180)
    expect(clock.genMs).toBe(180)
  })

  it('时钟回拨 / 同一毫秒两帧不累加，也不会变成负数', () => {
    const clock = createTurnGenClock()
    markTurnOutputDelta(clock, 1_000)
    markTurnOutputDelta(clock, 1_000)
    markTurnOutputDelta(clock, 900)
    expect(clock.genMs).toBe(0)
  })
})

describe('runAgent 的步数预算', () => {
  it('用满步数预算时最后一步禁工具 → 报 stopReason: max-steps（不是静默 done）', async () => {
    let step = 0
    fetchMock.mockImplementation(async (_input, init) => {
      const body = parseBody(init as RequestInit)
      step += 1
      if (!(body.tools as unknown[] | undefined)?.length) return fakeStream([{ type: 'text-delta', text: '收尾' }])
      return fakeStream([{ type: 'tool-call', toolCallId: `t${step}`, toolName: 'echo', input: {} }], { finish: 'tool-calls' })
    })
    const events: AgentStreamEvent[] = []
    const result = await runAgent(withTools((event) => events.push(event), {
      echo: echoTool(async () => 'ok')
    }, { maxSteps: 2 }))
    const finish = events.find((e): e is Extract<AgentStreamEvent, { type: 'finish' }> => e.type === 'finish')
    expect(finish).toMatchObject({ finishReason: 'done', stopReason: 'max-steps', steps: 2 })
    expect(result).toMatchObject({ finishReason: 'done', stopReason: 'max-steps', steps: 2 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(bodyOf(1).tools ?? []).toEqual([])
  })

  it('步数没到预算就自然收尾 → 不带 stopReason', async () => {
    fetchMock.mockImplementation(async () => fakeStream([{ type: 'text-delta', text: '做完了' }]))
    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event), { maxSteps: 2 }))
    const finish = events.find((e): e is Extract<AgentStreamEvent, { type: 'finish' }> => e.type === 'finish')
    expect(finish?.stopReason).toBeUndefined()
    expect(result.stopReason).toBeUndefined()
  })
})

describe('装配失败时的 context 清理', () => {
  it('mountAssembly 抛错时插件仍被卸载，错误照常冒出去', async () => {
    let disposed = false
    await expect(
      runAgent({
        ...baseOptions(() => {}),
        assemble: () => ({
          instructions: 'SYS',
          plugins: [{ plugin: () => () => { disposed = true } }],
          filterTools: () => {
            throw new Error('装配失败')
          }
        })
      })
    ).rejects.toThrow('装配失败')
    expect(disposed).toBe(true)
  })
})

/** 防回归：插话方向由用户和 Pi 原生 steer 决定，宿主不再追加「必须继续原任务」指令。 */
describe('Pi 原生插话内容', () => {
  it('将用户改向原话交给 Pi steer，仅在投递后广播消息', async () => {
    const text = '停止原任务，改为总结当前结果。'
    const followup = { id: 'steer-native', role: 'user' as const, createdAt: 2,
      parts: [{ type: 'text' as const, text }] }
    const pollSteer = vi.fn().mockResolvedValueOnce(followup).mockResolvedValue(null)
    fetchMock.mockResolvedValueOnce(await fakeStream([{ type: 'text-delta', text: '原任务进行中' }]))
      .mockResolvedValueOnce(await fakeStream([{ type: 'text-delta', text: '当前结果总结' }]))
    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions(event => events.push(event), {
      history: [{ id: 'original', role: 'user', createdAt: 1, parts: [{ type: 'text', text: '原任务' }] }],
      maxSteps: 4, pollSteer
    }))
    expect(result.finishReason).toBe('done')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const body = bodyOf(1) as { messages: Array<{ role: string; content: string | Array<{ type: string; text?: string }> }> }
    const injected = body.messages.filter(message => message.role === 'user').at(-1)!
    const actual = typeof injected.content === 'string' ? injected.content
      : injected.content.filter(part => part.type === 'text').map(part => part.text).join('\n')
    expect(actual).toBe(text)
    expect(events.filter(event => event.type === 'user-injected')).toEqual([{ type: 'user-injected', message: followup }])
  })
})

describe('子智能体看门狗 · 重试心跳', () => {
  it('子智能体连续重试期间由 request-start / retry 刷新看门狗，超过空闲阈值也不中止', async () => {
    vi.useFakeTimers()
    try {
      let call = 0
      fetchMock.mockImplementation(async () => {
        call += 1
        if (call === 1) {
          return fakeStream([
            { type: 'tool-call', toolCallId: 'p1', toolName: 'agent-explorer', input: { task: '查入口' } }
          ], { finish: 'tool-calls' })
        }
        if (call >= 2 && call <= 4) {
          // 每次失败请求都卡在阔值以内，但连续重试总时长（240ms）超过 100ms 看门狗
          return new Promise<Response>((resolve) => {
            setTimeout(() => resolve(fakeStream([
              { type: 'error', error: new Error(UPSTREAM_ERROR) }
            ])), 80)
          })
        }
        if (call === 5) return fakeStream([{ type: 'text-delta', text: '子结论' }])
        return fakeStream([{ type: 'text-delta', text: '父结论' }])
      })
      const events: AgentStreamEvent[] = []
      const pending = runAgent(baseOptions((event) => events.push(event), {
        subagentIdleTimeoutMs: 100,
        assemble: () => ({
          instructions: 'SYS',
          capabilities: { subagents: { ids: ['explorer'], maxRetries: 5 } }
        })
      }))
      await vi.advanceTimersByTimeAsync(1000)
      const result = await pending
      expect(result.finishReason).toBe('done')
      expect(call).toBe(6)
      const nested = events.flatMap((event) =>
        event.type === 'subagent-event' ? [event.event] : []
      )
      expect(nested.filter((event) => event.type === 'request-start').length).toBeGreaterThanOrEqual(4)
      expect(nested.filter((event) => event.type === 'retry')).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })
})
