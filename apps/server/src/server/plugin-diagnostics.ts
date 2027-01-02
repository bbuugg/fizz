/** 每个运行实例单独绑定日志出口；只保留脱敏后的短文本，不留请求、堆栈或配置对象。 */
import type { PluginDiagnostics, PluginLogEntry } from '@fizz/plugin/plugin-diagnostics'
import type { PluginLogRecord, PluginDescriptor } from '@fizz/plugin'

type Bucket = { entries: Set<PluginLogEntry>; lastError?: PluginLogEntry }
const buckets = new Map<string, Bucket>()
const order = new Map<PluginLogEntry, Bucket>()

export function clearPluginDiagnostics(id: string): void {
  const bucket = buckets.get(id)
  if (!bucket) return
  for (const entry of bucket.entries) order.delete(entry)
  buckets.delete(id)
}

export function readPluginDiagnostics(id: string): PluginDiagnostics {
  const bucket = buckets.get(id)
  return { entries: [...(bucket?.entries ?? [])].reverse(), lastError: bucket?.lastError }
}

function append(id: string, entry: PluginLogEntry): void {
  const bucket: Bucket = buckets.get(id) ?? { entries: new Set() }
  buckets.delete(id)
  buckets.set(id, bucket)
  if (buckets.size > 128) clearPluginDiagnostics(buckets.keys().next().value!)
  bucket.entries.add(entry)
  order.set(entry, bucket)
  if (entry.level === 'error') bucket.lastError = entry
  if (bucket.entries.size > 200) {
    const oldest = bucket.entries.values().next().value!
    bucket.entries.delete(oldest)
    order.delete(oldest)
  }
  if (order.size > 2000) {
    const [oldest, owner] = order.entries().next().value!
    owner.entries.delete(oldest)
    order.delete(oldest)
  }
}

// 对密钥字典递归收集值；只在挂载时读取一次，轮换后旧实例仍使用自己的掩码。
function secretValues(config: unknown, settings: PluginDescriptor['manifest']['settings'], secretIds: string[]) {
  const secrets = new Set<string>()
  const visit = (value: unknown) => {
    if (typeof value === 'string' && value) secrets.add(value)
    else if (value && typeof value === 'object') Object.values(value).forEach(visit)
  }
  for (const [key, value] of Object.entries(config ?? {})) {
    if (!secretIds.includes(key) && !settings?.some(s => s.id === key && s.secret) &&
        !/secret|token|passw|api[_-]?key|credential|private[_-]?key/i.test(key)) continue
    visit(value)
    // 加密 keyvalue 由 domain 解密为 JSON 字符串，插件通常只打印其中一项。
    if (typeof value === 'string' && value.trimStart().startsWith('{')) {
      try { visit(JSON.parse(value)) } catch { /* 非 JSON 仍按原串遮盖 */ }
    }
  }
  return [...secrets].sort((a, b) => b.length - a.length)
}

export function createPluginDiagnostics(id: string, config: unknown, settings: PluginDescriptor['manifest']['settings'], secretIds: string[] = []) {
  const secrets = secretValues(config, settings, secretIds)
  function clean(value: unknown): string {
    if (value instanceof Error) value = value.message
    if (typeof value !== 'string') return typeof value === 'object' ? '[object]' : String(value)
    if (value.length > 8192 || /-----BEGIN .*PRIVATE KEY-----/.test(value)) return '[omitted]'
    let text = value
    for (const secret of secrets) text = text.replaceAll(secret, '***')
    return text.replace(/(\b[\w+.-]{1,32}:\/\/)[^/\s@]+@/gi, '$1***@')
      .replace(/\b(bearer|basic)\s+[^\s,;]+/gi, '$1 ***')
      .replace(/((?:authorization|cookie|token|secret|password|api[_-]?key|credential|signature)["']?\s*[:=]\s*)[^\r\n]*/gi, '$1***')
      .replace(/\bsk-[\w-]{8,}/g, '***').slice(0, 1024)
  }
  function log(record: PluginLogRecord) {
    const message = record.args.slice(0, 8).map(clean).join(' ').slice(0, 1024)
    append(id, { at: Date.now(), level: record.level, source: record.path.endsWith(':process') ? 'process' : 'plugin', message })
  }
  async function trace<T>(source: 'load' | 'mount' | 'rpc', run: () => Promise<T>, method?: string): Promise<T> {
    const start = Date.now()
    try {
      const result = await run()
      if (source === 'mount') append(id, { at: Date.now(), level: 'info', source, message: 'OK', durationMs: Date.now() - start })
      return result
    } catch (error) {
      append(id, { at: Date.now(), level: 'error', source, message: clean(error),
        durationMs: Date.now() - start, method: method ? clean(method).slice(0, 100) : undefined })
      throw error
    }
  }
  return { log, trace }
}
