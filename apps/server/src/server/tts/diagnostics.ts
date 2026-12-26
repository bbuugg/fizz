/** TTS 错误跨进程前后的诊断：保留 cause/code，限制体积，不记录待合成正文或 URL 凭据。 */
export function ttsDiagnostic(error: unknown, privateText?: string): string {
  const seen = new Set<unknown>()
  const describe = (value: unknown, depth: number): string => {
    if (depth > 4 || seen.has(value)) return ''
    seen.add(value)
    if (!value || typeof value !== 'object') return String(value ?? '')
    const e = value as Record<string, unknown>
    const main = typeof e.stack === 'string' && e.stack.trim() ? e.stack :
      [e.name, e.message, e.code].filter(v => typeof v === 'string' && v.trim()).join(': ')
    const fields = ['code', 'errno', 'syscall', 'hostname', 'address', 'port', 'status', 'statusCode']
      .filter(key => typeof e[key] === 'string' || typeof e[key] === 'number')
      .map(key => `${key}=${String(e[key])}`).join(' ')
    const causes = [e.cause, ...(Array.isArray(e.errors) ? e.errors.slice(0, 5) : [])]
      .filter(v => v !== undefined).map(v => describe(v, depth + 1)).filter(Boolean)
    return [main || '上游未提供错误说明', fields, ...causes.map(cause => `cause: ${cause}`)].filter(Boolean).join('\n').slice(0, 12000)
  }
  let result = describe(error, 0) || '上游未提供错误说明'
  if (privateText) {
    result = result.split(privateText).join('[合成文本已隐藏]')
    result = result.split(JSON.stringify(privateText).slice(1, -1)).join('[合成文本已隐藏]')
  }
  return result
    .replace(/(\b(?:https?|wss?):\/\/)[^\s/]+@/gi, '$1***@')
    .replace(/([?&][^\s=&#]+)=([^\s&#]*)/g, '$1=***')
    .replace(/(\b(?:authorization|api[_-]?key|token|secret|password)\s*[:=]\s*)(?:Bearer\s+)?[^\s,;]+/gi, '$1***')
    .slice(0, 12000)
}

/** 即使插件忽略 signal 也要结束等待；取消只通知插件，不能让迟到结果成为成功。 */
export async function awaitTts<T>(run: () => Promise<T> | T, signal: AbortSignal): Promise<T> {
  let onAbort!: () => void
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason instanceof Error ? signal.reason : new Error('语音合成已取消'))
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
  })
  try {
    if (signal.aborted) return await aborted
    return await Promise.race([Promise.resolve().then(run), aborted])
  } finally { signal.removeEventListener('abort', onAbort) }
}
