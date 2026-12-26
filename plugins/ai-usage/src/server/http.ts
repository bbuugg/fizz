import { ProviderError, redactSecrets } from './errors'

export interface FetchOptions {
  method?: string
  headers?: Record<string, string>
  body?: string
  signal?: AbortSignal
  timeoutMs?: number
  /** 出错时用于脱敏的密钥列表 */
  secrets?: string[]
}

export class HttpStatusError extends Error {
  readonly status: number
  readonly body?: string

  constructor(status: number, message: string, body?: string) {
    super(message)
    this.name = 'HttpStatusError'
    this.status = status
    this.body = body
  }
}

export async function fetchJson<T>(url: string, opts: FetchOptions = {}): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 10_000
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  const onAbort = () => controller.abort()
  if (opts.signal) {
    if (opts.signal.aborted) controller.abort()
    else opts.signal.addEventListener('abort', onAbort, { once: true })
  }

  try {
    const res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers: { Accept: 'application/json', ...opts.headers },
      body: opts.body,
      signal: controller.signal
    })
    const text = await res.text()
    if (!res.ok) {
      const message = extractErrorMessage(text) || `HTTP ${res.status}`
      throw new HttpStatusError(
        res.status,
        redactSecrets(`HTTP ${res.status}: ${message}`, opts.secrets),
        redactSecrets(text, opts.secrets)
      )
    }
    if (!text.trim()) return {} as T
    try {
      return JSON.parse(text) as T
    } catch {
      throw new ProviderError('err_upstream', 'invalid JSON response')
    }
  } catch (err) {
    if (err instanceof ProviderError || err instanceof HttpStatusError) throw err
    if (timedOut) throw new ProviderError('err_network', `timeout after ${timeoutMs}ms`)
    if (controller.signal.aborted) throw new ProviderError('err_network', 'request aborted')
    throw err
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onAbort)
  }
}

function extractErrorMessage(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return ''
  try {
    const json = JSON.parse(trimmed) as Record<string, unknown>
    const candidates = [
      (json.error as Record<string, unknown> | undefined)?.message,
      json.message,
      json.msg,
      json.detail,
      typeof json.error === 'string' ? json.error : undefined
    ]
    for (const value of candidates) {
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
  } catch {
    // 非 JSON 响应，直接截断原文
  }
  return trimmed.slice(0, 200)
}

/** 拼接 base 与 path，兼容 base 自带 /v1 后缀 */
export function apiUrl(base: string, path: string): string {
  const b = base.trim().replace(/\/+$/, '')
  const p = path.startsWith('/') ? path : `/${path}`
  if (b.endsWith('/v1') && p.startsWith('/v1/')) return `${b}${p.slice(3)}`
  return `${b}${p}`
}

export function assertHttpUrl(raw: string, label: string): string {
  const trimmed = raw.trim()
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('unsupported protocol')
    }
    return trimmed.replace(/\/+$/, '')
  } catch {
    throw new ProviderError('err_invalid_url', label)
  }
}

export function num(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

export function toIsoMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e12 ? value * 1000 : value
  }
  if (typeof value === 'string' && value.trim()) {
    const asNum = Number(value)
    if (Number.isFinite(asNum)) return asNum < 1e12 ? asNum * 1000 : asNum
    const parsed = Date.parse(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return undefined
}

export function currencySymbol(currency: unknown): string {
  const code = typeof currency === 'string' ? currency.toUpperCase() : 'USD'
  if (code === 'CNY' || code === 'RMB') return '¥'
  if (code === 'USD') return '$'
  if (code === 'EUR') return '€'
  if (code === 'GBP') return '£'
  if (code === 'JPY') return '¥'
  return code
}

export function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, value))
}
