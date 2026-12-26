/**
 * Edge TTS 网络稳定性策略（纯函数，不依赖具体 TTS 库，方便单测）：
 * - 可重试错误分类（超时 / 连接重置 / 临时 DNS / 429 限流；明确排除用户取消与参数错误）；
 * - 带退避与 AbortSignal 的重试；
 * - 限制并发请求数（避免并发建连触发免费接口 429），排队等待也响应取消。
 */

const RETRYABLE_CODES = new Set([
  'ETIMEDOUT',
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EAI_AGAIN',
  'EPIPE',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT'
])

export function abortError(message = 'Edge TTS 请求已取消'): Error {
  const error = new Error(message)
  error.name = 'AbortError'
  return error
}

export function classifyEdgeTtsError(error: unknown): { retry: boolean; rateLimited: boolean; abort: boolean } {
  const codes: string[] = []
  const texts: string[] = []
  const statuses: number[] = []
  let sawAbortName = false

  const visit = (value: unknown, depth: number): void => {
    if (value === null || value === undefined || depth > 5) return
    if (typeof value !== 'object') {
      texts.push(String(value))
      return
    }
    const e = value as {
      name?: unknown; message?: unknown; code?: unknown
      status?: unknown; statusCode?: unknown; cause?: unknown; errors?: unknown
    }
    if (e.name === 'AbortError') sawAbortName = true
    if (typeof e.code === 'string') codes.push(e.code)
    if (typeof e.message === 'string') texts.push(e.message)
    if (typeof e.status === 'number') statuses.push(e.status)
    if (typeof e.statusCode === 'number') statuses.push(e.statusCode)
    if (Array.isArray(e.errors)) for (const item of e.errors.slice(0, 8)) visit(item, depth + 1)
    if (e.cause) visit(e.cause, depth + 1)
  }
  visit(error, 0)

  const joined = [...codes, ...texts].join(' ')
  const abort = sawAbortName || joined.includes('This operation was aborted')
  const rateLimited = statuses.includes(429) || /Unexpected server response:\s*429/.test(joined)
  if (abort) return { retry: false, rateLimited, abort: true }

  const retry =
    rateLimited ||
    codes.some(code => RETRYABLE_CODES.has(code)) ||
    /ETIMEDOUT|ECONNRESET|EAI_AGAIN|inactivity timeout|socket hang up/i.test(joined)
  return { retry, rateLimited, abort: false }
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError())
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup()
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(timer)
      cleanup()
      reject(abortError())
    }
    const cleanup = (): void => signal?.removeEventListener('abort', onAbort)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export interface EdgeTtsRetryOptions {
  signal?: AbortSignal
  maxAttempts?: number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  random?: () => number
  onRetry?: (info: { attempt: number; maxAttempts: number; delayMs: number; rateLimited: boolean }) => void
}

export async function withEdgeTtsRetry<T>(
  task: (attempt: number) => Promise<T>,
  options: EdgeTtsRetryOptions = {}
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? 3
  const sleepFn = options.sleep ?? sleep
  const random = options.random ?? Math.random
  for (let attempt = 1; ; attempt++) {
    if (options.signal?.aborted) throw abortError()
    try {
      return await task(attempt)
    } catch (error) {
      const cls = classifyEdgeTtsError(error)
      if (options.signal?.aborted || cls.abort || !cls.retry || attempt >= maxAttempts) throw error
      const jitter = cls.rateLimited ? random() * 300 : random() * 200
      const delayMs = Math.round((cls.rateLimited ? 1500 * attempt : 400 * attempt) + jitter)
      options.onRetry?.({ attempt: attempt + 1, maxAttempts, delayMs, rateLimited: cls.rateLimited })
      await sleepFn(delayMs, options.signal)
    }
  }
}

export function createConcurrencyLimiter(limit: number): {
  run: <T>(task: () => Promise<T>, signal?: AbortSignal) => Promise<T>
} {
  let active = 0
  const queue: Array<() => void> = []
  const pump = (): void => {
    while (active < limit && queue.length > 0) {
      const next = queue.shift()!
      active++
      next()
    }
  }
  return {
    async run<T>(task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
      if (signal?.aborted) throw abortError()
      await new Promise<void>((resolve, reject) => {
        const entry = (): void => {
          signal?.removeEventListener('abort', onAbort)
          resolve()
        }
        const onAbort = (): void => {
          const index = queue.indexOf(entry)
          if (index >= 0) queue.splice(index, 1)
          reject(abortError())
        }
        queue.push(entry)
        signal?.addEventListener('abort', onAbort, { once: true })
        pump()
      })
      try {
        if (signal?.aborted) throw abortError()
        return await task()
      } finally {
        active--
        pump()
      }
    }
  }
}
