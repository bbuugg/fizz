/** Pi 负责模型请求、步骤调度与上下文策略；Fizz 保留配置、权限、安全边界和持久化。
 * 整轮共用一个内存会话，由 Pi 原生重试与插话队列推进，绝不发现 ~/.pi、项目扩展或 Pi 自带的本地工具。
 */
import { assistantSliceId } from '@fizz/workspace/message-parts'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { pluginsSafeMode } from '@fizz/plugin/loader'
import type { Message } from '@earendil-works/pi-ai'
import { createAssistantMessageEventStream, getCurrentSystemMessage, getSystemMessageText, type SimpleStreamOptions, type TranscriptContext, type AssistantMessage, type ToolCall } from '@earendil-works/pi-ai'
import {
  type AgentSession, createAgentSession, createExtensionRuntime, DefaultResourceLoader, SettingsManager,
  type ExtensionFactory, type LoadExtensionsResult, type ResourceLoader, type ToolDefinition
} from '@earendil-works/pi-coding-agent'
import type { AgentStreamEvent } from './types'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import { piCompactionPolicy, piContextMeasurement, piHistory, type PiSessionState } from './pi-history'
import { installedPiExtensions } from './pi-extensions'
import { piTransport } from './pi-transport'
import { acquirePiRuntime } from './pi-runtime'
import { currentPluginCallContext, withPluginCallContext, type StepTiming } from '@fizz/plugin'
import { limitToolConcurrency, type AgentEngine, type AgentEngineOptions, type AgentEngineResult } from './engine'
import { guardStream, LoopGuard } from './loop-guard'
import { compactionSummaryMessage, isConversationUserMessage, projectedEntryId, toToolOutput } from './model-messages'
import { estimateMessagesTokens } from './context'
import { withoutLoopHint } from './step-context'
import { interruptibleStream } from './stream-lifecycle'

interface PiOptions extends AgentEngineOptions {
  /** 连续失败的请求重试次数；Infinity 表示不限。provider 内层重试固定关闭。 */
  maxRetries?: number
  pollSteer?: () => Promise<{ id?: string; text: string; images?: import('@earendil-works/pi-ai').ImageContent[]; onDelivered?: () => void } | null>

  resume?: boolean
  piSession?: PiSessionState
  piModel: AiModelConfig
  reasoning?: boolean
  piWindow?: number
  allowImages?: boolean
  piExtensions?: readonly ExtensionFactory[]
  /** 与 Fizz 消息同序的真实用户消息 id，用于把扩展压缩锚点写回持久历史。 */
  userMessageIds?: readonly string[]
}

type SavedCompaction = NonNullable<Parameters<ReturnType<typeof piHistory>['finish']>[0]>

const HOST_EXTENSION_PATH = '<inline:fizz-host>'

/** 除宿主工具扩展外是否还有可信扩展（决定系统提示词是否走 Pi 默认 sections）。 */
export function hasUserExtensions(loader: ResourceLoader): boolean {
  return loader.getExtensions().extensions.some(ext => ext.path !== HOST_EXTENSION_PATH)
}

export async function resources(system: string, factories?: readonly ExtensionFactory[], extensionDir?: string,
  host?: ExtensionFactory): Promise<ResourceLoader> {
  let extensions: LoadExtensionsResult = { extensions: [], errors: [], runtime: createExtensionRuntime() }
  const safe = pluginsSafeMode()
  const paths = !safe && extensionDir ? await installedPiExtensions(extensionDir) : []
  const userFactories = safe ? [] : (factories ?? [])
  const extensionFactories = [
    ...userFactories,
    ...(host ? [{ name: 'fizz-host', factory: host }] : [])
  ]
  if (extensionFactories.length || paths.length) {
    // 仅加载宿主显式传入的代码。使用不存在的隔离路径，不把工作区或 ~/.pi 当作包源。
    const root = join(tmpdir(), `fizz-pi-${randomUUID()}`)
    const loader = new DefaultResourceLoader({
      cwd: root, agentDir: root, settingsManager: SettingsManager.inMemory(),
      additionalExtensionPaths: paths,
      extensionFactories,
      noExtensions: true, noContextFiles: true,
      noSkills: true, noPromptTemplates: true, noThemes: true
    })
    extensions = await loader.loadProjectTrustExtensions()
    if (extensions.errors.length) throw new Error(extensions.errors.map(e => `${e.path}: ${e.error}`).join('; '))
    // 宿主工具经 Pi 扩展注册；其余可信扩展不能绕过 Fizz 自行注册工具。
    if (extensions.extensions.some(ext => ext.path !== HOST_EXTENSION_PATH && ext.tools.size)) {
      throw new Error('Pi: tools must be registered through Fizz')
    }
  }
  return {
    getExtensions: () => extensions,
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    // 系统提示词统一由 transformContext 按 Pi 原生 sections 组装（含受信任扩展的强制覆盖）。
    getSystemPrompt: () => undefined,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
    extendResources: () => {}, reload: async () => {}
  }
}

/** 摘要共用原生 provider 链路，但不能再次进入对话的步骤边界、工具调度和计费事件。 */
export function summaryStream({ agent }: AgentSession): AgentSession['agent']['streamFunction'] {
  const stream = agent.streamFunction
  return (model, context, options) => stream(model, context, {
    ...options, onPayload: agent.onPayload, onResponse: agent.onResponse, onProviderStreamEvent: agent.onProviderStreamEvent
  })
}

export function runPiEngine(opts: PiOptions): AgentEngine {
  const stop = new AbortController()
  const signal = opts.abortSignal ? AbortSignal.any([opts.abortSignal, stop.signal]) : stop.signal
  const guard = opts.loopGuard ?? new LoopGuard()
  const stream = guardStream(guard, signal)
  let output!: ReadableStreamDefaultController<AgentStreamEvent>
  const events = new ReadableStream<AgentStreamEvent>({
    start(controller) { output = controller },
    cancel() { stop.abort() }
  })
  function send(event: AgentStreamEvent) {
    if (!signal.aborted) output.enqueue(event)
  }
  async function run(): Promise<AgentEngineResult> {
    const result: AgentEngineResult = { steps: 0, finishReason: 'other' }
    const limited = limitToolConcurrency(opts.tools, opts.toolCallConcurrency ?? 0)
    const id = opts.piModel.model || 'fizz-model'
    let transport: Awaited<ReturnType<typeof piTransport>>
    let releaseRuntime: (() => void) | undefined
    const assistantBaseId = opts.piSession?.baseAssistantMessageId ?? opts.piSession?.assistantMessageId ?? 'assistant'
    if (opts.piSession) opts.piSession.baseAssistantMessageId = assistantBaseId
    let messages = opts.messages
    let previousStep: StepTiming | undefined
    let started = 0
    let timings: StepTiming['tools'] = []
    let activeTools = new Set<string>()
    let forceFinal = false
    let compatibleSystem = opts.system
    const outputs = new Map<string, { raw: unknown; content: unknown }>()
    const calls = new Map<string, ToolCall>()
    function toolResultOutput(item: Extract<Message, { role: 'toolResult' }>): unknown {
      const original = outputs.get(item.toolCallId)
      return original && isDeepStrictEqual(original.content, item.content) ? original.raw
        : item.content.some(p => p.type === 'image') ? { type: 'tool-content', content: item.content }
        : item.content.map(p => p.type === 'text' ? p.text : '').join('\n')
    }
    const uniqueToolCallId = (preferred?: string): string => {
      let next = preferred && !calls.has(preferred) ? preferred : `fizz_${randomUUID()}`
      while (calls.has(next)) next = `fizz_${randomUUID()}`
      return next
    }
    // 扩展在 turn_end / agent_before_settle 写回的压缩要折回 Fizz 的持久消息。
    // 保存消息身份而非数组下标：同一轮可以多次压缩，每次裁剪都会改变下标。
    const fizzMessage = new WeakMap<object, Message>()
    const fizzByToolCall = new Map<string, Message>()
    const entryFizzMessage = new Map<string, Message>()
    const userIds = new WeakMap<object, string>()
    messages.filter(isConversationUserMessage).forEach((message, index) => {
      const userId = opts.userMessageIds?.[index]
      if (userId) userIds.set(message, userId)
    })
    let previousCompaction: { retainedFrom: string; compactedThrough?: string } | undefined
    const processedCompactions = new Set<string>()
    let compactionCheckpoint: SavedCompaction | undefined
    let promptFizzMessage: Message | undefined
    let compactionStarted = false
    let compactionStream = false
    let compactionStreamedText = false
    // 原始流只做重试前校验和循环截断；事件、用量与断点统一消费 Pi 会话事件。
    function request(sdkStream: AgentSession['agent']['streamFunction'],
      enabled: string[], context: TranscriptContext, hooks?: SimpleStreamOptions) {
      const requestSignal = hooks?.signal ? AbortSignal.any([stream.abortSignal, hooks.signal]) : stream.abortSignal
      const bus = createAssistantMessageEventStream()
      const message: AssistantMessage = {
        role: 'assistant', api: 'fizz', provider: 'fizz', model: id, timestamp: Date.now(),
        content: [], stopReason: 'pending', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0,
          totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }
      }
      async function generate() {
        stream.abortSignal.throwIfAborted()
        activeTools = new Set(forceFinal || compactionStream ? [] : enabled.filter(name => Object.hasOwn(limited, name)))
        requestSignal.throwIfAborted()
        started = performance.now()
        timings = []
        outputs.clear()
        const first = context.messages[0]
        const head = first?.role === 'system' ? first : undefined
        const transcript = head ? context.messages.slice(1) : context.messages
        const system = head ? getSystemMessageText(head) : ''
        if (!head && !compactionStream) throw new Error('Pi: context lost the system prompt')
        if (!transport) throw new Error('Pi: model transport unavailable')
        send({ type: 'request-start' })
        const native = await transport.request(sdkStream, transcript, activeTools, requestSignal, system, hooks)
        for await (const part of interruptibleStream(native, requestSignal)) {
          if (part.type === 'error') {
            Object.assign(message, part.error)
            const error = new Error(part.error.errorMessage || 'Pi: upstream request failed')
            if (part.error.rawStopReason === 'content_filter') {
              ;(error as Error & { finishReason?: string }).finishReason = 'content-filter'
            }
            throw error
          }
          if (part.type === 'text_delta') {
            if (compactionStream) {
              compactionStreamedText = true
              if (part.delta) send({ type: 'compaction-delta', delta: part.delta })
              bus.push(part)
              continue
            }
            const delta = stream.text(part.delta)
            if (delta) bus.push({ ...part, delta })
            if (stream.interrupted && guard.stop?.stopReason === 'text-loop' && !signal.aborted) {
              message.stopReason = 'stop'
              bus.push({ type: 'done', reason: 'stop', message })
              return
            }
            continue
          } else if (part.type === 'done') {
            stream.abortSignal.throwIfAborted()
            if (part.reason === 'deferred') throw new Error('Pi: deferred response not supported')
            const answer = part.message
            if (!answer.content.some(p => p.type === 'toolCall' ||
              (p.type === 'text' ? p.text : p.thinking).trim())) {
              Object.assign(message, answer)
              throw new Error('Pi: upstream returned an empty response')
            }
            for (const call of answer.content) {
              if (call.type !== 'toolCall') continue
              // 已注册但当前不可用的工具直接拒绝；模型凭空编出的工具名交给 Pi 转成
              // 错误工具结果让模型自行纠正，不能中断整轮 / 整个子智能体。
              if (Object.hasOwn(limited, call.name) && !activeTools.has(call.name)) {
                throw new Error('Pi: unexpected tool call')
              }
            }
            bus.push(part)
            return
          }
          bus.push(part)
        }
        stream.abortSignal.throwIfAborted()
        throw new Error('Pi: incomplete response')
      }
      void generate().catch(error => {
        result.error = error
        message.stopReason = stream.abortSignal.aborted ? 'aborted' : 'error'
        message.errorMessage = error instanceof Error ? error.message : String(error)
        bus.push({ type: 'error', reason: message.stopReason, error: message })
      }).finally(() => bus.end())
      return bus
    }

    try {
      signal.throwIfAborted()
      const lease = await acquirePiRuntime(opts.piModel)
      releaseRuntime = lease.release
      const { runtime } = lease
      const toolDefinitions: ToolDefinition[] = []
      for (const [name, tool] of Object.entries(limited)) {
        const execute = tool.execute
        if (!execute || /[*]/.test(name) || /^[+-]/.test(name)) throw new Error(`Pi: unsupported tool ${name}`)
        const description = typeof tool.description === 'function'
          ? tool.description({ context: undefined }) : tool.description
        toolDefinitions.push({
          name, label: tool.label ?? name, description: description ?? name,
          ...(tool.promptSnippet !== undefined ? { promptSnippet: tool.promptSnippet } : {}),
          ...(tool.promptGuidelines !== undefined ? { promptGuidelines: tool.promptGuidelines } : {}),
          ...(tool.annotations !== undefined ? { annotations: tool.annotations } : {}),
          ...(tool.executionMode !== undefined ? { executionMode: tool.executionMode } : {}),
          parameters: tool.parameters,
          async execute(toolCallId, input, piSignal) {
            const call = calls.get(toolCallId)
            if (!call || call.name !== name || !activeTools.has(name) || call.argumentsError) throw new Error('Invalid tool call')
            const abortSignal = piSignal ? AbortSignal.any([stream.abortSignal, piSignal]) : stream.abortSignal
            abortSignal.throwIfAborted()
            const parent = currentPluginCallContext()
            const output = await withPluginCallContext({ ...parent, ...(parent?.trace ? {
              trace: { ...parent.trace, parentToolCallId: toolCallId }
            } : {}) }, async () => execute(input, { messages, toolCallId, abortSignal, context: undefined }))
            const content = toToolOutput(output, false, opts.allowImages)
            outputs.set(toolCallId, { raw: output, content: structuredClone(content) })
            return { content, details: undefined }
          }
        })
      }
      const history = piHistory(opts.piSession, opts.piModel)
      transport = await piTransport(runtime, opts.piModel, opts, toolDefinitions,
        opts.piWindow ?? 200000, opts.allowImages !== false, opts.reasoning !== false, history)
      if (!transport) throw new Error('Pi: model unavailable')
      const { model, checkpoint } = transport
      const continuing = !!opts.resume || messages.at(-1)?.role === 'toolResult'
      const prior = !continuing && messages.at(-1)?.role === 'user' ? messages.slice(0, -1) : messages
      const projected = transport?.project(prior)
      history.seed(prior, projected ?? [])
      if (projected && projected.length === prior.length) {
        projected.forEach((m, index) => fizzMessage.set(m as object, prior[index]!))
      }
      prior.forEach((message, index) => {
        entryFizzMessage.set(projectedEntryId(message, index), message)
      })
      for (const entry of history.manager.getEntries()) {
        if (entry.type === 'compaction') processedCompactions.add(entry.id)
      }
      // 宿主工具经真实 Pi 扩展注册，不再走 customTools 旁路。
      const hostExtension: ExtensionFactory = pi => {
        for (const definition of toolDefinitions) pi.registerTool(definition)
      }
      const resourceLoader = await resources(opts.system, opts.piExtensions, opts.piSession?.extensionDir, hostExtension)
      const effort = opts.modelSettings?.reasoningEffort
      const thinkingLevel = effort ?? 'off'
      const unlimitedRetries = opts.maxRetries === Infinity
      // SettingsManager.inMemory 也会 JSON 往返；Infinity 会变 null 并回落默认次数。
      // 用可序列化的最大安全计数表示实际不限，仍由 Pi 负责计数、退避与取消。
      const retryLimit = unlimitedRetries ? Number.MAX_SAFE_INTEGER : opts.maxRetries ?? 0
      const { session } = await createAgentSession({
        modelRuntime: runtime, model, thinkingLevel, resourceLoader,
        sessionManager: history.manager, settingsManager: SettingsManager.inMemory({
          compaction: { ...piCompactionPolicy(opts.piWindow ?? 200000).settings, enabled: true },
          retry: { enabled: true, maxRetries: retryLimit,
            provider: { maxRetries: 0 } }, cacheWarming: 'off'
        }), noTools: 'builtin', tools: toolDefinitions.map(t => t.name)
      })
      // 通过公开的边界钩子结束循环，不再伪造一条空 assistant 来挡住下一次请求。
      const nativeFinishTurn = session.agent.finishTurn
      const pendingSteers: Array<NonNullable<Awaited<ReturnType<NonNullable<PiOptions['pollSteer']>>>>> = []
      session.agent.finishTurn = async (turn, abortSignal) => {
        const decision = await nativeFinishTurn?.(turn, abortSignal)
        if (turn.message.stopReason === 'error' || turn.message.stopReason === 'aborted') return decision || undefined
        // Pi 先调用 finishTurn 再发布 turn_end；必须用当前批次决定是否继续，不能晚一轮。
        guard.recordStep(turn.toolResults.flatMap(item => {
          const { toolName, toolCallId, isError } = item
          const output = toolResultOutput(item)
          return [
            { type: 'tool-call', toolName, toolCallId, input: calls.get(toolCallId)?.arguments },
            { type: isError ? 'tool-error' : 'tool-result', toolName, toolCallId, output, error: output }
          ]
        }))
        if (decision?.action === 'end' || result.steps >= opts.maxSteps) return { action: 'end' }
        if (guard.stop && opts.hasPendingSteer?.()) guard.reset()
        if (guard.stop) return { action: 'end' }
        const steer = await opts.pollSteer?.()
        if (steer) {
          const disposition = await session.steer(steer.text, steer.images)
          if (disposition === 'queued') pendingSteers.push(steer)
          else steer.onDelivered?.() // 扩展消费输入也已完成投递，但不伪造一条模型消息。
        }
        return decision || undefined
      }
      const sdkStream = session.agent.streamFunction
      if (opts.piSession && transport) opts.piSession.providerStream = summaryStream(session)
      session.agent.streamFunction = (selected, context, hooks) => {
        if (selected.provider !== model.provider || selected.id !== model.id || selected.api !== model.api) {
          throw new Error('Pi: model selection must go through Fizz')
        }
        const enabled = session.getActiveToolNames()
        if (opts.piSession && hasUserExtensions(resourceLoader)) {
          opts.piSession.turn = { system: compatibleSystem, tools: enabled }
        }
        return request(sdkStream, enabled, context, hooks)
      }
      if (opts.piSession) opts.piSession.active = history.manager
      const fizzIndexOfEntry = (entryId: string) => {
        let source = entryFizzMessage.get(entryId)
        if (!source) {
          const entry = history.manager.getEntry(entryId)
          if (!entry || entry.type !== 'message') return undefined
          const message = entry.message
          source = fizzMessage.get(message as object)
            ?? (message.role === 'toolResult' ? fizzByToolCall.get(message.toolCallId) : undefined)
            ?? (message.role === 'user' ? promptFizzMessage : undefined)
        }
        const index = source ? messages.indexOf(source) : -1
        return index >= 0 ? index : undefined
      }
      // Pi 原生压缩与扩展写回的 compaction 统一折回 Fizz 持久消息与展示事件。
      const applyExtensionCompactions = () => {
        for (const entry of history.manager.getBranch()) {
          if (entry.type !== 'compaction' || processedCompactions.has(entry.id)) continue
          processedCompactions.add(entry.id)
          if (opts.piSession?.ownCompactions?.has(entry.id)) continue
          const summary = entry.summary?.trim()
          if (!summary) continue
          const keptIndex = entry.firstKeptEntryId ? fizzIndexOfEntry(entry.firstKeptEntryId) : undefined
          if (keptIndex === undefined) continue
          const kept = messages.slice(keptIndex)
          const firstKeptIsUser = messages[keptIndex]?.role === 'user' && isConversationUserMessage(messages[keptIndex]!)
          // 轮内再次裁剪时，所属用户可能已被上一段摘要替代，沿用它的轮锚点。
          const owner = messages.slice(0, keptIndex + 1).findLast(isConversationUserMessage)
          const retainedFrom = owner ? userIds.get(owner) : previousCompaction?.retainedFrom
          if (!retainedFrom) continue
          let compactedThrough = !firstKeptIsUser && previousCompaction?.retainedFrom === retainedFrom
            ? previousCompaction.compactedThrough : undefined
          if (!firstKeptIsUser) {
            for (let i = keptIndex - 1; i >= 0; i--) {
              const m = messages[i]
              if (m?.role === 'toolResult') { compactedThrough = m.toolCallId; break }
              if (m?.role === 'user' && isConversationUserMessage(m)) break
            }
          }
          const before = entry.tokensBefore || estimateMessagesTokens(messages)
          const next = [compactionSummaryMessage(summary), ...kept]
          messages = next
          previousCompaction = { retainedFrom, compactedThrough }
          if (!compactionStarted) {
            compactionStarted = true
            send({ type: 'compaction-delta', delta: '', before })
          }
          if (!compactionStreamedText) send({ type: 'compaction-delta', delta: summary })
          compactionStarted = false
          compactionStream = false
          compactionStreamedText = false
          send({ type: 'compaction-end', after: estimateMessagesTokens(next), retainedFrom,
            ...(compactedThrough ? { compactedThrough } : {}) })
          const { systemMessage: _system, ...checkpoint } = entry
          compactionCheckpoint = checkpoint as SavedCompaction
        }
      }
      let interrupted: AssistantMessage | undefined
      const abort = () => { void session.abort() }
      try {
        stream.abortSignal.throwIfAborted()
        stream.abortSignal.addEventListener('abort', abort, { once: true })
        session.subscribe(event => {
          if (event.type === 'auto_retry_start') {
            send({ type: 'retry', attempt: event.attempt,
              maxRetries: unlimitedRetries || !Number.isFinite(event.maxAttempts) ? null : event.maxAttempts,
              message: event.errorMessage, ...(result.steps ? { resume: true } : {}) })
          }
          if (event.type === 'compaction_start') {
            compactionStarted = true
            compactionStream = true
            compactionStreamedText = false
            send({ type: 'compaction-delta', delta: '', before: estimateMessagesTokens(messages) })
          }
          if (event.type === 'compaction_end') {
            if (event.aborted || !event.result) {
              if (compactionStarted) send({ type: 'compaction-abort' })
              compactionStarted = false
              compactionStream = false
              compactionStreamedText = false
            } else {
              compactionStream = false
              applyExtensionCompactions()
            }
          }
          if (event.type === 'message_update') {
            const part = event.assistantMessageEvent
            if (part.type === 'text_delta' || part.type === 'thinking_delta') {
              send({ type: part.type === 'text_delta' ? 'text-delta' : 'reasoning-delta', delta: part.delta })
            } else if (part.type === 'toolcall_start' || part.type === 'toolcall_delta') {
              const call = part.partial.content[part.contentIndex]
              if (call?.type === 'toolCall' && call.id) send({ type: 'tool-call-delta', toolCallId: call.id,
                toolName: call.name, inputTextDelta: part.type === 'toolcall_delta' ? part.delta : '' })
            }
          }
          if (event.type === 'message_end' && event.message.role === 'assistant') {
            const answer = event.message
            const u = answer.usage
            const usage = { inputTokens: u.input + u.cacheRead + u.cacheWrite, outputTokens: u.output,
              cachedInputTokens: u.cacheRead, reasoningTokens: u.reasoning, totalTokens: u.totalTokens }
            // 失败请求也计费，但不能污染最后一个成功步骤的上下文断点。
            stream.finishStep(usage)
            if (answer.stopReason === 'error' || answer.stopReason === 'aborted') interrupted = answer
            else {
              interrupted = undefined
              calls.clear()
              for (const call of answer.content) {
                if (call.type !== 'toolCall') continue
                if (!call.id || calls.has(call.id)) call.id = uniqueToolCallId(call.id)
                calls.set(call.id, call)
                send({ type: 'tool-call', toolCallId: call.id, toolName: call.name, input: call.arguments })
              }
              result.lastStepUsage = usage
              result.steps++
              result.finishReason = answer.stopReason === 'length' ? 'length' : calls.size ? 'tool-calls' : 'stop'
              const saved = checkpoint(answer)
              messages = [...messages, saved]
              fizzMessage.set(answer, saved)
              result.error = undefined
            }
          }
          if (event.type === 'message_start' && event.message.role === 'user' && pendingSteers.length) {
            const steer = pendingSteers.shift()!
            if (steer.id) history.steer(steer.id, assistantSliceId(assistantBaseId, steer.id))
            messages = [...messages, event.message]
            fizzMessage.set(event.message, event.message)
            if (steer.id) userIds.set(event.message, steer.id)
            guard.reset()
            steer.onDelivered?.()
          }
          if (event.type === 'message_end' && event.message.role === 'user') history.recordInput(event.message)
          if (event.type === 'tool_execution_end') {
            timings.push({ toolCallId: event.toolCallId, toolName: event.toolName,
              durationMs: event.durationMs ?? 0, failed: event.isError })
          }
          if (event.type !== 'turn_end' || event.message.role !== 'assistant') return
          if (event.message.stopReason === 'error') {
            result.error ??= new Error(event.message.errorMessage || 'Pi: model response failed')
            return
          }
          const toolMessages: Message[] = []
          for (const item of event.toolResults) {
            history.record(item)
            const { toolName, toolCallId, isError } = item
            const output = toolResultOutput(item)
            send({ type: 'tool-result', toolName, toolCallId, output, ...(isError ? { isError } : {}) })
            // SDK 的最终原生结果已经过工具/扩展处理；不能从界面 output 再反向拼回去。
            toolMessages.push(item)
          }
          messages = [...messages, ...toolMessages]
          event.toolResults.forEach(item => {
            fizzMessage.set(item as object, item)
            fizzByToolCall.set(item.toolCallId, item)
          })
          result.contextMeasurement = { messages, usage: result.lastStepUsage, toolMessages }
          previousStep = { durationMs: performance.now() - started, tools: timings }
        })
        await session.bindExtensions({})
        if (opts.piSession && hasUserExtensions(resourceLoader)) opts.piSession.runner = session.extensionRunner
        // 在 SDK 的上下文阶段同步 Fizz 断点。原生 transformContext、convertToLlm 各自只跑一次，
        // 插话、压缩及末步限制先于扩展，扩展改写不覆盖持久历史。
        const restored = continuing && hasUserExtensions(resourceLoader) ? opts.piSession?.turn : undefined
        if (restored) session.setActiveToolsByName(session.getActiveToolNames().filter(name => restored.tools.includes(name)))
        const sdkTransform = session.agent.transformContext
        const runner = session.extensionRunner
        const userSource = messages.at(-1)
        session.agent.transformContext = async (branch, abortSignal) => {
          stream.abortSignal.throwIfAborted()
          abortSignal?.throwIfAborted()
          if (guard.stop && opts.hasPendingSteer?.()) guard.reset()
          applyExtensionCompactions()
          // 先绑定本轮 input 变换，自动压缩与重试也必须使用同一份输入。
          if (!continuing && !result.steps && userSource?.role === 'user' && runner.hasHandlers('input')) {
            const nativeInput = branch.findLast(m => m.role === 'user')
            if (nativeInput) history.setInput(userSource, nativeInput)
          }
          const clean = withoutLoopHint(messages)
          const current = transport?.project(clean)
          const currentSystem = getCurrentSystemMessage(branch)
          const currentSections = currentSystem?.sections
          if (restored) compatibleSystem = restored.system
          else if (currentSections) {
            const rendered = getSystemMessageText({ role: 'system', content: '', sections: currentSections, timestamp: 0 })
            compatibleSystem = session.systemPrompt && session.systemPrompt !== rendered
              ? session.systemPrompt
              : [currentSections.preamble, currentSections.rules, opts.system].filter(Boolean).join('\n\n')
          } else compatibleSystem = session.systemPrompt || opts.system
          const system = { role: 'system' as const, content: compatibleSystem, timestamp: 0 }
          const nativeContext = current && piContextMeasurement([system, ...history.requestContext(current, clean)])
          const piTokens = nativeContext?.tokens
          const piMeasured = nativeContext?.measured
          const next = await opts.onStepBoundary?.({ messages: clean, stepNumber: result.steps, piTokens, piMeasured,
            measurement: result.contextMeasurement, previousStep })
          messages = guard.prepare(next?.messages ?? clean)
          forceFinal = next?.toolChoice === 'none'
          abortSignal?.throwIfAborted()
          const input = messages === clean ? current : transport?.project(messages)
          if (!input) throw new Error('Pi: unsupported message content')
          const synced: Message[] = [system, ...history.requestContext(input, messages)]
          history.bindRequest(synced)
          // SDK 的 forceSystemPrompt 会在 context_with_system 之后覆盖清洗过的提示。
          // 显式上下文钩子经同一 runner 直接投影，不能再次调用外层包装。
          if (runner.hasHandlers('context') || runner.hasHandlers('context_with_system')) return runner.emitContext(synced)
          return sdkTransform ? sdkTransform(synced, abortSignal) : synced
        }
        stream.abortSignal.throwIfAborted()
        if (continuing && projected?.length) {
          // 断点可能以工具结果或合成的步骤提醒结束，都不能作为新一轮输入触发 input。
          await session.agent.continue()
        } else {
          const user = messages.findLast(m => m.role === 'user')?.content
          const prompt = typeof user === 'string' ? user : user?.map(p => p.type === 'text' ? p.text : '').join('\n')
          const images = typeof user === 'string' ? [] : user?.filter(p => p.type === 'image')
          promptFizzMessage = messages.findLast(m => m.role === 'user')
          await session.prompt(prompt || '[attachment]', {
            expandPromptTemplates: false, images,
            // 扩展已消费输入，不是模型空响应；不能把它作为可重试失败。
            preflightResult(disposition) {
              if (disposition === 'handled') result.finishReason = 'handled'
            }
          })
        }
        await session.waitForIdle()
      } finally {
        stream.abortSignal.removeEventListener('abort', abort)
        // dispose 仅释放 SDK 资源；生命周期事件由嵌入方负责配对。
        try {
          if (session.extensionRunner.hasHandlers('session_shutdown')) {
            await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' })
          }
        } finally {
          if (opts.piSession) {
            opts.piSession.providerStream = undefined
            opts.piSession.runner = undefined
            opts.piSession.active = undefined
          }
          applyExtensionCompactions()
          // 仅保留最终失败/取消的部分消息；已经重试成功的失败分支不进入历史。
          if (interrupted?.content.length) history.record(interrupted)
          history.finish(compactionCheckpoint)
          session.dispose()
        }
      }
    } catch (error) {
      result.error = error
    } finally {
      releaseRuntime?.()
    }
    if (stream.abortSignal.aborted) {
      result.finishReason = signal.aborted ? 'aborted' : 'stop'
      result.error = undefined
    } else if (result.error) {
      result.finishReason = (result.error as Error & { finishReason?: string }).finishReason === 'content-filter'
        ? 'content-filter' : 'error'
      send({ type: 'error', message: result.error instanceof Error ? result.error.message : String(result.error) })
    }
    return { ...result, totalUsage: stream.usage, loopStop: guard.stop }
  }
  const done = run().finally(() => { if (!stop.signal.aborted) output.close() })
  return { events, done }
}
