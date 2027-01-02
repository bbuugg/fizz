/** Pi 原生消息是真源；Fizz 只提供稳定的时间线身份与压缩锚点。 */
import { createHash, randomUUID } from 'node:crypto'
import type { Message } from '@earendil-works/pi-ai'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { calculateContextTokens, convertToLlm, DEFAULT_COMPACTION_SETTINGS, estimateTokens, shouldCompact, SessionManager, type AgentSession, type ExtensionRunner, type FileEntry } from '@earendil-works/pi-coding-agent'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import { NATIVE_HISTORY, type NativeHistory, type NativeSessionFile, type NativeTurnHistory } from '@fizz/workspace/native-history'
import { LOOP_GUARD_MARKER, STEP_CONTEXT_MARKER } from './step-context'
import { bindNativeSource, projectedNativeSource, projectedSummary } from './model-messages'

// 只保存请求前缀指纹。编辑、截断或压缩改写前缀后，旧 usage 仍可用于账单，但不能用于触发压缩。
const measuredPrefixes = new WeakMap<AssistantMessage, string>()
function prefixDigest(messages: Message[]) {
  const hash = createHash('sha256')
  for (const m of messages) {
    if (m.role === 'system') continue
    // 步骤提醒每步原位替换且不落盘，不属于持久历史。
    if (m.role === 'user' && typeof m.content === 'string' &&
        (m.content.startsWith(STEP_CONTEXT_MARKER) || m.content.startsWith(LOOP_GUARD_MARKER))) continue
    const content = m.role === 'assistant' ? visible(m) : typeof m.content === 'string'
      ? [{ type: 'text', text: m.content }] : m.content
    hash.update(JSON.stringify([m.role, m.role === 'toolResult' ? m.toolCallId : null, content]))
  }
  return hash.digest('hex')
}

// SDK 未从根入口导出 estimateProjectedContextTokens。按同一规则从最后一条有效
// usage 往后补估；编辑或压缩后的旧测量不得作为新前缀的基准。
export function piContextMeasurement(messages: Message[]): { tokens: number; measured: boolean } {
  let trustUsage = true
  let tokens = 0
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!
    if (trustUsage && m.role === 'assistant' && m.stopReason !== 'aborted' && m.stopReason !== 'error') {
      const measured = m.usage && calculateContextTokens(m.usage)
      if (measured > 0) {
        if (measuredPrefixes.get(m) === prefixDigest(messages.slice(0, i))) {
          return { tokens: measured + tokens, measured: true }
        }
        trustUsage = false
      }
    }
    tokens += estimateTokens(m)
  }
  return { tokens, measured: false }
}

export function piContextTokens(messages: Message[]) {
  return piContextMeasurement(messages).tokens
}

export function piCompactionPolicy(window: number) {
  // 小窗口最多预留一半，避免空会话也一直触发压缩。
  const defaults = DEFAULT_COMPACTION_SETTINGS
  const valid = Number.isFinite(window) && window > 0
  const reserveTokens = valid ? Math.min(defaults.reserveTokens, Math.floor(window / 2)) : 0
  const threshold = valid ? window - reserveTokens : 0
  // 仅当窗口无法同时容纳预留和默认尾部时，才缩减保留量。
  const keepRecentTokens = !valid ? 0 : threshold >= defaults.keepRecentTokens ? defaults.keepRecentTokens : Math.floor(threshold / 2)
  const settings = { ...defaults, reserveTokens, keepRecentTokens }
  return {
    settings,
    threshold,
    shouldCompact: (tokens: number) => valid && Number.isFinite(tokens) && shouldCompact(tokens, window, settings)
  }
}

type Entry = ReturnType<SessionManager['getBranch']>[number]
type Custom = Extract<Entry, { type: 'custom' | 'custom_message' }>
export interface PiSessionState {
  extensionDir?: string
  id?: string
  history: AgentChatMessage[]
  /** 扁平 Pi 会话快照（v2 history.json 的 session）；有它时直接加载原生会话，不再从消息分桶重建。 */
  session?: NativeSessionFile
  pending?: NativeTurnHistory
  assistantMessageId?: string
  /** 插话切片改变当前 owner，但外层重试仍从同一个永久回复 ID 派生。 */
  baseAssistantMessageId?: string
  userMessageId?: string
  /** 仅同轮重试共享；消息对象身份改变即失效，不写盘或回填用户原文。 */
  input?: { source: Message; message: Extract<Message, { role: 'user' }> }
  /** 仅用于当前轮续跑；不重复执行 before_agent_start，也不把工具选择带到下一轮。 */
  turn?: { system: string; tools: string[] }
  runner?: ExtensionRunner
  active?: SessionManager
  providerStream?: AgentSession['agent']['streamFunction']
  /** 本轮由 Fizz 自己落盘的压缩条目；引擎折回扩展压缩时跳过，避免重复推送与覆盖锚点。 */
  ownCompactions?: Set<string>
  /** 步骤检查点仅同步宿主内存，回调不可修改；finish 提交独立快照。 */
  onSave?: (state: NativeTurnHistory) => void
}

function identity(state?: PiSessionState) {
  return createHash('sha256').update(state?.id ?? '').digest('hex')
}
function visible(message: AssistantMessage) {
  return message.content.flatMap<unknown>(p => p.type === 'thinking' ? [] : p.type === 'toolCall'
    ? [[p.id, p.name, p.arguments]] : p.text.trim() ? [p.text] : [])
}

export function piHistory(state?: PiSessionState, config?: { id: string; kind: string; baseURL?: string; model: string; apiStyle?: string }) {
  const endpoint = config && createHash('sha256').update(JSON.stringify([config.id, config.kind, config.baseURL, config.model, config.apiStyle])).digest('hex')
  const session = identity(state)
  const pending: NativeTurnHistory = state?.pending ?? {}
  if (state) state.pending = pending
  let owner = state?.assistantMessageId ?? randomUUID()
  const records = [...(state?.history ?? []).flatMap(m => m[NATIVE_HISTORY] ? [m[NATIVE_HISTORY]!] : []), ...Object.values(pending)]
  const validCustom = (entry: unknown): entry is Custom => !!entry && typeof entry === 'object' &&
    ('type' in entry) && (entry.type === 'custom' || entry.type === 'custom_message')
  const custom = records.flatMap(r => r.custom).filter(validCustom)
  let manager = SessionManager.inMemory(undefined, state?.id ? { id: session } : undefined)
  let initial = 0
  /** 已从扁平 Pi 会话条目直接加载：seed() 不再按 Fizz 消息重建。 */
  let preloaded = false
  const storedEntries = state?.session?.entries
  if (Array.isArray(storedEntries) && storedEntries.length > 0) {
    const header = manager.getHeader()!
    const normalized: FileEntry[] = [header]
    const seen = new Set<string>()
    let parentId: string | null = null
    for (const raw of storedEntries) {
      if (!raw || typeof raw !== 'object') continue
      const entry = raw as Entry
      const id = typeof entry.id === 'string' && entry.id && !seen.has(entry.id) ? entry.id : randomUUID()
      seen.add(id)
      normalized.push({ ...entry, id, parentId } as Entry)
      parentId = id
    }
    manager = SessionManager.inMemory(undefined, { id: session }, normalized)
    initial = manager.getEntries().length
    preloaded = true
  }
  function bucket(id = owner): NativeHistory {
    return pending[id] ??= { session, endpoint, messages: [], custom: [] }
  }
  function save(final = false) {
    if (state) state.onSave?.(final ? structuredClone(pending) : pending)
  }
  let requestPrefix: string | undefined
  let transformed = state?.input
  const captured = new WeakSet<object>()
  return {
    get manager() { return manager },
    steer(userId: string, assistantId: string) {
      owner = assistantId
      if (state) { state.userMessageId = userId; state.assistantMessageId = assistantId }
    },
    recordInput(message: Extract<Message, { role: 'user' }>) {
      const id = state?.userMessageId ?? state?.history.at(-1)?.id
      if (!id) return
      const target = bucket(id)
      // 重试 input hook 不能多造一条用户记录；展示原文及附件引用仍归 Fizz。
      const entry = manager.getBranch().findLast(e => e.type === 'message' && e.message === message)
      target.messages = [{ id: target.messages[0]?.id ?? entry?.id ?? randomUUID(), message: structuredClone(message) }]
      bindNativeSource(message, target, target.messages[0]!)
      save()
    },
    setInput(source: Message, message: Extract<Message, { role: 'user' }>) {
      transformed = { source, message: structuredClone(message) }
      if (state) state.input = transformed
      this.recordInput(message)
    },
    restore(input: Message[], messages: Message[]) {
      return input.map((m, index) => {
        const source = messages[index]!
        if (m.role === 'user' && transformed?.source === source) return structuredClone(transformed.message)
        if (m.role !== 'assistant') return m
        const provenance = projectedNativeSource(source)
        if (!provenance && captured.has(source)) return m
        if (provenance?.history.session === session && provenance.history.endpoint === endpoint) {
          if (provenance.entry.prefix) measuredPrefixes.set(m, provenance.entry.prefix)
          return m
        }
        // 换模型/网关/会话时保留内容与工具协议，不借用上游绑定的签名或 usage 测量。
        const content: AssistantMessage['content'] = m.content.filter(p => p.type !== 'thinking').map(p =>
          p.type === 'text' ? { type: 'text' as const, text: p.text } : p)
        return { ...m, content }
      })
    },
    requestContext(input: Message[], messages: Message[]) {
      // 自定义消息与仅供扩展读取的 custom 日志不同。只发送当前原生投影中仍可见的消息。
      const projection = manager.buildSessionProjection().messages
      const extra = convertToLlm(projection.filter(m => m.role === 'custom'))
      const summary = messages.length && projectedSummary(messages[0]!)
      const checkpoint = summary && projection.find(m => m.role === 'compactionSummary' && m.summary === summary)
      const current = checkpoint ? [...convertToLlm([checkpoint]), ...input.slice(1)] : input
      if (!extra.length) return current
      const last = current.at(-1)?.role === 'user' ? current.length - 1 : current.length
      return [...current.slice(0, last), ...extra, ...current.slice(last)]
    },
    seed(messages: Message[], projected: Message[]) {
      if (preloaded) return
      const summary = messages.length && projectedSummary(messages[0]!)
      const previous = summary && records.map(r => r.compaction as Extract<Entry, { type: 'compaction' }> | undefined).findLast(c => c?.summary === summary)
      let first: string | undefined
      let parentId: string | null = null
      const entries: FileEntry[] = [manager.getHeader()!]
      const used = new Set<string>()
      const append = (entry: Entry) => {
        const id = used.has(entry.id) ? randomUUID() : entry.id
        entries.push({ ...entry, id, parentId } as Entry)
        parentId = id
        used.add(id)
        return id
      }
      for (let i = summary ? 1 : 0; i < projected.length; i++) {
        const m = projected[i]!
        const native = projectedNativeSource(messages[i]!)
        const id = append({ type: 'message', id: native?.entry.id ?? randomUUID(), parentId,
          timestamp: new Date(Number.isFinite(m.timestamp) ? m.timestamp : 0).toISOString(), message: m })
        first ??= id
      }
      manager = SessionManager.inMemory(undefined, { id: session }, entries)
      if (summary) manager.appendCompaction(summary, first ?? null, previous ? previous.tokensBefore : 0,
        previous ? previous.details : undefined, previous ? previous.fromHook : undefined, previous ? previous.usage : undefined)
      const checkpoint = summary ? records.findLastIndex(r => (r.compaction as { summary?: string } | undefined)?.summary === summary) : -1
      const retained = new Set(checkpoint < 0 ? custom : records.slice(checkpoint).flatMap(r => r.custom).filter(validCustom))
      for (const entry of custom) {
        if (entry.type === 'custom') manager.appendCustomEntry(entry.customType, entry.data)
        else if (entry.type === 'custom_message' && retained.has(entry)) manager.appendCustomMessageEntry(entry.customType, entry.content, entry.display, entry.details)
      }
      initial = manager.getEntries().length
    },
    bindRequest(messages: Message[]) {
      requestPrefix = prefixDigest(messages)
    },
    record(message: Message) {
      if (captured.has(message)) return
      captured.add(message)
      if (message.role === 'assistant' && requestPrefix) measuredPrefixes.set(message, requestPrefix)
      const entry = manager.getBranch().findLast(e => e.type === 'message' && e.message === message)
      const target = bucket()
      const native = { id: entry?.id ?? randomUUID(), message: structuredClone(message),
        ...(message.role === 'assistant' && requestPrefix ? { prefix: requestPrefix } : {}) }
      target.messages.push(native)
      bindNativeSource(message, target, native)
      save()
    },
    finish(compaction?: Extract<Entry, { type: 'compaction' }>) {
      const target = bucket()
      if (compaction) target.compaction = compaction
      const entries = manager.getEntries()
      target.custom.push(...entries.slice(initial).filter((e): e is Custom => e.type === 'custom' || e.type === 'custom_message'))
      initial = entries.length
      save(true)
    }
  }
}
