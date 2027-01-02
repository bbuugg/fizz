/**
 * 引擎共享工具回归：工具并发闸，以及主 / 子 Agent 一致的最终失败判定。
 * 多步执行已统一由 `./pi-engine` 的 `runPiEngine` 驱动，执行循环本身在 pi-engine.test 覆盖。
 */
import { describe, expect, it } from 'vitest'
import { assertEngineSucceeded, limitToolConcurrency } from './engine'
import { streamFailure } from './stream-lifecycle'

describe('limitToolConcurrency', () => {
  it('工具调用并发不超过配置上限', async () => {
    let active = 0
    let peak = 0
    let release!: () => void
    const hold = new Promise<void>((resolve) => { release = resolve })
    const limited = limitToolConcurrency({
      work: {
        execute: async () => {
          active += 1
          peak = Math.max(peak, active)
          await hold
          active -= 1
        }
      } as never
    }, 1)
    const execute = limited.work!.execute as (input: unknown, ctx: unknown) => Promise<unknown>
    const calls = [execute({}, {}), execute({}, {})]
    await Promise.resolve()
    await Promise.resolve()
    release()
    await Promise.all(calls)
    expect(peak).toBe(1)
  })
})

describe('assertEngineSucceeded', () => {
  const signal = new AbortController().signal

  it('正常结束不抛错，工具步耗尽由调用方决定如何收尾', () => {
    expect(() => assertEngineSucceeded({ steps: 1, finishReason: 'stop' }, signal)).not.toThrow()
    expect(() => assertEngineSucceeded({ steps: 2, finishReason: 'tool-calls' }, signal)).not.toThrow()
  })

  it('保留最终结果中的原始异常，不依赖流内 error 事件', () => {
    const error = new Error('provider unavailable')
    expect(() => assertEngineSucceeded({ steps: 1, finishReason: 'error', error }, signal)).toThrow(error)
  })

  it('结束原因看似正常也不能吞掉最终结果中的异常', () => {
    const error = new Error('extension cleanup failed')
    expect(() => assertEngineSucceeded({ steps: 1, finishReason: 'stop', error }, signal)).toThrow(error)
  })

  it('只有失败结束原因、没有异常对象时也不能算成功', () => {
    expect(() => assertEngineSucceeded({ steps: 1, finishReason: 'error' }, signal)).toThrow()
  })

  it('截断使用可操作的结束原因提示，不暴露底层异常详情', () => {
    const result = { steps: 1, finishReason: 'length', error: new Error('raw provider details') }
    expect(() => assertEngineSucceeded(result, signal)).toThrow(streamFailure('length')!.message)
  })

  it('内容过滤不能被半截输出或底层错误掩盖', () => {
    const result = { steps: 1, finishReason: 'content-filter', error: new Error('raw provider details') }
    expect(() => assertEngineSucceeded(result, signal)).toThrow(streamFailure('content-filter')!.message)
  })

  it('上游自行中断而用户没有取消时仍然失败', () => {
    expect(() => assertEngineSucceeded({ steps: 1, finishReason: 'aborted' }, signal)).toThrow()
  })

  it('用户已取消时交回调用方收尾，不再把同轮上游错误当作失败', () => {
    const controller = new AbortController()
    controller.abort()
    const result = { steps: 1, finishReason: 'length', error: new Error('cancelled') }
    expect(() => assertEngineSucceeded(result, controller.signal)).not.toThrow()
  })
})
