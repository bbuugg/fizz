/** 服务端原生历史信封；payload 由 Agent 解释，契约层不加载任何 Agent SDK。 */
import type { AgentChatMessage, AgentMessagePart } from './types'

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

/** 原生正文只保存一份；layout 仅记录展示顺序和 Fizz 的业务补充信息。 */
type StoredPart = { native: number; extra?: ObjectValue; omit?: string[] } | { domain: AgentMessagePart }
type StoredMessage = Omit<AgentChatMessage, 'parts' | typeof NATIVE_HISTORY> & {
  content: { native: NativeHistory; layout: StoredPart[] } | { domain: AgentMessagePart[] }
}
export interface ConversationHistoryFile {
  version: 1
  timeline: StoredMessage[]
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

export function encodeConversationHistory(messages: readonly AgentChatMessage[]): ConversationHistoryFile {
  return { version: 1, timeline: messages.map(message => {
    // 不接受客户端同名 JSON 属性。只有服务端 Symbol 能带入原生消息。
    const { parts, [NATIVE_HISTORY]: history, ...metadata } = message
    delete (metadata as ObjectValue)._piTurn
    if (!history) return { ...metadata, content: { domain: parts } }
    if (!isNativeHistory(history)) throw new Error('原生对话记录格式错误')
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
    return { ...metadata, content: { native: history, layout } }
  }) }
}

export function decodeConversationHistory(raw: unknown): AgentChatMessage[] {
  if (!object(raw) || raw.version !== 1 || !Array.isArray(raw.timeline)) {
    throw new Error('不支持的会话历史格式，请新建会话；旧历史不会自动迁移或删除')
  }
  const ids = new Set<string>()
  return raw.timeline.map(value => {
    if (!object(value) || typeof value.id !== 'string' || !value.id || ids.has(value.id) ||
        (value.role !== 'assistant' && value.role !== 'user') || typeof value.createdAt !== 'number' || !object(value.content)) {
      throw new Error('会话时间线格式错误')
    }
    ids.add(value.id)
    const { content, ...metadata } = value
    let parts: AgentMessagePart[]
    let history: NativeHistory | undefined
    if (Object.hasOwn(content, 'native')) {
      if (!isNativeHistory(content.native) || !Array.isArray(content.layout)) throw new Error('原生对话记录格式错误')
      history = content.native
      const projected = nativeHistoryParts(history)
      parts = content.layout.map(ref => {
        if (!object(ref)) throw new Error('原生消息展示引用格式错误')
        if (Object.hasOwn(ref, 'domain')) {
          if (!object(ref.domain) || typeof ref.domain.type !== 'string') throw new Error('业务消息格式错误')
          return ref.domain as AgentMessagePart
        }
        if (!Number.isSafeInteger(ref.native) || !projected[ref.native as number] ||
            (ref.extra !== undefined && !object(ref.extra))) throw new Error('原生消息展示引用失效')
        if (ref.omit !== undefined && (!Array.isArray(ref.omit) || !ref.omit.every(k => typeof k === 'string' && k !== 'type'))) throw new Error('原生消息展示引用格式错误')
        const part = { ...projected[ref.native as number]!, ...(ref.extra as ObjectValue | undefined) } as ObjectValue
        for (const key of (ref.omit ?? []) as string[]) delete part[key]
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
}
