// 防回归：ctx.trace 订阅统一档位、支持跨进程异步退订句柄、Context 卸载时回收全部订阅不泄漏。
import { describe, expect, it, vi } from 'vitest'
import { createAppContext } from '../context'
import { TraceService, type TraceHostBridge } from './trace'

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('TraceService', () => {
  it('默认按 metrics 订阅，兼容远端 Promise<Dispose> 句柄且退订幂等', async () => {
    const ctx = createAppContext('trace')
    const remoteUnsub = vi.fn()
    const bridge: TraceHostBridge = {
      subscribe: vi.fn(() => Promise.resolve(remoteUnsub))
    }
    const trace = new TraceService(ctx, bridge)
    const listener = vi.fn()
    const dispose = trace.subscribe(listener, 'invalid' as never)
    expect(bridge.subscribe).toHaveBeenCalledWith(expect.any(Function), 'metrics')

    dispose()
    dispose()
    await tick()
    expect(remoteUnsub).toHaveBeenCalledTimes(1)
    await ctx.dispose()
    expect(remoteUnsub).toHaveBeenCalledTimes(1)
  })

  it('Context 卸载会退掉所有未手动退订的订阅，手动退过的不会重复退', async () => {
    const ctx = createAppContext('trace')
    const unsubA = vi.fn()
    const unsubB = vi.fn()
    const bridge: TraceHostBridge = {
      subscribe: vi.fn((_, mode) => {
        return mode === 'detailed' ? unsubB : unsubA
      })
    }
    const trace = new TraceService(ctx, bridge)
    trace.subscribe(() => {})
    trace.subscribe(() => {}, 'detailed')
    expect(bridge.subscribe).toHaveBeenLastCalledWith(expect.any(Function), 'detailed')
    await ctx.dispose()
    await tick()
    expect(unsubA).toHaveBeenCalledTimes(1)
    expect(unsubB).toHaveBeenCalledTimes(1)
  })

  it('非法监听器直接抛错', () => {
    const ctx = createAppContext('trace')
    const trace = new TraceService(ctx, { subscribe: vi.fn(() => vi.fn()) })
    expect(() => trace.subscribe(null as never)).toThrow(/监听器/)
  })
})
