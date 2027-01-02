/** 服务端原生历史信封；payload 由 Agent 解释，契约层不加载任何 Agent SDK。 */
import type { AgentChatMessage, AgentMessagePart } from './message-types'

export const NATIVE_HISTORY = Symbol.for('fizz.native-history.v1')
export interface NativeHistoryEntry {
  id: string
  message: unknown
  /** 原生 usage 对应的请求前缀；不是正文，也不随客户端视图发送。 */
  prefix?: string
}
export interface NativeHistory {
  session: string
  endpoint?: string
  messages: NativeHistoryEntry[]
  custom: unknown[]
  compaction?: unknown
}
/** 用展示消息的永久 ID 绑定原生记录，插话不再靠正文或工具批次猜归属。 */
export type NativeTurnHistory = Record<string, NativeHistory>

type ObjectValue = Record<string, unknown>
function object(value: unknown): value is ObjectValue {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** 只校验磁盘边界；模型 API 的完整语义由 packages/agent 校验。 */
export function isNativeHistory(value: unknown): value is NativeHistory {
  if (!object(value) || typeof value.session !== 'string' ||
      (value.endpoint !== undefined && typeof value.endpoint !== 'string') ||
      !Array.isArray(value.messages) || !Array.isArray(value.custom)) return false
  const ids = new Set<string>()
  return value.messages.every(entry => {
    if (!object(entry) || typeof entry.id !== 'string' || !entry.id || ids.has(entry.id) ||
        (entry.prefix !== undefined && typeof entry.prefix !== 'string') || !object(entry.message)) return false
    ids.add(entry.id)
    const m = entry.message
    if (!['user', 'assistant', 'toolResult'].includes(String(m.role)) || typeof m.timestamp !== 'number') return false
    if (m.role === 'user' && typeof m.content === 'string') return true
    if (!Array.isArray(m.content) || !m.content.every(p => object(p) && (
      (p.type === 'text' && typeof p.text === 'string') ||
      (p.type === 'thinking' && typeof p.thinking === 'string') ||
      (p.type === 'toolCall' && typeof p.id === 'string' && typeof p.name === 'string' && object(p.arguments)) ||
      (p.type === 'image' && typeof p.data === 'string' && typeof p.mimeType === 'string')
    ))) return false
    return m.role === 'assistant' ? typeof m.api === 'string' && typeof m.provider === 'string' &&
      typeof m.model === 'string' && object(m.usage) && typeof m.stopReason === 'string'
      : m.role !== 'toolResult' || (typeof m.toolCallId === 'string' && typeof m.toolName === 'string' && typeof m.isError === 'boolean')
  })
}

/**
 * 磁盘 v2：Pi 原生条目按**单份扁平列表**保存，时间线只留业务注解与条目引用。
 * 旧版按消息分桶的 NativeHistory 信封不再读取，也不做迁移。
 */
export interface NativeSessionFile {
  /** Pi 会话 id（进程内身份，不是会话 UUID）。 */
  id: string
  /** Pi SessionEntry 列表（不含 header）；模型语义由 packages/agent 解释。 */
  entries: unknown[]
}
type NativeMessageRef = {
  /** 这条展示消息拥有的原生条目 id（按写入顺序）。 */
  entryIds: string[]
  /** 生成这些条目时的会话 / 端点身份，用于切换端点时不借用签名与测量。 */
  session: string
  endpoint?: string
  /** 助手消息 usage 对应的请求前缀（entryId → 摘要），不是正文。 */
  prefixes?: Record<string, string>
}
type StoredPart = { native: number; extra?: ObjectValue; omit?: string[] } | { domain: AgentMessagePart }
type StoredMessage = Omit<AgentChatMessage, 'parts' | typeof NATIVE_HISTORY> & {
  content: { domain: AgentMessagePart[] } | { native: NativeMessageRef; layout: StoredPart[] }
}
export interface ConversationHistoryFile {
  version: 2
  timeline: StoredMessage[]
  session: NativeSessionFile | null
}
/** 会话消息数组上的扁平 Pi 会话快照（进程内，不随浏览器 JSON 发送）。 */
export const NATIVE_SESSION = Symbol.for('fizz.native-session.v2')
export type AgentChatMessageList = AgentChatMessage[] & { [NATIVE_SESSION]?: NativeSessionFile }

export function nativeSessionOf(messages: readonly AgentChatMessage[]): NativeSessionFile | undefined {
  return (messages as AgentChatMessageList)[NATIVE_SESSION]
}

export function withNativeSession<T extends AgentChatMessage[]>(messages: T, session: NativeSessionFile | null): T {
  if (session) Object.defineProperty(messages, NATIVE_SESSION, { value: session, enumerable: false, configurable: true, writable: true })
  return messages
}

function toolOutput(content: unknown): unknown {
  if (!Array.isArray(content)) return ''
  if (content.some(p => object(p) && p.type === 'image')) return { type: 'tool-content', content }
  return content.flatMap(p => object(p) && p.type === 'text' ? [p.text] : []).join('\n')
}

/** 界面 parts 是原生消息的投影，不是另一份模型历史。 */
export function nativeHistoryParts(history: NativeHistory): AgentMessagePart[] {
  const parts: AgentMessagePart[] = []
  const calls = new Map<string, Extract<AgentMessagePart, { type: 'tool-call' }>>()
  for (const entry of history.messages) {
    const m = entry.message as ObjectValue
    if (m.role === 'toolResult') {
      const call = calls.get(String(m.toolCallId))
      if (call) { call.output = toolOutput(m.content); call.isError = m.isError === true }
      continue
    }
    if (typeof m.content === 'string') { parts.push({ type: 'text', text: m.content }); continue }
    for (const p of m.content as ObjectValue[]) {
      if (p.type === 'text' || p.type === 'thinking') {
        const type = p.type === 'text' ? 'text' : 'reasoning'
        const text = String(p.type === 'text' ? p.text : p.thinking)
        const last = parts.at(-1)
        if (last?.type === type) last.text += text
        else parts.push({ type, text })
      }
      else if (p.type === 'toolCall') {
        const part: Extract<AgentMessagePart, { type: 'tool-call' }> = {
          type: 'tool-call', toolCallId: String(p.id), toolName: String(p.name), input: p.arguments
        }
        calls.set(part.toolCallId, part)
        parts.push(part)
      }
    }
  }
  if (object(history.compaction) && typeof history.compaction.summary === 'string') {
    parts.push({ type: 'compaction-summary', text: history.compaction.summary })
  }
  return parts
}

/** 原生助手正文是权威，流式副本只能提供业务注解，不能反向覆盖正文或工具入参。 */
function assistantProjection(parts: AgentMessagePart[], projected: AgentMessagePart[]): AgentMessagePart[] {
  const result: AgentMessagePart[] = []
  const merged = projected.map(part => {
    const view = parts.find(p => p.type === part.type && (part.type !== 'tool-call' ||
      (p.type === 'tool-call' && p.toolCallId === part.toolCallId)))
    if (!view) return part
    const annotation = { ...view, ...part }
    if (part.type === 'tool-call' && view.type === 'tool-call' && Object.hasOwn(view, 'output')) {
      // 结构化界面结果与模型收到的文本可能不同；这是业务注解，不是第二份模型记录。
      Object.assign(annotation, { output: view.output })
    }
    return annotation as AgentMessagePart
  })
  let cursor = 0
  for (const part of parts) {
    if (!['text', 'reasoning', 'tool-call', 'compaction-summary'].includes(part.type)) {
      result.push(part)
      continue
    }
    const next = merged.findIndex((p, i) => i >= cursor && p.type === part.type &&
      (part.type !== 'tool-call' || (p.type === 'tool-call' && p.toolCallId === part.toolCallId)))
    if (next >= 0) {
      result.push(...merged.slice(cursor, next + 1))
      cursor = next + 1
    } else if (part.type === 'compaction-summary') result.push(part) // 失败的摘要块没有原生 checkpoint。
  }
  result.push(...merged.slice(cursor))
  return result
}

/** 同步服务端热缓存与落盘投影，不能刷新前后各显示一份不同正文。 */
export function projectNativeConversationMessage(message: AgentChatMessage): AgentChatMessage {
  const history = message[NATIVE_HISTORY]
  if (message.role !== 'assistant' || !history?.messages.length) return message
  return { ...message, parts: assistantProjection(message.parts, nativeHistoryParts(history)) }
}

type EntryRecord = { id: string; value: ObjectValue }
function entryOf(value: unknown, fallbackId: string): EntryRecord {
  if (object(value) && typeof value.id === 'string' && value.id) return { id: value.id, value }
  return { id: fallbackId, value: { ...(object(value) ? value : {}), id: fallbackId } }
}


/** 从时间线的原生消息分桶构建扁平 Pi 会话快照（与 encode 的条目顺序一致）。 */
export function buildNativeSession(messages: readonly AgentChatMessage[]): NativeSessionFile | null {
  const entries: ObjectValue[] = []
  const usedEntryIds = new Set<string>()
  let sessionId = ''
  let counter = 0
  const uniqueId = (preferred: string): string => {
    let id = preferred || `entry-${counter++}`
    while (usedEntryIds.has(id)) id = `entry-${counter++}`
    usedEntryIds.add(id)
    return id
  }
  for (const message of messages) {
    const history = message[NATIVE_HISTORY]
    if (!history) continue
    if (!isNativeHistory(history)) throw new Error('原生对话记录格式错误')
    sessionId ||= history.session
    for (const native of history.messages) {
      const id = uniqueId(native.id)
      const nativeMessage = object(native.message) ? native.message : {}
      const timestamp = typeof nativeMessage.timestamp === 'number' && Number.isFinite(nativeMessage.timestamp) ? nativeMessage.timestamp : 0
      entries.push({ type: 'message', id, parentId: null, timestamp: new Date(timestamp).toISOString(), message: native.message })
    }
    for (const raw of history.custom) {
      const record = entryOf(raw, `custom-${counter++}`)
      entries.push({ ...record.value, id: uniqueId(record.id) })
    }
    if (history.compaction !== undefined && history.compaction !== null) {
      const record = entryOf(history.compaction, `compaction-${counter++}`)
      entries.push({ ...record.value, id: uniqueId(record.id) })
    }
  }
  return sessionId ? { id: sessionId, entries } : null
}

export function encodeConversationHistory(messages: readonly AgentChatMessage[]): ConversationHistoryFile {
  const attached = nativeSessionOf(messages)
  const entries: ObjectValue[] = []
  const usedEntryIds = new Set<string>()
  let sessionId = ''
  let counter = 0
  const uniqueId = (preferred: string): string => {
    let id = preferred || `entry-${counter++}`
    while (usedEntryIds.has(id)) id = `entry-${counter++}`
    usedEntryIds.add(id)
    return id
  }
  const timeline: StoredMessage[] = messages.map(message => {
    // 不接受客户端同名 JSON 属性。只有服务端 Symbol 能带入原生消息。
    const { parts, [NATIVE_HISTORY]: history, ...metadata } = message
    delete (metadata as ObjectValue)._piTurn
    if (!history) return { ...metadata, content: { domain: parts } }
    if (!isNativeHistory(history)) throw new Error('原生对话记录格式错误')
    sessionId ||= history.session
    const entryIds: string[] = []
    const prefixes: Record<string, string> = {}
    for (const native of history.messages) {
      const id = uniqueId(native.id)
      if (native.prefix !== undefined) prefixes[id] = native.prefix
      entryIds.push(id)
      const nativeMessage = object(native.message) ? native.message : {}
      const timestamp = typeof nativeMessage.timestamp === 'number' && Number.isFinite(nativeMessage.timestamp) ? nativeMessage.timestamp : 0
      entries.push({ type: 'message', id, parentId: null, timestamp: new Date(timestamp).toISOString(), message: native.message })
    }
    for (const raw of history.custom) {
      const record = entryOf(raw, `custom-${counter++}`)
      const id = uniqueId(record.id)
      entryIds.push(id)
      entries.push({ ...record.value, id })
    }
    if (history.compaction !== undefined && history.compaction !== null) {
      const record = entryOf(history.compaction, `compaction-${counter++}`)
      const id = uniqueId(record.id)
      entryIds.push(id)
      entries.push({ ...record.value, id })
    }
    const projected = nativeHistoryParts(history)
    const used = new Set<number>()
    const view = message.role === 'assistant' && history.messages.length ? assistantProjection(parts, projected) : parts
    const layout: StoredPart[] = view.map(part => {
      const index = projected.findIndex((candidate, i) => !used.has(i) && candidate.type === part.type && (
        candidate.type === 'tool-call' && part.type === 'tool-call' ? candidate.toolCallId === part.toolCallId
          : 'text' in candidate && 'text' in part && candidate.text === part.text
      ))
      if (index < 0) return { domain: part }
      used.add(index)
      const extra = { ...part } as ObjectValue
      for (const [key, value] of Object.entries(projected[index]!)) {
        if (JSON.stringify(extra[key]) === JSON.stringify(value)) delete extra[key]
      }
      const omit = Object.keys(projected[index]!).filter(key => !Object.hasOwn(part, key))
      return { native: index, ...(Object.keys(extra).length ? { extra } : {}), ...(omit.length ? { omit } : {}) }
    })
    const ref: NativeMessageRef = {
      entryIds,
      session: history.session,
      ...(history.endpoint !== undefined ? { endpoint: history.endpoint } : {}),
      ...(Object.keys(prefixes).length ? { prefixes } : {})
    }
    return { ...metadata, content: { native: ref, layout } }
  })
  const session = attached
    ? { id: attached.id, entries: attached.entries }
    : (sessionId ? { id: sessionId, entries } : null)
  return { version: 2, timeline, session }
}

export function decodeConversationHistory(raw: unknown): AgentChatMessage[] {
  if (!object(raw) || raw.version !== 2 || !Array.isArray(raw.timeline)) {
    throw new Error('不支持的会话历史格式，请新建会话；旧历史不会自动迁移或删除')
  }
  const session = raw.session
  let entriesById = new Map<string, ObjectValue>()
  if (session !== null) {
    if (!object(session) || typeof session.id !== 'string' || !Array.isArray(session.entries)) {
      throw new Error('原生会话记录格式错误')
    }
    for (const entry of session.entries) {
      if (!object(entry) || typeof entry.id !== 'string' || !entry.id) throw new Error('原生会话条目格式错误')
      if (entriesById.has(entry.id)) throw new Error('原生会话条目重复')
      entriesById.set(entry.id, entry)
    }
  }
  const ids = new Set<string>()
  const decoded = raw.timeline.map(value => {
    if (!object(value) || typeof value.id !== 'string' || !value.id || ids.has(value.id) ||
        (value.role !== 'assistant' && value.role !== 'user') || typeof value.createdAt !== 'number' || !object(value.content)) {
      throw new Error('会话时间线格式错误')
    }
    ids.add(value.id)
    const { content, ...metadata } = value
    let parts: AgentMessagePart[]
    let history: NativeHistory | undefined
    if (Object.hasOwn(content, 'native')) {
      const ref = content.native
      if (!object(ref) || typeof ref.session !== 'string' ||
          (ref.endpoint !== undefined && typeof ref.endpoint !== 'string') ||
          !Array.isArray(ref.entryIds) || !ref.entryIds.every(id => typeof id === 'string') ||
          (ref.prefixes !== undefined && (!object(ref.prefixes) || !Object.values(ref.prefixes).every(v => typeof v === 'string'))) ||
          !Array.isArray(content.layout)) throw new Error('原生对话记录格式错误')
      const nativeMessages: NativeHistoryEntry[] = []
      const custom: unknown[] = []
      let compaction: unknown
      const prefixes = (ref.prefixes ?? {}) as Record<string, string>
      for (const entryId of ref.entryIds as string[]) {
        const entry = entriesById.get(entryId)
        if (!entry) throw new Error('原生消息展示引用失效')
        if (entry.type === 'message') {
          nativeMessages.push({ id: entry.id as string, message: entry.message,
            ...(prefixes[entryId] !== undefined ? { prefix: prefixes[entryId] } : {}) })
        } else if (entry.type === 'custom' || entry.type === 'custom_message') {
          // custom 条目按原样还原（含其 id/parentId 等 Pi 字段）。
          custom.push(entry)
        } else if (entry.type === 'compaction') {
          compaction = entry
        } else {
          throw new Error('原生消息展示引用失效')
        }
      }
      history = { session: ref.session, ...(ref.endpoint !== undefined ? { endpoint: ref.endpoint } : {}),
        messages: nativeMessages, custom, ...(compaction !== undefined ? { compaction } : {}) }
      const projected = nativeHistoryParts(history)
      parts = content.layout.map(item => {
        if (!object(item)) throw new Error('原生消息展示引用格式错误')
        if (Object.hasOwn(item, 'domain')) {
          if (!object(item.domain) || typeof item.domain.type !== 'string') throw new Error('业务消息格式错误')
          return item.domain as AgentMessagePart
        }
        if (!Number.isSafeInteger(item.native) || !projected[item.native as number] ||
            (item.extra !== undefined && !object(item.extra))) throw new Error('原生消息展示引用失效')
        if (item.omit !== undefined && (!Array.isArray(item.omit) || !item.omit.every(k => typeof k === 'string' && k !== 'type'))) throw new Error('原生消息展示引用格式错误')
        const part = { ...projected[item.native as number]!, ...(item.extra as ObjectValue | undefined) } as ObjectValue
        for (const key of (item.omit ?? []) as string[]) delete part[key]
        return part as AgentMessagePart
      })
    } else {
      if (!Array.isArray(content.domain) || !content.domain.every(p => object(p) && typeof p.type === 'string')) {
        throw new Error('业务消息格式错误')
      }
      parts = content.domain as AgentMessagePart[]
    }
    const message = { ...metadata, parts } as unknown as AgentChatMessage
    if (history) message[NATIVE_HISTORY] = history
    return message
  })
  return withNativeSession(decoded, session ? { id: session.id as string, entries: session.entries as unknown[] } : null)
}
