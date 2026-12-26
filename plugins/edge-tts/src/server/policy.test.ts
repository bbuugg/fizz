/**
 * 这条测试在防什么回归：
 * Edge TTS 偶发 TCP 超时（Node Happy Eyeballs 250ms 放弃慢 IPv4 + IPv6 ENETUNREACH 组成的 AggregateError）
 * 或 429 限流时不重试直接报错给用户；或反过来把「用户停止播放」的 AbortError 也重试导致声音复活。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  abortError, classifyEdgeTtsError, createConcurrencyLimiter, sleep, withEdgeTtsRetry
} from './policy'

function networkAggregate(): AggregateError {
  const a = Object.assign(new Error('connect ETIMEDOUT 23.47.102.110:443'), { code: 'ETIMEDOUT' })
  const b = Object.assign(new Error('connect ENETUNREACH 2600:...:443'), { code: 'ENETUNREACH' })
  return new AggregateError([a, b], 'All connection attempts failed')
}

describe('classifyEdgeTtsError', () => {
  it('识别网络超时 AggregateError 与 429 限流', () => {
    expect(classifyEdgeTtsError(networkAggregate())).toEqual({ retry: true, rateLimited: false, abort: false })
    const wrapped = new Error('Edge TTS 请求失败：HANDSHAKE', { cause: Object.assign(new Error('Unexpected server response: 429'), { status: 429 }) })
    expect(classifyEdgeTtsError(wrapped)).toEqual({ retry: true, rateLimited: true, abort: false })
  })

  it('不重试取消信号和明确业务错误', () => {
    expect(classifyEdgeTtsError(abortError())).toMatchObject({ retry: false, abort: true })
    expect(classifyEdgeTtsError(new Error('The service refused the request: Unsupported voice'))).toEqual({
      retry: false, rateLimited: false, abort: false
    })
  })
})

describe('withEdgeTtsRetry', () => {
  it('网络抖动重试后成功', async () => {
    let calls = 0
    const delays: number[] = []
    const value = await withEdgeTtsRetry(async () => {
      calls++
      if (calls < 3) throw networkAggregate()
      return 'ok'
    }, {
      random: () => 0,
      sleep: async ms => { delays.push(ms) }
    })
    expect(value).toBe('ok')
    expect(calls).toBe(3)
    expect(delays).toEqual([400, 800])
  })

  it('429 使用更长退避并最多尝试 maxAttempts 次', async () => {
    const delays: number[] = []
    await expect(withEdgeTtsRetry(async () => {
      throw Object.assign(new Error('Unexpected server response: 429'), { status: 429 })
    }, {
      random: () => 0,
      sleep: async ms => { delays.push(ms) }
    })).rejects.toThrow('429')
    expect(delays).toEqual([1500, 3000])
  })

  it('退避期间收到取消信号立即停止，不再重试', async () => {
    const controller = new AbortController()
    let calls = 0
    const timer = setTimeout(() => controller.abort(), 20)
    try {
      await expect(withEdgeTtsRetry(async () => {
        calls++
        throw networkAggregate()
      }, { signal: controller.signal, sleep })).rejects.toMatchObject({ name: 'AbortError' })
    } finally {
      clearTimeout(timer)
    }
    expect(calls).toBe(1)
  })

  it('AbortError 直接抛出', async () => {
    const task = vi.fn(async () => { throw abortError() })
    await expect(withEdgeTtsRetry(task)).rejects.toMatchObject({ name: 'AbortError' })
    expect(task).toHaveBeenCalledTimes(1)
  })
})

describe('createConcurrencyLimiter', () => {
  it('限制同时执行的请求数；排队任务取消不占执行名额', async () => {
    const limiter = createConcurrencyLimiter(1)
    const order: string[] = []
    let releaseFirst!: () => void
    const first = limiter.run(() => new Promise<string>(resolve => {
      order.push('start-1')
      releaseFirst = () => resolve('one')
    }))
    const cancel = new AbortController()
    const queuedCancel = limiter.run(async () => {
      order.push('start-cancelled')
      return 'bad'
    }, cancel.signal).catch(error => (error as Error).name)
    const third = limiter.run(async () => {
      order.push('start-3')
      return 'three'
    })
    await new Promise(resolve => setTimeout(resolve, 0))

    expect(order).toEqual(['start-1'])
    cancel.abort()
    expect(await queuedCancel).toBe('AbortError')
    releaseFirst()
    expect(await Promise.all([first, third])).toEqual(['one', 'three'])
    expect(order).toEqual(['start-1', 'start-3'])
  })
})
