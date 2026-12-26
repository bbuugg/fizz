import type { UsageError } from '../shared/types'

export class ProviderError extends Error {
  readonly key: string
  readonly detail?: string

  constructor(key: string, detail?: string) {
    super(detail ? `${key}: ${detail}` : key)
    this.name = 'ProviderError'
    this.key = key
    this.detail = detail
  }
}

export class UnconfiguredError extends ProviderError {
  constructor(key: string, detail?: string) {
    super(key, detail)
    this.name = 'UnconfiguredError'
  }
}

export function redactSecrets(text: string, secrets: string[] = []): string {
  let out = text
  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      out = out.split(secret).join('***')
    }
  }
  return out
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1***')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})\b/g, '***')
    .replace(/\b(gh[opusr]_[A-Za-z0-9]{10,})\b/g, '***')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '***')
    .slice(0, 400)
}

export function errorFromUnknown(err: unknown): UsageError {
  if (err instanceof ProviderError) return { key: err.key, detail: err.detail }
  if (err instanceof Error) {
    const status = (err as Error & { status?: number }).status
    const detail = redactSecrets(err.message)
    if (status === 401 || status === 403) return { key: 'err_auth', detail }
    if (status === 429) return { key: 'err_rate_limit', detail }
    if (err.name === 'AbortError' || err.name === 'TimeoutError' || /timeout/i.test(err.message)) {
      return { key: 'err_network', detail }
    }
    if (/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket|network/i.test(err.message)) {
      return { key: 'err_network', detail }
    }
    return { key: 'err_upstream', detail }
  }
  return { key: 'err_upstream', detail: redactSecrets(String(err)) }
}
