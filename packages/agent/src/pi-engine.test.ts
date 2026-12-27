/** 防止 Pi 重复执行 Fizz 工具、丢失压缩后的上下文或越过末步硬闸。真实 SDK + 假网关，不访问外部网络。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { tool } from 'ai'
import { z } from 'zod'
import { runPiEngine } from './pi-engine'
import { runAgent } from './agent'
import { currentPluginCallContext, withPluginCallContext } from '@fizz/plugin'
import type { AiModelConfig } from '@fizz/contracts/types'

const fetchMock = vi.hoisted(() => vi.fn<typeof fetch>())
vi.mock('./resolve-model', () => ({ debugHttpFetch: fetchMock, resolveModel: () => ({ modelId: 'custom-model' }) }))
vi.mock('./retry', async original => ({ ...await original<typeof import('./retry')>(), sleepWithSignal: async () => true }))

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
    piModel, system: 'test', maxSteps: 2, messages: [{ role: 'user', content: 'read x' }],
    tools: { read: tool({ description: () => 'read', inputSchema: z.object({ file: z.string() }), execute }) }
  }
  return { options, execute }
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unexpected network request') }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('Pi SDK', () => {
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
      expect(messages.at(-1)?.role).toBe('tool')
      return { messages: [{ role: 'user', content: 'summary' }], toolChoice: 'none' }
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
    expect(result.contextMeasurement?.messages.at(-1)?.role).toBe('tool')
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
      piModel, system: 'SYS', maxSteps: 2, messages: [{ role: 'user', content: 'work' }],
      tools: { work: tool({ description: 'work', inputSchema: z.object({ fail: z.boolean() }),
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
      piModel, system: 'SYS', maxSteps: 2, messages: [{ role: 'user', content: 'work' }],
      toolCallConcurrency: 1,
      tools: { work: tool({ description: 'work', inputSchema: z.object({}), execute: async () => {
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
