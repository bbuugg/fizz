/** Pi 的公开切点与 compact API。不能在步骤边界调活跃 AgentSession.compact()：它会先 abort 当前轮。 */
import { compact, convertToLlm, createAgentSession, estimateTokens, findCutPoint,
  SettingsManager, type AgentSession, type CompactionResult } from '@earendil-works/pi-coding-agent'
import { currentPluginCallContext } from '@fizz/plugin'
import type { CompactOptions, CompactResult, CompactSplit } from './compaction'
import { isConversationUserMessage, projectedSummary } from './model-messages'
import { piCompactionPolicy, piContextTokens, piHistory } from './pi-history'
import { resources, summaryStream } from './pi-engine'
import { piTransport } from './pi-transport'
import { acquirePiRuntime } from './pi-runtime'
import { debugHttpFetch } from './resolve-model'
import { interruptibleStream } from './stream-lifecycle'

export interface PiPlan {
  /** Pi 原生切点决定的安全切分（整轮或轮内切分）。 */
  split: CompactSplit
  before: number
  estimate(messages: CompactOptions['messages']): number
  summarize(split: CompactSplit, limit: number, before: number, instructions: string, override?: string): Promise<string>
}

export async function withPiCompaction(opts: CompactOptions,
  execute: (opts: CompactOptions, plan: PiPlan) => Promise<CompactResult | undefined>) {
  const config = opts.piModel
  const signal = opts.signal ?? new AbortController().signal
  const history = piHistory(opts.piSession, config)
  const { runtime, release } = await acquirePiRuntime(config)
  let session: AgentSession | undefined
  let runner = opts.piSession?.runner
  const reason = 'manual' as const
  const event = { reason, willRetry: false } as const
  let cancelled = false
  let fromExtension = false
  let result: CompactionResult | undefined
  try {
    const transport = await piTransport(runtime, config, {}, [], opts.piWindow ?? 200000, false, false, history)
    if (!transport) return
    const { messages } = opts
    const input = transport.project(messages)
    if (!input?.length) return
    const previousSummary = projectedSummary(messages[0]!)
    const start = previousSummary ? 1 : 0
    history.seed(messages, input)
    const manager = history.manager
    const branch = manager.getBranch()
    const previous = branch.findLast(e => e.type === 'compaction')
    const entries = branch.filter(e => e.type === 'message')
    // Fizz 模型投影与原生 entry 一一对应；持久化层仍保留原有工具批次。
    const index = messages.map((_, i) => i).slice(start)
    const pending = new Map<string, string>()
    let paired = true
    for (const m of input) {
      if (m.role === 'assistant') for (const p of m.content) if (p.type === 'toolCall') {
        if (!p.id || pending.has(p.id)) paired = false
        pending.set(p.id, p.name)
      }
      if (m.role === 'toolResult' && (pending.get(m.toolCallId) !== m.toolName || !pending.delete(m.toolCallId))) paired = false
    }
    const { settings } = piCompactionPolicy(transport.model.contextWindow)
    const point = findCutPoint(entries, 0, entries.length, settings.keepRecentTokens)
    const cut = index[point.firstKeptEntryIndex] ?? messages.length
    const head = messages.slice(start, cut)
    const tail = messages.slice(cut)
    if (head.length === 0) return
    // Pi 切点落在当前轮中间时，记录摘要覆盖到的最后一条工具调用供落盘重建裁剪。
    let compactedThrough: string | undefined
    if (point.isSplitTurn && tail[0]?.role !== 'user') {
      for (let i = head.length - 1; i >= 0 && !compactedThrough; i--) {
        const m = head[i]!
        if (m.role !== 'assistant') continue
        for (let j = m.content.length - 1; j >= 0; j--) {
          const part = m.content[j]!
          if (part.type === 'toolCall') { compactedThrough = part.id; break }
        }
      }
    }
    const split: CompactSplit = { head, tail, ...(compactedThrough ? { compactedThrough } : {}) }
    let stream = opts.piSession?.providerStream
    if (!stream) {
      const resourceLoader = await resources('', opts.piExtensions, opts.piSession?.extensionDir)
      session = (await createAgentSession({ modelRuntime: runtime, model: transport.model, resourceLoader,
        sessionManager: manager, noTools: 'builtin', tools: [], settingsManager: SettingsManager.inMemory({
          compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: 'off'
        }) })).session
      if (resourceLoader.getExtensions().extensions.length) await session.bindExtensions({})
      runner = session.extensionRunner
      stream = summaryStream(session)
    }
    const providerStream = stream
    if (!paired || pending.size) throw new Error('Incomplete Pi tool batch')
    // 手动和自动共用 Pi 预算。保留量是切点目标，不是拆开工具批次的硬上限。
    const budgets = { ...opts,
      maxOutputTokens: Math.min(settings.reserveTokens, transport.model.maxTokens, opts.maxOutputTokens ?? Infinity) }
    const before = opts.piTokens ?? piContextTokens(history.requestContext(input, messages))
    const output = await execute(budgets, { split, before, estimate(batch) {
      const native = transport.project(batch)
      if (!native) throw new Error('Invalid Pi context')
      const summary = batch[0] && projectedSummary(batch[0])
      if (summary !== undefined) native[0] = convertToLlm([{ role: 'compactionSummary', summary, tokensBefore: before, timestamp: 0 }])[0]!
      return native.reduce((total, m) => total + estimateTokens(m), 0)
    }, async summarize(split, limit, before, instructions, override) {
      const end = index.indexOf(split.head.length + start)
      const firstKeptEntryId = entries[end]?.id
      if (!firstKeptEntryId) throw new Error('Missing Pi compaction boundary')
      const turn = split.compactedThrough ? index.indexOf(split.head.findLastIndex(isConversationUserMessage) + start) : end
      if (turn < 0 || end <= 0) throw new Error('Invalid Pi turn boundary')
      const prefix = entries.slice(0, end).map(e => e.message)
      const fileOps = { read: new Set<string>(), written: new Set<string>(), edited: new Set<string>() }
      if (previous && !previous.fromHook && previous.details && typeof previous.details === 'object') {
        const details = previous.details as { readFiles?: unknown; modifiedFiles?: unknown }
        if (Array.isArray(details.readFiles)) for (const path of details.readFiles) if (typeof path === 'string') fileOps.read.add(path)
        if (Array.isArray(details.modifiedFiles)) for (const path of details.modifiedFiles) if (typeof path === 'string') fileOps.written.add(path)
      }
      for (const m of prefix) if (m.role === 'assistant') for (const p of m.content) {
        if (p.type !== 'toolCall' || typeof p.arguments?.path !== 'string') continue
        if (p.name === 'read') fileOps.read.add(p.arguments.path)
        if (p.name === 'write') fileOps.written.add(p.arguments.path)
        if (p.name === 'edit') fileOps.edited.add(p.arguments.path)
      }
      const preparation: Parameters<typeof compact>[0] = { firstKeptEntryId, previousSummary,
        messagesToSummarize: prefix.slice(0, turn), turnPrefixMessages: prefix.slice(turn), isSplitTurn: turn < end,
        tokensBefore: before, fileOps, settings }
      const decision = await runner?.emit({ type: 'session_before_compact', ...event, signal,
        preparation: structuredClone(preparation), branchEntries: branch, customInstructions: instructions })
      cancelled = !!decision?.cancel
      if (cancelled) throw new Error('Compaction cancelled')
      signal.throwIfAborted()
      fromExtension = !!decision?.compaction
      let streamed = ''
      let summaryCall = 0
      // 与 Pi compact() 的拼接格式一致：拆分轮次先摘要历史，再摘要当前轮前缀，中间有固定分隔。
      const splitTurnWithPrefix = preparation.isSplitTurn && preparation.turnPrefixMessages.length > 0
      const hasHistorySummary = preparation.messagesToSummarize.length > 0
      const prefixLead = hasHistorySummary ? '' : `${preparation.previousSummary ?? 'No prior history.'}\n\n---\n\n**Turn Context (split turn):**\n\n`
      const prefixSeparator = '\n\n---\n\n**Turn Context (split turn):**\n\n'
      result = decision?.compaction ?? (override ? { summary: override, firstKeptEntryId, tokensBefore: before } :
        await compact(preparation, { ...transport.model, maxTokens: limit }, undefined, undefined, instructions,
          signal, 'off', async (model, context, request) => {
            signal.throwIfAborted()
            const summaryIndex = summaryCall++
            if (splitTurnWithPrefix && (!hasHistorySummary || summaryIndex > 0)) {
              const lead = hasHistorySummary ? prefixSeparator : prefixLead
              if (lead) {
                streamed += lead
                opts.onDelta(lead, before)
              }
            }
            const source = await providerStream(model, context, { signal,
              ...(config.authMode === 'oauth' ? {} : { apiKey: config.apiKey || 'EMPTY' }),
              sessionId: request?.sessionId, fetch: debugHttpFetch, cacheRetention: 'none', maxRetries: 0, maxTokens: limit })
            let completed = false
            for await (const part of interruptibleStream(source, signal)) {
              if (part.type === 'done') completed = true
              if (part.type === 'text_delta') {
                streamed += part.delta
                opts.onDelta(part.delta, before)
              }
              if (part.type === 'error' || (part.type === 'done' && (part.reason !== 'stop' ||
                  !part.message.content.some(p => p.type === 'text' && p.text.trim())))) throw new Error('Incomplete Pi summary')
            }
            signal.throwIfAborted()
            if (!completed) throw new Error('Incomplete Pi summary stream')
            return source
          }, {}, { enabled: false, maxRetries: 0, baseDelayMs: 0 }, undefined, manager.getSessionId()))
      signal.throwIfAborted()
      if (result.firstKeptEntryId !== firstKeptEntryId || !result.summary.trim() || !result.summary.startsWith(streamed)) {
        throw new Error('Invalid Pi compaction result')
      }
      const suffix = result.summary.slice(streamed.length)
      if (suffix) opts.onDelta(suffix, before)
      return result.summary
    } })
    if (!output || !result) throw new Error('No safe Pi compaction result')
    signal.throwIfAborted()
    // keepRecentTokens 只是安全切点的软目标；完整工具批次 / 单条用户输入可能仍然超限。
    // 必须在 appendMessage / appendCompaction / onSave 之前验证最终摘要 + 尾部 + 固定开销。
    const used = output.afterTokens + Math.max(0, opts.baseTokens ?? 0)
    if (!Number.isFinite(used) || !Number.isFinite(transport.model.contextWindow) ||
        transport.model.contextWindow <= 0 || used > transport.model.contextWindow) {
      const message = currentPluginCallContext()?.language === 'en'
        ? 'Unable to compact context within the model window. The summary, retained messages and fixed overhead still exceed the budget. The original history was preserved.'
        : '压缩后的摘要、保留消息与固定上下文开销仍超过模型窗口，已保留原始历史。'
      opts.onFailure?.(message)
      throw new Error('Pi compaction exceeds context window')
    }
    const active = opts.piSession?.active
    // 当前轮的 SDK 会话可能包含调度消息或缺少插话。用已校验的真实尾部建立原生锚点，
    // 旧条目只保留在 raw branch，永远不重新执行或拼回模型请求。
    const target = active ?? manager
    let first = result.firstKeptEntryId
    if (active || output.compactedThrough) {
      const retained = transport.project(output.kept)
      if (!retained?.length) throw new Error('Missing retained Pi context')
      first = target.appendMessage(retained[0]!)
      for (const m of retained.slice(1)) target.appendMessage(m)
    }
    const id = target.appendCompaction(output.text, first, output.beforeTokens,
      result.details, fromExtension, result.usage)
    const compactionEntry = target.getEntry(id)
    if (compactionEntry?.type !== 'compaction') throw new Error('Missing Pi compaction entry')
    if (opts.piSession) (opts.piSession.ownCompactions ??= new Set()).add(id)
    await runner?.emit({ type: 'session_compact', ...event, compactionEntry, fromExtension })
    // SDK 的 systemMessage 可能包含工作区提示词，仅保留压缩数据。
    const { systemMessage: _system, ...checkpoint } = compactionEntry
    history.finish(checkpoint)
    return output
  } catch (error) {
    const aborted = cancelled || signal.aborted
    await runner?.emit({ type: 'session_compact_failed', ...event, aborted, fromExtension,
      errorMessage: aborted ? undefined : String(error) })
    return undefined
  } finally {
    try {
      if (session) await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
    } finally {
      try { session?.dispose() } finally { release() }
    }
  }
}
