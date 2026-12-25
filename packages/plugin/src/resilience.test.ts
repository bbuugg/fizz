/** 防止插件反复失败被无限重试，以及清理挂起阻止宿主继续运行。 */
import { describe, expect, it, vi } from 'vitest'
import { PluginCircuitBreaker, withDeadline } from './resilience'

describe('plugin resilience', () => {
  it('按插件和源码版本熔断，冷却或版本变化才重新尝试', () => {
    let now = 0
    const breaker = new PluginCircuitBreaker(() => now, 2, 100)
    breaker.failure('bad', 'v1')
    breaker.assertAvailable('good', 'v1')
    breaker.failure('bad', 'v1')
    expect(() => breaker.assertAvailable('bad', 'v1')).toThrow('暂停')
    breaker.assertAvailable('bad', 'v2')
    breaker.failure('bad', 'v2')
    breaker.failure('bad', 'v2')
    now = 101
    breaker.assertAvailable('bad', 'v2')
    breaker.reset('bad')
    expect(breaker.status()).toEqual([])
  })

  it('期限触发取消，且迟到的拒绝不会成为未处理异常', async () => {
    vi.useFakeTimers()
    try {
      const cancel = vi.fn()
      const run = withDeadline('plugin:bad cleanup', () => new Promise(() => {}), 10, cancel)
      const assertion = expect(run).rejects.toThrow('超时')
      await vi.advanceTimersByTimeAsync(11)
      await assertion
      expect(cancel).toHaveBeenCalledOnce()
      expect(vi.getTimerCount()).toBe(0)
    } finally { vi.useRealTimers() }
  })
})
