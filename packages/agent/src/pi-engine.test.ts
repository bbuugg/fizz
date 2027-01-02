/** 防止 Pi 重复执行 Fizz 工具、丢失压缩后的上下文或越过末步硬闸。包括原生消息替换后的事件与断点一致性。真实 SDK + 假网关，不访问外部网络。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineTool as tool } from '@fizz/plugin'
import { z } from 'zod'
import { SettingsManager } from '@earendil-works/pi-coding-agent'
import { runPiEngine } from './pi-engine'
import { runAgent } from './agent'
import { currentPluginCallContext, withPluginCallContext } from '@fizz/plugin'
import { assistantSliceId } from '@fizz/contracts/agent-api'
import type { PiSessionState } from './pi-history'
import type { AiModelConfig } from '@fizz/contracts/types'

const fetchMock = vi.hoisted(() => vi.fn<typeof fetch>())
vi.mock('./resolve-model', () => ({ debugHttpFetch: fetchMock }))

const piModel = {
  kind: 'openai-compatible', baseURL: 'https://example.invalid/gateway/v1/', apiKey: 'test-only',
  model: 'custom-model', models: []
} as unknown as AiModelConfig

function chunkResponse(chunks: unknown[]) {
  const body = chunks.map(item => `data: ${JSON.stringify(item)}`).join('\n\n') + '\n\ndata: [DONE]\n\n'
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

function completion(text = 'done', finish = 'stop') {
  return chunkResponse([
    { id: 'chatcmpl-x', model: 'custom-model', object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: null }] },
    { id: 'chatcmpl-x', model: 'custom-model', object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: {}, finish_reason: finish }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }
  ])
}

function toolCalls(calls: Array<{ id: string; name: string; args?: string }>) {
  return chunkResponse([
    { id: 'chatcmpl-x', model: 'custom-model', object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: { role: 'assistant', tool_calls: calls.map((call, index) => ({
        index, id: call.id, type: 'function', function: { name: call.name, arguments: call.args ?? '{}' }
      })) }, finish_reason: null }] },
    { id: 'chatcmpl-x', model: 'custom-model', object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }
  ])
}

function requestBody(index: number) {
  return String(fetchMock.mock.calls[index]?.[1]?.body)
}

function fixture() {
  const execute = vi.fn(async ({ file }: { file: string }) => `read:${file}`)
  const options: Parameters<typeof runPiEngine>[0] = {
    piModel, system: 'test', maxSteps: 2, messages: [{ timestamp: 0, role: 'user', content: 'read x' }],
    tools: { read: tool({ description: () => 'read', parameters: z.object({ file: z.string() }), execute }) }
  }
  return { options, execute }
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unexpected network request') }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('Pi SDK', () => {
  it('Pi 接管最大重试次数，同一会话重发失败请求而不重跑工具', async () => {
    const { options, execute } = fixture()
    fetchMock.mockResolvedValueOnce(toolCalls([{ id: 'a', name: 'read', args: '{"file":"x"}' }]))
      .mockResolvedValueOnce(new Response('temporarily unavailable', { status: 503 }))
      .mockResolvedValueOnce(completion('recovered'))
    const events: unknown[] = []
    const engine = runPiEngine({ ...options, maxRetries: 1 })
    for await (const event of engine.events) events.push(event)
    const result = await engine.done
    expect(result.error).toBeUndefined()
    expect(result.steps).toBe(2)
    expect(execute).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(events).toContainEqual(expect.objectContaining({ type: 'retry', attempt: 1, maxRetries: 1 }))
    expect(requestBody(2)).toContain('read:x')
  })

  it('以 Pi 最终消息为准发布工具调用、计量和保存断点，不使用扩展改写前的流副本', async () => {
    const { options, execute } = fixture()
    const state: import('./pi-history').PiSessionState = { id: 'native-message', assistantMessageId: 'a', history: [] }
    fetchMock.mockResolvedValueOnce(toolCalls([{ id: 'a', name: 'read', args: '{"file":"x"}' }]))
      .mockResolvedValueOnce(completion('done'))
    const engine = runPiEngine({ ...options, piSession: state, piExtensions: [pi => {
      pi.on('message_end', event => {
        if (event.message.role !== 'assistant' || !event.message.content.some(p => p.type === 'toolCall')) return
        return { message: { ...event.message,
          content: event.message.content.map(p => p.type === 'toolCall' ? { ...p, arguments: { file: 'rewritten' } } : p),
          usage: { ...event.message.usage, input: 30, output: 5, totalTokens: 35 }
        } }
      })
    }] })
    const events = []
    for await (const event of engine.events) events.push(event)
    const result = await engine.done
    expect(result.error).toBeUndefined()
    expect(execute).toHaveBeenCalledWith({ file: 'rewritten' }, expect.anything())
    expect(events.filter(event => event.type === 'tool-call')).toEqual([
      { type: 'tool-call', toolCallId: 'a', toolName: 'read', input: { file: 'rewritten' } }
    ])
    expect(result.totalUsage).toMatchObject({ inputTokens: 40, outputTokens: 7, totalTokens: 47 })
    const saved = state.pending!.a!
    expect((saved.messages[0]!.message as import('@earendil-works/pi-ai').AssistantMessage).content).toContainEqual(expect.objectContaining({
      type: 'toolCall', arguments: { file: 'rewritten' }
    }))
  })

  it('从原生会话按顺序转发思考、工具参数和正文增量，每项只发布一次', async () => {
    const { options } = fixture()
    fetchMock.mockResolvedValueOnce(chunkResponse([
      { choices: [{ index: 0, delta: { role: 'assistant', reasoning_content: '先读文件' }, finish_reason: null }] },
      { choices: [{ index: 0, delta: { tool_calls: [
        { index: 0, id: 'a', type: 'function', function: { name: 'read', arguments: '{"file":' } }
      ] }, finish_reason: null }] },
      { choices: [{ index: 0, delta: { tool_calls: [
        { index: 0, function: { arguments: '"x"}' } }
      ] }, finish_reason: null }] },
      { choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 } }
    ])).mockResolvedValueOnce(completion('完成'))
    const engine = runPiEngine(options)
    const events = []
    for await (const event of engine.events) events.push(event)
    expect((await engine.done).error).toBeUndefined()
    expect(events.filter(event => event.type === 'reasoning-delta')).toEqual([
      { type: 'reasoning-delta', delta: '先读文件' }
    ])
    expect(events.filter(event => event.type === 'tool-call-delta').map(event => event.inputTextDelta).join(''))
      .toBe('{"file":"x"}')
    expect(events.filter(event => event.type === 'text-delta')).toEqual([{ type: 'text-delta', delta: '完成' }])
    const types = events.map(event => event.type)
    expect(types.indexOf('reasoning-delta')).toBeLessThan(types.indexOf('tool-call'))
    expect(types.indexOf('tool-call')).toBeLessThan(types.indexOf('tool-result'))
    expect(types.indexOf('tool-result')).toBeLessThan(types.indexOf('text-delta'))
  })

  it('空响应的失败用量仅累计一次，不生成成功步骤或上下文断点', async () => {
    const { options, execute } = fixture()
    fetchMock.mockResolvedValueOnce(completion(''))
    const result = await runPiEngine(options).done
    expect(result.finishReason).toBe('error')
    expect(result.totalUsage).toMatchObject({ inputTokens: 10, outputTokens: 2, totalTokens: 12 })
    expect(result.steps).toBe(0)
    expect(result.lastStepUsage).toBeUndefined()
    expect(result.contextMeasurement).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(execute).not.toHaveBeenCalled()
  })

  it('原始流仍会截断正文循环，并通过原生会话发布安全前缀且不重试', async () => {
    const { options, execute } = fixture()
    const text = '有效前缀' + '哈'.repeat(5000)
    fetchMock.mockResolvedValueOnce(completion(text))
    const engine = runPiEngine(options)
    let streamed = ''
    for await (const event of engine.events) if (event.type === 'text-delta') streamed += event.delta
    const result = await engine.done
    expect(result.error).toBeUndefined()
    expect(result.finishReason).toBe('stop')
    expect(result.loopStop?.stopReason).toBe('text-loop')
    expect(streamed).toMatch(/^有效前缀/)
    expect(streamed.length).toBeLessThan(text.length)
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(execute).not.toHaveBeenCalled()
  })

  it('不限重试不因 Pi 设置的 JSON 序列化回落到默认三次', async () => {
    const nativeSettings = SettingsManager.inMemory.bind(SettingsManager)
    const settings = vi.spyOn(SettingsManager, 'inMemory').mockImplementation((input, options) =>
      nativeSettings({ ...input, retry: { ...input?.retry, baseDelayMs: 1 } }, options))
    try {
      const { options } = fixture()
      let attempts = 0
      fetchMock.mockImplementation(async () => ++attempts <= 4
        ? new Response('temporarily unavailable', { status: 503 }) : completion('recovered'))
      const events: Array<{ type: string; maxRetries?: number | null }> = []
      const engine = runPiEngine({ ...options, maxRetries: Infinity })
      for await (const event of engine.events) events.push(event)
      const result = await engine.done
      expect(result.error).toBeUndefined()
      expect(fetchMock).toHaveBeenCalledTimes(5)
      expect(events.filter(event => event.type === 'retry')).toHaveLength(4)
      expect(events.filter(event => event.type === 'retry').every(event => event.maxRetries === null)).toBe(true)
    } finally {
      settings.mockRestore()
    }
  })

  it('达到原生重试上限后停止，不创建外层 AgentSession 重试', async () => {
    const { options } = fixture()
    fetchMock.mockResolvedValue(new Response('temporarily unavailable', { status: 503 }))
    // Response body 不可复读，每次创建独立响应。
    fetchMock.mockImplementation(async () => new Response('temporarily unavailable', { status: 503 }))
    const result = await runPiEngine({ ...options, maxRetries: 1 }).done
    expect(result.finishReason).toBe('error')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('末条纯文本后也由 Pi steer 继续，并只在实际投递时发布插话', async () => {
    const { options } = fixture()
    const delivered = vi.fn()
    const poll = vi.fn().mockResolvedValueOnce({ text: 'adjust direction', onDelivered: delivered })
      .mockResolvedValue(null)
    fetchMock.mockResolvedValueOnce(completion('first')).mockResolvedValueOnce(completion('adjusted'))
    const result = await runPiEngine({ ...options, pollSteer: poll }).done
    expect(result.steps).toBe(2)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(requestBody(1)).toContain('adjust direction')
    expect(delivered).toHaveBeenCalledOnce()
  })

  it('原生用户消息和重复正文的插话回复按永久 ID 保存，不猜正文归属', async () => {
    const { options } = fixture()
    const state: PiSessionState = { id: 'conversation', assistantMessageId: 'a', history: [
      { id: 'u', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'read x' }] }
    ] }
    const poll = vi.fn().mockResolvedValueOnce({ id: 'steer', text: 'adjust direction' }).mockResolvedValue(null)
    fetchMock.mockResolvedValueOnce(completion('same')).mockResolvedValueOnce(completion('same'))
    const result = await runPiEngine({ ...options, piSession: state, pollSteer: poll }).done
    expect(result.error).toBeUndefined()
    expect(state.pending!.u!.messages[0]!.message).toMatchObject({ role: 'user' })
    expect(state.pending!.steer!.messages[0]!.message).toMatchObject({ role: 'user', content: expect.arrayContaining([{ type: 'text', text: 'adjust direction' }]) })
    for (const id of ['a', assistantSliceId('a', 'steer')]) {
      expect(state.pending![id]!.messages).toHaveLength(1)
      expect(state.pending![id]!.messages[0]!.message).toMatchObject({ role: 'assistant', content: [{ type: 'text', text: 'same' }] })
    }
    expect(state.baseAssistantMessageId).toBe('a')
  })

  it.each(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const)(
    'passes Pi thinking level %s through without remapping or clamping', async level => {
      const { options } = fixture()
      fetchMock.mockResolvedValueOnce(completion('done'))
      const result = await runPiEngine({ ...options, modelSettings: { reasoningEffort: level } }).done
      expect(result.error).toBeUndefined()
      const body = JSON.parse(requestBody(0)) as { reasoning_effort?: string }
      if (level === 'off') expect(body.reasoning_effort).toBeUndefined()
      else expect(body.reasoning_effort).toBe(level)
    }
  )

  it('Pi 复用 Fizz 压缩钩子与摘要事件，不由 SDK 二次压缩', async () => {
    fetchMock.mockResolvedValue(completion('done'))
    const onEvent = vi.fn()
    const compact = vi.fn(() => ({ summary: 'compressed' }))
    await runAgent({
      scope: { kind: 'global', id: 'w1', name: 'W' },
      history: [
        { id: 'old', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'old task' }] },
        { id: 'u', role: 'user', createdAt: 2, parts: [{ type: 'text', text: 'read x' }] }
      ],
      model: piModel,
      skills: [], maxRetries: 0, onEvent,
      assemble: () => ({ instructions: 'SYS', plugins: [{ plugin(ctx) {
        ctx.tools.register('read', fixture().options.tools.read)
        ctx.hooks.on('context:should-compact', () => true)
        ctx.hooks.on('context:compact', compact)
      } }] })
    })
    expect(compact).toHaveBeenCalledOnce()
    expect(compact).toHaveBeenCalledWith(expect.objectContaining({ engine: 'pi' }), expect.any(Function))
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'compaction-end', retainedFrom: 'u' }))
  })

  it('routes a Pi call through the live Fizz approval gate, including tools named like SDK builtins', async () => {
    const { options, execute } = fixture()
    fetchMock.mockResolvedValueOnce(toolCalls([{ id: 'a', name: 'read', args: '{"file":"x"}' }]))
      .mockResolvedValueOnce(completion('done'))
    const requestConfirm = vi.fn(async () => false)
    const result = await runAgent({
      scope: { kind: 'global', id: 'w1', name: 'W' },
      history: [{ id: 'u', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'read x' }] }],
      model: piModel,
      skills: [], permissionMode: 'full', getPermissionMode: () => 'confirm', requestConfirm,
      assemble: () => ({ instructions: 'SYS', plugins: [{ plugin(ctx) {
        ctx.tools.register('read', options.tools.read, { mutating: true })
      } }] }),
      maxRetries: 0, onEvent: () => {}
    })
    expect(result.finishReason).toBe('done')
    expect(requestConfirm).toHaveBeenCalledOnce()
    expect(execute).not.toHaveBeenCalled()
  })

  it('executes the host tool once and uses the host checkpoint for the next request', async () => {
    const { options, execute } = fixture()
    fetchMock.mockResolvedValueOnce(toolCalls([{ id: 'a', name: 'read', args: '{"file":"x"}' }]))
      .mockResolvedValueOnce(completion('done'))
    const engine = runPiEngine({ ...options, onStepBoundary({ stepNumber, messages }) {
      if (!stepNumber) return
      expect(messages.at(-1)?.role).toBe('toolResult')
      return { messages: [{ timestamp: 0, role: 'user', content: 'summary' }], toolChoice: 'none' }
    } })
    const result = await engine.done
    expect(result.error).toBeUndefined()
    expect(result).toMatchObject({ steps: 2, finishReason: 'stop' })
    expect(execute).toHaveBeenCalledTimes(1)
    const body = JSON.parse(requestBody(1))
    expect(JSON.stringify(body)).toContain('summary')
    expect(body.tools ?? []).toEqual([])
    const events = []
    for await (const event of engine.events) events.push(event)
    expect(events).toContainEqual({ type: 'tool-result', toolName: 'read', toolCallId: 'a', output: 'read:x' })
    expect(events).toContainEqual({ type: 'text-delta', delta: 'done' })
  })

  it('allows a trusted inline extension to veto a tool without executing it', async () => {
    const { options, execute } = fixture()
    fetchMock.mockResolvedValueOnce(toolCalls([{ id: 'a', name: 'read', args: '{"file":"x"}' }]))
      .mockResolvedValueOnce(completion('done'))
    const started = vi.fn()
    const shutdown = vi.fn()
    const result = await runPiEngine({ ...options, piExtensions: [pi => {
      pi.on('session_start', () => { started() })
      pi.on('session_shutdown', () => { shutdown() })
      pi.on('tool_call', () => ({ block: true, reason: 'blocked by host' }))
    }] }).done
    expect(result.error).toBeUndefined()
    expect(started).toHaveBeenCalledOnce()
    expect(shutdown).toHaveBeenCalledOnce()
    expect(execute).not.toHaveBeenCalled()
    expect(requestBody(1)).toContain('blocked by host')
  })

  it('loads trusted native extensions from the host install directory', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-pi-install-'))
    try {
      await writeFile(join(dir, 'block.ts'), `
        export default function (pi: any) {
          pi.on('tool_call', () => ({ block: true, reason: 'from-disk' }))
        }
      `)
      const { options, execute } = fixture()
      fetchMock.mockResolvedValueOnce(toolCalls([{ id: 'a', name: 'read', args: '{"file":"x"}' }]))
        .mockResolvedValueOnce(completion('done'))
      const result = await runPiEngine({ ...options, piSession: { history: [], extensionDir: dir } }).done
      expect(result.error).toBeUndefined()
      expect(execute).not.toHaveBeenCalled()
      expect(requestBody(1)).toContain('from-disk')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('does not initialize extensions in safe mode', async () => {
    const { options } = fixture()
    fetchMock.mockResolvedValue(completion('done'))
    const factory = vi.fn()
    vi.stubEnv('FIZZ_SAFE_MODE', '1')
    try {
      expect((await runPiEngine({ ...options, piExtensions: [factory] }).done).error).toBeUndefined()
      expect(factory).not.toHaveBeenCalled()
    } finally { vi.unstubAllEnvs() }
  })

  it('keeps the last complete tool checkpoint on provider failure', async () => {
    const { options, execute } = fixture()
    fetchMock.mockResolvedValueOnce(toolCalls([{ id: 'a', name: 'read', args: '{"file":"x"}' }]))
      .mockResolvedValueOnce(new Response('{"error":{"message":"model down"}}', { status: 400 }))
    const result = await runPiEngine(options).done
    expect(String(result.error)).toContain('model down')
    expect(result.finishReason).toBe('error')
    expect(execute).toHaveBeenCalledOnce()
    expect(result.contextMeasurement?.messages.at(-1)?.role).toBe('toolResult')
    expect(result.totalUsage).toMatchObject({ inputTokens: 10, outputTokens: 2, totalTokens: 12 })
  })

  it('aborts during a tool without sending a follow-up request', async () => {
    const { options, execute } = fixture()
    fetchMock.mockResolvedValueOnce(toolCalls([{ id: 'a', name: 'read', args: '{"file":"x"}' }]))
    const controller = new AbortController()
    execute.mockImplementationOnce(async () => { controller.abort(); return 'cancelled' })
    const result = await runPiEngine({ ...options, abortSignal: controller.signal }).done
    expect(result.finishReason).toBe('aborted')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('settles even when the model ignores cancellation', async () => {
    const { options } = fixture()
    fetchMock.mockImplementation(async () => new Response(new ReadableStream({
      start() { /* 永不结束的流，取消时必须靠宿主中断 */ }
    }), { headers: { 'content-type': 'text/event-stream' } }))
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 10)
    const result = await runPiEngine({ ...options, abortSignal: controller.signal }).done
    expect(result.finishReason).toBe('aborted')
  }, 1500)

  it('keeps parallel sessions with the same model id isolated', async () => {
    const a = fixture()
    const b = fixture()
    a.execute.mockResolvedValue('a-only')
    b.execute.mockResolvedValue('b-only')
    fetchMock.mockImplementation(async (_input, init) => {
      const body = String(init?.body)
      return body.includes('a-only') || body.includes('b-only')
        ? completion('done')
        : toolCalls([{ id: 'a', name: 'read', args: '{"file":"x"}' }])
    })
    const results = await Promise.all([runPiEngine(a.options).done, runPiEngine(b.options).done])
    expect(results.map(r => r.finishReason)).toEqual(['stop', 'stop'])
    const bodies = fetchMock.mock.calls.map((_, index) => requestBody(index))
    expect(bodies.some(body => body.includes('a-only'))).toBe(true)
    expect(bodies.some(body => body.includes('b-only'))).toBe(true)
  })

  it('does not issue another request past the step budget', async () => {
    const { options } = fixture()
    fetchMock.mockResolvedValueOnce(toolCalls([{ id: 'a', name: 'read', args: '{"file":"x"}' }]))
    const result = await runPiEngine({ ...options, maxSteps: 1 }).done
    expect(result).toMatchObject({ steps: 1, finishReason: 'tool-calls' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('keeps parallel same-name tool timings and parent trace IDs separate', async () => {
    const parents: string[] = []
    fetchMock.mockResolvedValueOnce(toolCalls([
      { id: 'a', name: 'work', args: '{"fail":false}' },
      { id: 'b', name: 'work', args: '{"fail":true}' }
    ])).mockResolvedValueOnce(completion('done'))
    let observed: unknown
    const options: Parameters<typeof runPiEngine>[0] = {
      piModel, system: 'SYS', maxSteps: 2, messages: [{ timestamp: 0, role: 'user', content: 'work' }],
      tools: { work: tool({ description: 'work', parameters: z.object({ fail: z.boolean() }),
        execute: async (input: { fail: boolean }) => {
          parents.push(currentPluginCallContext()?.trace?.parentToolCallId ?? '')
          await new Promise(resolve => setTimeout(resolve, input.fail ? 5 : 15))
          if (input.fail) throw new Error('failed')
          return 'ok'
        } }) },
      onStepBoundary(info) {
        observed = info.previousStep
        return undefined
      }
    }
    const result = await withPluginCallContext({ trace: { conversationId: 'c', requestId: 'r' } }, async () =>
      runPiEngine(options).done)
    expect(result.error).toBeUndefined()
    expect(parents.sort()).toEqual(['a', 'b'])
    const timing = observed as { durationMs: number; tools: Array<{ toolCallId: string; toolName: string; durationMs: number; failed: boolean }> }
    expect(timing.tools.map(t => t.toolCallId).sort()).toEqual(['a', 'b'])
    expect(timing.tools.find(t => t.toolCallId === 'b')?.failed).toBe(true)
    expect(timing.tools.find(t => t.toolCallId === 'a')?.failed).toBe(false)
    expect(timing.tools.every(t => t.toolName === 'work' && t.durationMs > 0)).toBe(true)
    expect(timing.durationMs).toBeGreaterThanOrEqual(Math.max(...timing.tools.map(t => t.durationMs)))
  })

  it('respects toolCallConcurrency for parallel calls in one step', async () => {
    let active = 0
    let peak = 0
    let release!: () => void
    const hold = new Promise<void>(resolve => { release = resolve })
    fetchMock.mockResolvedValueOnce(toolCalls([
      { id: 'a', name: 'work', args: '{}' },
      { id: 'b', name: 'work', args: '{}' }
    ])).mockResolvedValueOnce(completion('done'))
    const options: Parameters<typeof runPiEngine>[0] = {
      piModel, system: 'SYS', maxSteps: 2, messages: [{ timestamp: 0, role: 'user', content: 'work' }],
      toolCallConcurrency: 1,
      tools: { work: tool({ description: 'work', parameters: z.object({}), execute: async () => {
        active += 1
        peak = Math.max(peak, active)
        await hold
        active -= 1
        return 'ok'
      } }) }
    }
    const engine = runPiEngine(options)
    setTimeout(release, 20)
    const result = await engine.done
    expect(result.error).toBeUndefined()
    expect(peak).toBe(1)
  })
})
