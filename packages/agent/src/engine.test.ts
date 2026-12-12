/**
 * 这组测的是「重试次数只由外层（设置页的「模型请求重试」）决定，AI SDK 自己不再偷偷重试」。
 *
 * 防的回归：`runEngine` 的 `streamText` 一旦漏传 `maxRetries: 0`，AI SDK 会按默认
 * `maxRetries = 2` 在**单条请求内部**自己再打 3 次 —— 用户把设置页调到 20，界面里照样
 * 冒出写死次数的 `Failed after 3 attempts. Last error: …`；更糟的是外层每重试一次，
 * 内部又暗打 3 次，真实请求数是两层**相乘**（并发满时越重试越堵）。
 * 详见 `engine.ts` 里 `maxRetries: 0` 的那段注释。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelMessage } from 'ai'
import type { StepTiming } from '@fizz/plugin'

const { streamText } = vi.hoisted(() => ({ streamText: vi.fn() }))

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  streamText
}))

const { runEngine } = await import('./engine')

/** 只吐收尾帧：本组只关心「传给 streamText 的参数」，不关心事件映射 */
function fakeStream() {
  return {
    fullStream: (async function* () {
      yield {
        type: 'finish',
        finishReason: 'stop',
        totalUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
      }
    })()
  }
}

describe('runEngine 交给 streamText 的参数', () => {
  afterEach(() => vi.restoreAllMocks())
  beforeEach(() => {
    streamText.mockReset()
    streamText.mockReturnValue(fakeStream())
  })

  it('关掉 AI SDK 自己的重试，重试次数只由外层循环决定', async () => {
    const engine = runEngine({
      model: {} as never,
      system: 'SYS',
      messages: [{ role: 'user', content: 'hi' }],
      tools: {},
      maxSteps: 1
    })
    // 生成器必须被消费完：`done` 在它的 finally 里 resolve
    const events: unknown[] = []
    for await (const event of engine.events) events.push(event)
    await engine.done

    const firstCall = streamText.mock.calls[0] as unknown as [Record<string, unknown>]
    expect(firstCall[0].maxRetries).toBe(0)
  })

  // 防止把压缩前的测量贴到压缩后请求，以及漏计最后一步工具结果。
  it('单步测量绑定实际改写后的请求，并独立携带工具结果增量', async () => {
    const original: ModelMessage[] = [{ role: 'user', content: 'old' }]
    const compacted: ModelMessage[] = [{ role: 'user', content: 'checkpoint' }]
    const response: ModelMessage[] = [
      { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'c', toolName: 'read', input: {} }] },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 'read', output: { type: 'text', value: 'evidence' } }] }
    ]
    streamText.mockImplementation((options) => ({
      fullStream: (async function* () {
        await options.prepareStep({ messages: original, stepNumber: 0 })
        await options.onStepEnd({ response: { messages: response }, usage: { inputTokens: 10, outputTokens: 2 } })
        yield { type: 'finish', finishReason: 'stop' }
      })()
    }))
    const engine = runEngine({ model: {} as never, system: 'SYS', messages: original, tools: {}, maxSteps: 1,
      onStepBoundary: () => ({ messages: compacted }) })
    for await (const _event of engine.events) { /* consume */ }
    const result = await engine.done
    expect(result.contextMeasurement?.messages).toEqual([...compacted, ...response])
    expect(result.contextMeasurement?.toolMessages).toEqual([response[1]])
    expect(result.contextMeasurement?.usage).toEqual({ inputTokens: 10, outputTokens: 2 })
  })

  it('工具调用并发不超过配置上限', async () => {
    let active = 0
    let peak = 0
    let release!: () => void
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })

    streamText.mockImplementation((options: { tools: Record<string, { execute: () => Promise<unknown> }> }) => ({
      fullStream: (async function* () {
        const calls = [options.tools.work!.execute(), options.tools.work!.execute()]
        await Promise.resolve()
        await Promise.resolve()
        release()
        await Promise.all(calls)
        yield { type: 'finish', finishReason: 'stop' }
      })()
    }))

    const engine = runEngine({
      model: {} as never,
      system: 'SYS',
      messages: [{ role: 'user', content: 'hi' }],
      tools: {
        work: {
          execute: async () => {
            active += 1
            peak = Math.max(peak, active)
            await hold
            active -= 1
          }
        } as never
      },
      maxSteps: 1,
      toolCallConcurrency: 1
    })

    for await (const _event of engine.events) {
      // Consume the engine stream so its completion promise settles.
    }
    await engine.done

    expect(peak).toBe(1)
  })

  /** 防回归：同名工具并行不能串账，异常也必须完成计时，且工具总和不是步骤墙钟时间。 */
  it('测量完整步骤与并行同名工具，保留调用 ID 和失败状态', async () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    let timing: StepTiming | undefined
    const observed: Array<StepTiming | undefined> = []
    let release!: () => void
    const hold = new Promise<void>((resolve) => { release = resolve })
    streamText.mockImplementation((options) => ({
      fullStream: (async function* () {
        await options.prepareStep({ messages: [], stepNumber: 0 })
        now = 100
        const first = options.tools.work.execute({ fail: false }, { toolCallId: 'a' })
        now = 200
        const second = options.tools.work.execute({ fail: true }, { toolCallId: 'b' })
        now = 1200
        release()
        await Promise.allSettled([first, second])
        options.onStepEnd({ response: { messages: [] }, usage: {} })
        now = 1500
        await options.prepareStep({ messages: [], stepNumber: 1 })
        yield { type: 'finish', finishReason: 'stop' }
      })()
    }))
    const engine = runEngine({ model: {} as never, system: 'SYS', messages: [], maxSteps: 2,
      tools: { work: { execute: async (input: { fail: boolean }) => {
        await hold
        if (input.fail) throw new Error('failed')
        return 'ok'
      } } as never },
      onStepBoundary: (info) => {
        observed.push(info.previousStep)
        timing = info.previousStep
        if (info.stepNumber === 0) now = 50 // 边界准备时间不算进步骤耗时
      }
    })
    for await (const _event of engine.events) { /* consume */ }
    await engine.done
    expect(observed[0]).toBeUndefined()
    expect(timing).toEqual({ durationMs: 1150, tools: [
      { toolCallId: 'a', toolName: 'work', durationMs: 1100, failed: false },
      { toolCallId: 'b', toolName: 'work', durationMs: 1000, failed: true }
    ] })
  })
})
