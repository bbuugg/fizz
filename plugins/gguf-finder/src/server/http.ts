const USER_AGENT = 'FizzGGUF/1.0'

export function errorText(err: unknown): string {
  if (typeof err === 'string' && err) return err
  if (!(err instanceof Error)) return '未知错误'
  const base = err.message || err.name || '未知错误'
  const causes: string[] = []
  let cause: unknown = (err as { cause?: unknown }).cause
  for (let depth = 0; cause && depth < 4; depth++) {
    if (cause instanceof Error) {
      const code = (cause as { code?: unknown }).code
      if (typeof code === 'string' && code && !base.includes(code) && !causes.includes(code)) {
        causes.push(code)
      }
      const message = cause.message
      if (message && message !== base && !base.includes(message) && !causes.includes(message)) {
        causes.push(message.slice(0, 120))
      }
      cause = (cause as { cause?: unknown }).cause
    } else if (typeof cause === 'string' && cause) {
      causes.push(cause.slice(0, 120))
      break
    } else {
      break
    }
  }
  return causes.length ? `${base}（${causes.join('；')}）` : base
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('请求已取消'))
      return
    }
    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('请求已取消'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onAbort = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', onAbort, { once: true })
  }
  try {
    return await fetch(url, {
      ...init,
      headers: { 'User-Agent': USER_AGENT, ...(init.headers ?? {}) },
      signal: controller.signal
    })
  } catch (err) {
    if (signal?.aborted) throw new Error('请求已取消')
    if (timedOut) throw new Error('请求超时')
    throw new Error(errorText(err))
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * 带重试的上游请求：网络错误 / 超时 / 5xx 重试一次，429 按 Retry-After（最多 1.5s）
 * 稍等再试；取消信号会立即中断退避等待。最终仍失败时原样抛出可读错误。
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
  attempts = 2
): Promise<Response> {
  let lastError: unknown = null
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (signal?.aborted) throw new Error('请求已取消')
    try {
      const res = await fetchWithTimeout(url, init, timeoutMs, signal)
      if ((res.status === 429 || res.status >= 500) && attempt < attempts - 1) {
        const retryAfter = Number(res.headers.get('retry-after'))
        const wait =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 1500)
            : 350 * (attempt + 1)
        try {
          await res.body?.cancel()
        } catch {
          // 忽略清理失败
        }
        await sleep(wait, signal)
        continue
      }
      return res
    } catch (err) {
      if (signal?.aborted) throw new Error('请求已取消')
      lastError = err
      if (attempt < attempts - 1) {
        await sleep(300 * (attempt + 1), signal)
        continue
      }
      throw err
    }
  }
  throw lastError instanceof Error ? lastError : new Error(errorText(lastError))
}

export async function readErrorMessage(res: Response): Promise<string> {
  try {
    const text = await res.text()
    if (!text.trim()) return `HTTP ${res.status}`
    try {
      const data = JSON.parse(text) as Record<string, unknown>
      const candidate = data.error ?? data.message ?? data.Message
      if (typeof candidate === 'string' && candidate.trim()) {
        return `HTTP ${res.status}：${candidate.trim().slice(0, 200)}`
      }
    } catch {
      // 非 JSON 响应，直接截断原文
    }
    return `HTTP ${res.status}：${text.trim().slice(0, 160)}`
  } catch {
    return `HTTP ${res.status}`
  }
}

export function parseNextLink(linkHeader: string | null): string {
  if (!linkHeader) return ''
  for (const part of linkHeader.split(',')) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="?next"?/i)
    if (match) return match[1]
  }
  return ''
}

export function parseNextCursor(linkHeader: string | null): string {
  const href = parseNextLink(linkHeader)
  if (!href) return ''
  try {
    return new URL(href).searchParams.get('cursor') ?? ''
  } catch {
    return ''
  }
}

/** 从 UpstreamError 里拆出简短原因：去掉 HTTP 状态前缀方便拼多条失败信息 */
export function briefError(err: unknown): string {
  const message = errorText(err).replace(/\s+/g, ' ').trim()
  return message.length > 150 ? `${message.slice(0, 150)}…` : message || '未知错误'
}
