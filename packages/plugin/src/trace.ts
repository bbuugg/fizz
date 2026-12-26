/** 有界、异步、只读诊断总线。没有订阅者不复制内容；单个消费者挂起不会阻塞生产者。 */
import type { AgentTraceBatch, AgentTraceCapture, AgentTraceEvent, AgentTraceTarget } from '@fizz/contracts'
import { currentPluginCallContext } from './call-context'

const secretKey = /api.?key|authorization|password|passwd|secret|cookie|credential|^(?:(?:access|refresh|id)[_-]?)?token$/i
const contentKeys = new Set(['input', 'output', 'text', 'task', 'result', 'command', 'error', 'excerpt', 'message', 'title'])
export function redactTraceText(text: string): string {
  return text.replace(/\b(Bearer|Basic)\s+[^\s"'<>]+/gi, '$1 [REDACTED]')
    .replace(/\bsk-[\w-]+/g, '[REDACTED]')
    .replace(/((?:api[_-]?key|password|secret|access[_-]?token)\s*[=:]\s*)[^\s,;"']+/gi, '$1[REDACTED]')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1[REDACTED]@')
}
/** 深度、键数、字符串长度全有限制；不遍历 token 增量，也不保存 reasoning。 */
export function sanitizeTraceData(value: unknown, mode: AgentTraceCapture, depth = 0, key = '', budget = { nodes: 1024, chars: 20000 }): unknown {
  if (--budget.nodes < 0) return '[SIZE LIMIT]'
  if (/^(reasoning|reasoningText|systemPrompt|headers)$/i.test(key)) return '[OMITTED]'
  if (secretKey.test(key)) return '[REDACTED]'
  if (mode === 'metrics' && contentKeys.has(key)) return '[NOT CAPTURED]'
  if (typeof value === 'string') {
    const limit = Math.min(budget.chars, mode === 'detailed' ? 16384 : 4096)
    budget.chars -= Math.min(value.length, limit)
    return redactTraceText(value.slice(0, limit)) + (value.length > limit ? ` [TRUNCATED ${value.length} chars]` : '')
  }
  if (value == null || typeof value === 'boolean' || typeof value === 'number') return value
  if (depth >= 6) return '[DEPTH LIMIT]'
  if (Array.isArray(value)) return value.slice(0, 64).map(v => sanitizeTraceData(v, mode, depth + 1, key, budget))
  if (typeof value !== 'object') return '[OMITTED]'
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(value).slice(0, 64)) {
    if (k.length > 128) continue
    const descriptor = Object.getOwnPropertyDescriptor(value, k)
    if (descriptor && 'value' in descriptor) out[k] = sanitizeTraceData(descriptor.value, mode, depth + 1, k, budget)
  }
  return out
}
interface Subscriber {
  queue: AgentTraceEvent[]
  dropped: number
  busy: boolean
  closed: boolean
  mode: AgentTraceCapture
  listener: (batch: AgentTraceBatch) => unknown
}
const subscribers = new Set<Subscriber>()
let sequence = 0
let timer: ReturnType<typeof setTimeout> | undefined
function schedule(): void {
  if (timer || ![...subscribers].some(s => !s.busy && s.queue.length)) return
  timer = setTimeout(() => { timer = undefined; flushTrace() }, 100)
  timer.unref?.()
}
export function flushTrace(): void {
  for (const sub of subscribers) {
    if (sub.busy || (!sub.queue.length && !sub.dropped)) continue
    const batch = { events: sub.queue.splice(0, 32), dropped: sub.dropped }
    sub.dropped = 0
    sub.busy = true
    // Promise 调度保证任何插件代码都不在 emitTrace 的同步栈里运行。
    void Promise.resolve().then(() => sub.listener(batch)).catch(() => {
      sub.dropped += batch.events.length + batch.dropped
    }).finally(() => { sub.busy = false; if (!sub.closed) schedule() })
  }
}
export function subscribeTrace(listener: Subscriber['listener'], mode: AgentTraceCapture = 'metrics'): () => void {
  const sub: Subscriber = { queue: [], dropped: 0, busy: false, closed: false, mode, listener }
  subscribers.add(sub)
  return () => { sub.closed = true; sub.queue = []; subscribers.delete(sub) }
}
export function emitTrace(target: AgentTraceTarget | undefined, kind: string, data: Record<string, unknown> = {}): void {
  if (!target || !subscribers.size) return
  const base = {
    conversationId: target.conversationId, requestId: target.requestId,
    workspaceId: target.workspaceId, backend: target.backend, parentToolCallId: target.parentToolCallId,
    version: 1 as const, sequence: ++sequence, at: Date.now(), kind
  }
  for (const sub of subscribers) {
    if (sub.queue.length >= 256) { sub.dropped++; continue }
    try {
      const safe = sanitizeTraceData(data, sub.mode) as Record<string, unknown>
      // 总事件体积兜底，防止嵌套的宽对象撑大 IPC。
      sub.queue.push({ ...base, data: JSON.stringify(safe).length > 24000 ? { truncated: true } : safe })
    } catch { sub.dropped++ }
  }
  schedule()
}
export function hasTraceSubscribers(): boolean { return subscribers.size > 0 }
export function emitCurrentTrace(kind: string, data: Record<string, unknown> = {}): void {
  emitTrace(currentPluginCallContext()?.trace, kind, data)
}
