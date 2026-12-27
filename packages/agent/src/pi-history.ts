/** Pi 只保存 Fizz 无法表达的原生步骤和扩展日志。恢复时以当前可见历史为准，绝不重放旧树。 */
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { ModelMessage } from 'ai'
import type { AssistantMessage, Message } from '@earendil-works/pi-ai'
import { calculateContextTokens, convertToLlm, DEFAULT_COMPACTION_SETTINGS, estimateTokens, shouldCompact, SessionManager, type AgentSession, type ExtensionRunner } from '@earendil-works/pi-coding-agent'
import { PI_TURN_STATE, type AgentChatMessage } from '@fizz/contracts/types'
import { LOOP_GUARD_MARKER, STEP_CONTEXT_MARKER } from './step-context'
import { hasProjectedSource, projectedPiState, projectedSummary } from './model-messages'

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
type RecordData = {
  session: string
  endpoint?: string
  steps: (AssistantMessage & { prefix?: string })[]
  custom: Custom[]
  compaction?: Extract<Entry, { type: 'compaction' }>
}
export interface PiSessionState {
  extensionDir?: string
  id?: string
  history: AgentChatMessage[]
  pending?: string
  /** 仅同轮重试共享；消息对象身份改变即失效，不写盘或回填用户原文。 */
  input?: { source: ModelMessage; message: Extract<Message, { role: 'user' }> }
  /** 仅用于当前轮续跑；不重复执行 before_agent_start，也不把工具选择带到下一轮。 */
  turn?: { system: string; tools: string[] }
  runner?: ExtensionRunner
  active?: SessionManager
  providerStream?: AgentSession['agent']['streamFunction']
  /** 本轮由 Fizz 自己落盘的压缩条目；引擎折回扩展压缩时跳过，避免重复推送与覆盖锚点。 */
  ownCompactions?: Set<string>
  onSave?: (state: string) => void
}

function identity(state?: PiSessionState) {
  return createHash('sha256').update(state?.id ?? '').digest('hex')
}
function decode(raw: string | undefined, session: string): RecordData | undefined {
  if (!raw) return
  try {
    const data = JSON.parse(raw) as RecordData
    const valid = data.session === session && Array.isArray(data.steps) && Array.isArray(data.custom) &&
      data.steps.every(m => m?.role === 'assistant' && Array.isArray(m.content) && m.content.every(p =>
        p?.type === 'thinking' || p?.type === 'toolCall' || (p?.type === 'text' && typeof p.text === 'string'))) &&
      data.custom.every(e => e?.type === 'custom' || e?.type === 'custom_message')
    if (valid) return data
  } catch { /* 旧版、损坏或跨会话状态只回退到 Fizz 投影 */ }
}

function visible(message: AssistantMessage) {
  return message.content.flatMap<unknown>(p => p.type === 'thinking' ? [] : p.type === 'toolCall'
    ? [[p.id, p.name, p.arguments]] : p.text.trim() ? [p.text] : [])
}

export function piHistory(state?: PiSessionState, config?: { id: string; kind: string; baseURL?: string; model: string }) {
  const endpoint = config && createHash('sha256').update(JSON.stringify([config.id, config.kind, config.baseURL, config.model])).digest('hex')
  const session = identity(state)
  const pending = decode(state?.pending, session) ?? { session, steps: [], custom: [] } as RecordData
  if (pending.endpoint !== endpoint) pending.steps = []
  pending.endpoint = endpoint
  const bySource = new Map<string, RecordData>()
  const records = (state?.history ?? []).flatMap(m => {
    const raw = m[PI_TURN_STATE]
    const data = m.role === 'assistant' && decode(raw, session)
    if (!data || !raw) return []
    if (data.endpoint !== endpoint) data.steps = []
    bySource.set(raw, data)
    return [data]
  })
  records.push(pending)
  // 未绑定历史来源的消息只允许命中当前轮重试断点，不能凭可见文本借用旧轮签名。
  const custom = records.flatMap(r => r.custom)
  const manager = SessionManager.inMemory(undefined, state?.id ? { id: session } : undefined)
  let initial = 0
  function save() {
    if (!state) return
    try {
      const raw = JSON.stringify(pending)
      state.pending = raw
      state.onSave?.(raw)
    } catch { /* 不可序列化的扩展数据不能打断已执行的工具 */ }
  }
  let requestPrefix: string | undefined
  let transformed = state?.input
  return {
    manager,
    setInput(source: ModelMessage, message: Extract<Message, { role: 'user' }>) {
      transformed = { source, message: structuredClone(message) }
      if (state) state.input = transformed
    },
    restore(input: Message[], messages: ModelMessage[]) {
      const sources = messages.flatMap<ModelMessage>(m => m.role === 'tool' ? m.content.map(() => m) : [m])
      const cursors = new Map<AssistantMessage[], number>()
      const result = [...input]
      for (let i = result.length - 1; i >= 0; i--) {
        const m = result[i]!
        const source = sources[i]!
        if (m.role === 'user' && transformed && transformed.source === source) {
          result[i] = structuredClone(transformed.message)
        }
        if (m.role !== 'assistant') continue
        const candidates = hasProjectedSource(source) ? bySource.get(projectedPiState(source) ?? '')?.steps : pending.steps
        if (!candidates) continue
        const cursor = cursors.get(candidates) ?? candidates.length - 1
        const step = candidates[cursor]
        if (!step || !isDeepStrictEqual(visible(step), visible(m))) continue
        cursors.set(candidates, cursor - 1)
        if (step.api === m.api && step.provider === m.provider && step.model === m.model) {
          const { prefix, ...native } = structuredClone(step)
          if (prefix) measuredPrefixes.set(native, prefix)
          result[i] = native
        }
      }
      return result
    },
    requestContext(input: Message[], messages: ModelMessage[]) {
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
    seed(messages: ModelMessage[], projected: Message[]) {
      const summary = messages.length && projectedSummary(messages[0]!)
      const previous = summary && records.findLast(r => r.compaction?.summary === summary)?.compaction
      let first: string | undefined
      for (const m of projected.slice(summary ? 1 : 0)) {
        const id = manager.appendMessage(m)
        first ??= id
      }
      if (summary) manager.appendCompaction(summary, first ?? null, previous ? previous.tokensBefore : 0,
        previous ? previous.details : undefined, previous ? previous.fromHook : undefined, previous ? previous.usage : undefined)
      const checkpoint = summary ? records.findLastIndex(r => r.compaction?.summary === summary) : -1
      const retained = new Set(checkpoint < 0 ? custom : records.slice(checkpoint).flatMap(r => r.custom))
      for (const entry of custom) {
        if (entry.type === 'custom') manager.appendCustomEntry(entry.customType, entry.data)
        else if (entry.type === 'custom_message' && retained.has(entry)) manager.appendCustomMessageEntry(entry.customType, entry.content, entry.display, entry.details)
      }
      initial = manager.getEntries().length
    },
    bindRequest(messages: Message[]) {
      requestPrefix = prefixDigest(messages)
    },
    record(step: AssistantMessage) {
      const { role, api, provider, model, timestamp, content, usage, stopReason } = step
      if (requestPrefix) measuredPrefixes.set(step, requestPrefix)
      pending.steps.push(structuredClone({ role, api, provider, model, timestamp, content, usage, stopReason, prefix: requestPrefix }))
    },
    finish(compaction?: RecordData['compaction']) {
      // 步骤中压缩可能已写入同一轮的另一份快照。
      const latest = decode(state?.pending, session)
      pending.compaction = compaction ?? latest?.compaction ?? pending.compaction
      pending.custom.push(...manager.getEntries().slice(initial).filter((e): e is Custom => e.type === 'custom' || e.type === 'custom_message'))
      save()
    }
  }
}
