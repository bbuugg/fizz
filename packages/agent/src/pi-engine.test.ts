/** 防止 Pi 重复执行 Fizz 工具、丢失压缩后的上下文或越过末步硬闸。真实 SDK + 内存模型，不访问网关。 */
import { describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MockLanguageModelV4 } from 'ai/test'
import { tool } from 'ai'
import { z } from 'zod'
import { runPiEngine } from './pi-engine'
import { runAgent } from './agent'
import type { AiModelConfig } from '@fizz/contracts/types'

vi.mock('./resolve-model', () => ({ resolveModel: () => fakeModel() }))

function fakeModel() {
  let step = 0
  return new MockLanguageModelV4({ doStream: async () => {
    const call = step++ === 0
    return { stream: new ReadableStream({ start(controller) {
      if (call) controller.enqueue({ type: 'tool-call', toolCallId: 'a', toolName: 'read', input: '{"file":"x"}' })
      else {
        controller.enqueue({ type: 'text-start', id: 't' })
        controller.enqueue({ type: 'text-delta', id: 't', delta: 'done' })
        controller.enqueue({ type: 'text-end', id: 't' })
      }
      controller.enqueue({ type: 'finish', finishReason: { unified: call ? 'tool-calls' : 'stop', raw: undefined },
        usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 2, text: 2, reasoning: 0 } } })
      controller.close()
    } }) }
  } })
}

function fixture() {
  const execute = vi.fn(async ({ file }: { file: string }) => `read:${file}`)
  const options: Parameters<typeof runPiEngine>[0] = {
    model: fakeModel(), system: 'test', maxSteps: 2, messages: [{ role: 'user', content: 'read x' }],
    tools: { read: tool({ description: () => 'read', inputSchema: z.object({ file: z.string() }), execute }) }
  }
  return { options, execute }
}

describe('Pi SDK', () => {
  it('Pi 复用 Fizz 压缩钩子与摘要事件，不由 SDK 二次压缩', async () => {
    const { options } = fixture()
    const onEvent = vi.fn()
    const compact = vi.fn(() => ({ summary: 'compressed' }))
    await runAgent({
      builtinEngine: 'pi', scope: { kind: 'global', id: 'w1', name: 'W' },
      history: [
        { id: 'old', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'old task' }] },
        { id: 'u', role: 'user', createdAt: 2, parts: [{ type: 'text', text: 'read x' }] }
      ],
      model: { provider: 'openai', models: [], model: 'm1' } as unknown as AiModelConfig,
      skills: [], maxRetries: 0, onEvent,
      assemble: () => ({ instructions: 'SYS', plugins: [{ plugin(ctx) {
        ctx.tools.register('read', options.tools.read)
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
    const requestConfirm = vi.fn(async () => false)
    const result = await runAgent({
      builtinEngine: 'pi', scope: { kind: 'global', id: 'w1', name: 'W' },
      history: [{ id: 'u', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'read x' }] }],
      model: { provider: 'openai', models: [], model: 'm1' } as unknown as AiModelConfig,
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
    const model = options.model as MockLanguageModelV4
    const engine = runPiEngine({ ...options, onStepBoundary({ stepNumber, messages }) {
      if (!stepNumber) return
      expect(messages.at(-1)?.role).toBe('tool')
      return { messages: [{ role: 'user', content: 'summary' }], toolChoice: 'none' }
    } })
    const result = await engine.done
    expect(result.error).toBeUndefined()
    expect(result).toMatchObject({ steps: 2, finishReason: 'stop' })
    expect(execute).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(model.doStreamCalls[1].prompt)).toContain('summary')
    expect(model.doStreamCalls[1].toolChoice).toEqual({ type: 'none' })
    const events = []
    for await (const event of engine.events) events.push(event)
    expect(events).toContainEqual({ type: 'tool-result', toolName: 'read', toolCallId: 'a', output: 'read:x' })
    expect(events).toContainEqual({ type: 'text-delta', delta: 'done' })
  })

  it('allows a trusted inline extension to veto a tool without executing it', async () => {
    const { options, execute } = fixture()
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
    expect(JSON.stringify((options.model as MockLanguageModelV4).doStreamCalls[1].prompt)).toContain('blocked by host')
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
      const result = await runPiEngine({ ...options, piSession: { history: [], extensionDir: dir } }).done
      expect(result.error).toBeUndefined()
      expect(execute).not.toHaveBeenCalled()
      expect(JSON.stringify((options.model as MockLanguageModelV4).doStreamCalls[1].prompt)).toContain('from-disk')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('does not initialize extensions in safe mode', async () => {
    const { options } = fixture()
    const factory = vi.fn()
    vi.stubEnv('FIZZ_SAFE_MODE', '1')
    try {
      expect((await runPiEngine({ ...options, piExtensions: [factory] }).done).error).toBeUndefined()
      expect(factory).not.toHaveBeenCalled()
    } finally { vi.unstubAllEnvs() }
  })

  it('keeps the last complete tool checkpoint on provider failure', async () => {
    const { options, execute } = fixture()
    const failure = new Error('model down')
    const model = options.model as MockLanguageModelV4
    const original = model.doStream.bind(model)
    let count = 0
    model.doStream = async args => {
      if (count++) throw failure
      return original(args)
    }
    const result = await runPiEngine(options).done
    expect(result.error).toBe(failure)
    expect(result.finishReason).toBe('error')
    expect(execute).toHaveBeenCalledOnce()
    expect(result.contextMeasurement?.messages.at(-1)?.role).toBe('tool')
  })

  it('aborts during a tool without sending a follow-up request', async () => {
    const { options, execute } = fixture()
    const controller = new AbortController()
    execute.mockImplementationOnce(async () => { controller.abort(); return 'cancelled' })
    const result = await runPiEngine({ ...options, abortSignal: controller.signal }).done
    expect(result.finishReason).toBe('aborted')
    expect((options.model as MockLanguageModelV4).doStreamCalls).toHaveLength(1)
  })

  it('settles even when the model ignores cancellation', async () => {
    const { options } = fixture()
    const controller = new AbortController()
    options.model = new MockLanguageModelV4({ doStream: async () => ({
      stream: new ReadableStream({ start() { setTimeout(() => controller.abort(), 10) } })
    }) })
    const result = await runPiEngine({ ...options, abortSignal: controller.signal }).done
    expect(result.finishReason).toBe('aborted')
  }, 1500)

  it('keeps parallel sessions with the same model id isolated', async () => {
    const a = fixture()
    const b = fixture()
    a.execute.mockResolvedValue('a-only')
    b.execute.mockResolvedValue('b-only')
    const results = await Promise.all([runPiEngine(a.options).done, runPiEngine(b.options).done])
    expect(results.map(r => r.finishReason)).toEqual(['stop', 'stop'])
    expect(JSON.stringify((a.options.model as MockLanguageModelV4).doStreamCalls[1].prompt)).toContain('a-only')
    expect(JSON.stringify((b.options.model as MockLanguageModelV4).doStreamCalls[1].prompt)).toContain('b-only')
  })

  it('does not issue another request past the step budget', async () => {
    const { options } = fixture()
    const result = await runPiEngine({ ...options, maxSteps: 1 }).done
    expect(result).toMatchObject({ steps: 1, finishReason: 'tool-calls' })
    expect((options.model as MockLanguageModelV4).doStreamCalls).toHaveLength(1)
  })
})
