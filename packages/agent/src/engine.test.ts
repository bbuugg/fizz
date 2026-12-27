/**
 * 引擎共享工具的最小行为测试：工具并发闸。
 * 多步执行已统一由 `./pi-engine` 的 `runPiEngine` 驱动，执行循环本身在 pi-engine.test 覆盖。
 */
import { describe, expect, it } from 'vitest'
import { limitToolConcurrency } from './engine'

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
