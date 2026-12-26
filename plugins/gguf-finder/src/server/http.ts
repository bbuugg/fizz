const USER_AGENT = 'FizzGGUF/1.0'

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
    throw err
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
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

export function errorText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string' && err) return err
  return '未知错误'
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
