/** Pi 负责模型请求、步骤调度与上下文策略；Fizz 保留配置、权限、安全边界和持久化。
 * 每次尝试独立一个内存会话，绝不发现 ~/.pi、项目扩展或 Pi 自带的本地工具。
 */
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isToolContentOutput } from '@fizz/contracts'
import { pluginsSafeMode } from '@fizz/plugin/loader'
import { asSchema, streamText, type ModelMessage, type ToolSet } from 'ai'
import { createAssistantMessageEventStream, getCurrentSystemMessage, getSystemMessageText, InMemoryCredentialStore, type Message, type SimpleStreamOptions, type TranscriptContext, type AssistantMessage, type ToolCall } from '@earendil-works/pi-ai'
import {
  calculateContextTokens, estimateTokens, type AgentSession, createAgentSession, createExtensionRuntime, DefaultResourceLoader, ModelRuntime, SettingsManager,
  type ExtensionFactory, type LoadExtensionsResult, type ResourceLoader, type ToolDefinition
} from '@earendil-works/pi-coding-agent'
import type { AgentStreamEvent, AiModelConfig } from '@fizz/contracts/types'
import { piContextTokens, piHistory, type PiSessionState } from './pi-history'
import { installedPiExtensions } from './pi-extensions'
import { piTransport } from './pi-transport'
import { currentPluginCallContext, withPluginCallContext, type StepTiming } from '@fizz/plugin'
import { adaptStreamPart, limitToolConcurrency, type AgentEngine, type AgentEngineOptions, type AgentEngineResult } from './engine'
import { guardStream, LoopGuard } from './loop-guard'
import { compactionSummaryMessage, isConversationUserMessage, toToolOutput } from './model-messages'
import { estimateMessagesTokens } from './context'
import { withoutLoopHint } from './step-context'
import { interruptibleStream } from './stream-lifecycle'
import { normalizeUsage } from './usage'

interface PiOptions extends AgentEngineOptions {
  resume?: boolean
  piSession?: PiSessionState
  piModel?: AiModelConfig
  reasoning?: boolean
  piWindow?: number
  allowImages?: boolean
  piExtensions?: readonly ExtensionFactory[]
  /** 与 Fizz 消息同序的真实用户消息 id，用于把扩展压缩锚点写回持久历史。 */
  userMessageIds?: readonly string[]
}

type SavedCompaction = NonNullable<Parameters<ReturnType<typeof piHistory>['finish']>[0]>

export async function resources(system: string, factories?: readonly ExtensionFactory[], extensionDir?: string): Promise<ResourceLoader> {
  let extensions: LoadExtensionsResult = { extensions: [], errors: [], runtime: createExtensionRuntime() }
  const safe = pluginsSafeMode()
  const paths = !safe && extensionDir ? await installedPiExtensions(extensionDir) : []
  if (!safe && (factories?.length || paths.length)) {
    // 仅加载宿主显式传入的代码。使用不存在的隔离路径，不把工作区或 ~/.pi 当作包源。
    const root = join(tmpdir(), `fizz-pi-${randomUUID()}`)
    const loader = new DefaultResourceLoader({
      cwd: root, agentDir: root, settingsManager: SettingsManager.inMemory(),
      // 固定 Fizz 基础提示词，不让 SDK 把服务进程 cwd 和内部 provider 名追加到远端工作区。
      additionalExtensionPaths: paths,
      extensionFactories: [{ name: 'fizz-base', factory: pi => {
        pi.on('before_agent_start', () => ({ systemPrompt: system }))
      } }, ...(factories ?? [])],
      noExtensions: true, noContextFiles: true,
      noSkills: true, noPromptTemplates: true, noThemes: true
    })
    extensions = await loader.loadProjectTrustExtensions()
    if (extensions.errors.length) throw new Error(extensions.errors.map(e => `${e.path}: ${e.error}`).join('; '))
    // SDK 先加载磁盘再加载内联工厂。宿主基础提示必须排第一，不能覆盖扩展修改。
    const base = extensions.extensions.findIndex(ext => ext.path === '<inline:fizz-base>')
    if (base > 0) extensions.extensions.unshift(...extensions.extensions.splice(base, 1))
    if (extensions.extensions.some(ext => ext.tools.size)) throw new Error('Pi: tools must be registered through Fizz')
  }
  return {
    getExtensions: () => extensions,
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => extensions.extensions.length ? system : undefined,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
    extendResources: () => {}, reload: async () => {}
  }
}

/** 只给模型声明，不给 AI SDK 执行函数，避免同一个写操作执行两次。 */
function declarations(tools: ToolSet): ToolSet {
  return Object.fromEntries(Object.entries(tools).map(([name, tool]) => [name, {
    description: tool.description, inputSchema: tool.inputSchema
  }]))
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
  const stream = guardStream(guard, opts.maxSteps, signal, opts.hasPendingSteer)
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
    const definitions = declarations(limited)
    const id = opts.piModel?.model ?? 'fizz-model'
    let transport: ReturnType<typeof piTransport>
    let messages = opts.messages
    let previousStep: StepTiming | undefined
    let started = 0
    let timings: StepTiming['tools'] = []
    let activeTools = new Set<string>()
    let nativeStep = false
    let runtime: ModelRuntime | undefined
    let forceFinal = false
    let skipRequest = false
    let compatibleSystem = opts.system
    const outputs = new Map<string, { raw: unknown; content: unknown }>()
    const calls = new Map<string, ToolCall>()
    // 扩展在 turn_end / agent_before_settle 写回的压缩要折回 Fizz 的持久消息。
    const fizzIndex = new WeakMap<object, number>()
    const fizzByToolCall = new Map<string, number>()
    const processedCompactions = new Set<string>()
    let compactionCheckpoint: SavedCompaction | undefined
    let promptFizzIndex: number | undefined
    // 包装本次 AgentSession 的流函数，保留 SDK 的真实模型、请求钩子与工具调度。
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
        if (skipRequest) {
          message.stopReason = 'stop'
          bus.push({ type: 'done', reason: 'stop', message })
          return
        }
        activeTools = new Set(forceFinal ? [] : enabled.filter(name => Object.hasOwn(definitions, name)))
        requestSignal.throwIfAborted()
        started = performance.now()
        timings = []
        calls.clear()
        outputs.clear()
        const [head, ...transcript] = context.messages
        if (nativeStep && head?.role !== 'system') throw new Error('Pi: context lost the system prompt')
        const system = head?.role === 'system' ? getSystemMessageText(head) : compatibleSystem
        const native = nativeStep && transport ? await transport.request(sdkStream, transcript, activeTools, requestSignal, system, hooks) : undefined
        if (native && transport) {
          for await (const part of interruptibleStream(native, requestSignal)) {
            if (part.type === 'error') throw new Error(part.error.errorMessage || 'Pi: upstream request failed')
            if (part.type === 'text_delta') {
              const delta = stream.text(part.delta)
              if (delta) send({ type: 'text-delta', delta })
            } else if (part.type === 'thinking_delta') {
              send({ type: 'reasoning-delta', delta: part.delta })
            } else if (part.type === 'toolcall_start' || part.type === 'toolcall_delta') {
              const tool = part.partial.content[part.contentIndex]
              if (tool?.type === 'toolCall' && tool.id) send({ type: 'tool-call-delta', toolCallId: tool.id,
                toolName: tool.name, inputTextDelta: part.type === 'toolcall_delta' ? part.delta : '' })
            } else if (part.type === 'done') {
              stream.abortSignal.throwIfAborted()
              if (part.reason === 'deferred') throw new Error('Pi: deferred response not supported')
              const answer = part.message
              for (const call of answer.content) {
                if (call.type !== 'toolCall') continue
                if (!activeTools.has(call.name) || !call.id || calls.has(call.id)) throw new Error('Pi: unexpected tool call')
                calls.set(call.id, call)
                send({ type: 'tool-call', toolCallId: call.id, toolName: call.name, input: call.arguments })
              }
              const u = answer.usage
              const usage = { inputTokens: u.input + u.cacheRead + u.cacheWrite, outputTokens: u.output,
                cachedInputTokens: u.cacheRead, reasoningTokens: u.reasoning, totalTokens: u.totalTokens }
              result.lastStepUsage = usage
              stream.finishStep(usage)
              result.steps++
              result.finishReason = part.reason === 'length' ? 'length' : calls.size ? 'tool-calls' : 'stop'
              messages = [...messages, transport.checkpoint(answer)]
              fizzIndex.set(answer, messages.length - 1)
              result.error = undefined
              bus.push(part)
              return
            }
            bus.push(part)
          }
          stream.abortSignal.throwIfAborted()
          throw new Error('Pi: incomplete response')
        }
        // 非图片二进制附件不能安全映射为 Pi 消息；在发出请求之前选择兼容传输，不重放失败请求。
        bus.push({ type: 'start', partial: message })
        const step = streamText({
          model: opts.model, system, messages, tools: Object.fromEntries(Object.entries(definitions).filter(([name]) => activeTools.has(name))), maxRetries: 0,
          abortSignal: requestSignal, toolChoice: forceFinal ? 'none' : undefined,
          temperature: opts.modelSettings?.temperature, maxOutputTokens: opts.modelSettings?.maxOutputTokens,
          reasoning: opts.modelSettings?.reasoningEffort
        })
        for await (const part of interruptibleStream(step.fullStream, requestSignal)) {
          if (part.type === 'error') throw part.error
          if (part.type === 'abort') throw new Error('Pi request aborted')
          const event = adaptStreamPart(part)
          if (part.type === 'text-delta' || part.type === 'reasoning-delta') {
            const thinking = part.type === 'reasoning-delta'
            const delta = thinking ? part.text : stream.text(part.text)
            if (!delta) continue
            const last = message.content.at(-1)
            if (thinking && last?.type === 'thinking') last.thinking += delta
            else if (!thinking && last?.type === 'text') last.text += delta
            else message.content.push(thinking ? { type: 'thinking', thinking: delta } : { type: 'text', text: delta })
            bus.push({ type: thinking ? 'thinking_delta' : 'text_delta', delta, contentIndex: message.content.length - 1, partial: message })
            send({ type: part.type, delta })
          } else if (part.type === 'tool-call') {
            if (!activeTools.has(part.toolName) || calls.has(part.toolCallId)) throw new Error('Pi: unexpected tool call')
            const call: ToolCall = { type: 'toolCall', id: part.toolCallId, name: part.toolName,
              arguments: part.input as ToolCall['arguments'],
              ...(part.invalid ? { argumentsError: 'Invalid tool arguments' } : {}) }
            calls.set(call.id, call)
            message.content.push(call)
            if (event) send(event)
          } else if (event?.type === 'tool-call-delta') send(event)
        }
        stream.abortSignal.throwIfAborted()
        const response = await step.response
        const usage = await step.usage
        const finish = await step.finishReason
        if (finish === 'error') throw new Error('Pi: model request failed')
        result.lastStepUsage = usage
        stream.finishStep(usage)
        const raw = normalizeUsage(usage)
        if (raw) Object.assign(message.usage, { input: raw.inputTokens, output: raw.outputTokens,
          totalTokens: raw.totalTokens, reasoning: raw.reasoningTokens })
        result.steps++
        result.finishReason = finish
        messages = [...messages, ...response.messages.filter(m => m.role === 'assistant')]
        fizzIndex.set(message, messages.length - 1)
        result.error = undefined
        message.stopReason = finish === 'length' ? 'length' : calls.size ? 'toolUse' : 'stop'
        bus.push({ type: 'done', reason: message.stopReason, message })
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
      runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null,
        refreshOnCreate: false, allowModelNetwork: false, signal })
      const customTools: ToolDefinition[] = []
      for (const [name, tool] of Object.entries(limited)) {
        const execute = tool.execute
        if (!execute || /[*]/.test(name) || /^[+-]/.test(name)) throw new Error(`Pi: unsupported tool ${name}`)
        const schema = asSchema(tool.inputSchema)
        const parameters = await schema.jsonSchema
        const description = typeof tool.description === 'function'
          ? tool.description({ context: undefined }) : tool.description
        customTools.push({ name, label: name, description: description ?? name,
          parameters: parameters as ToolDefinition['parameters'],
          async execute(toolCallId, input, piSignal) {
            const call = calls.get(toolCallId)
            if (!call || call.name !== name || !activeTools.has(name) || call.argumentsError) throw new Error('Invalid tool call')
            const abortSignal = piSignal ? AbortSignal.any([stream.abortSignal, piSignal]) : stream.abortSignal
            abortSignal.throwIfAborted()
            // Pi 的 JSON Schema 不含 Zod refine/transform。兼容传输已在 AI SDK 内校验，不能再变换一次。
            const checked = nativeStep && schema.validate ? await schema.validate(input) : undefined
            if (checked && !checked.success) throw checked.error
            abortSignal.throwIfAborted()
            const parent = currentPluginCallContext()
            const output = await withPluginCallContext({ ...parent, ...(parent?.trace ? {
              trace: { ...parent.trace, parentToolCallId: toolCallId }
            } : {}) }, async () => execute(checked ? checked.value : input, { messages, toolCallId, abortSignal, context: undefined }))
            const content = isToolContentOutput(output) && output.content.every(p => p.type !== 'audio')
              ? output.content
              : [{ type: 'text' as const, text: typeof output === 'string' ? output : JSON.stringify(output) ?? 'OK' }]
            outputs.set(toolCallId, { raw: output, content: structuredClone(content) })
            return { content, details: undefined }
          }
        })
      }
      const history = piHistory(opts.piSession, opts.piModel)
      if (opts.piModel) transport = piTransport(runtime, opts.piModel, opts, customTools,
        opts.piWindow ?? 200000, opts.allowImages !== false, opts.reasoning !== false, history)
      // 只有无原生模型映射的兼容模式需要占位模型；该模型不允许直接发请求。
      if (!transport) runtime.registerProvider('fizz', { api: 'fizz', baseUrl: 'https://fizz.invalid', apiKey: 'in-process',
        streamSimple: () => { throw new Error('Pi: missing host transport') },
        models: [{ id, name: id, reasoning: true, input: ['text', 'image'],
          contextWindow: opts.piWindow ?? 200000, maxTokens: opts.modelSettings?.maxOutputTokens ?? 8192,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } }] })
      const model = transport?.model ?? runtime.getModel('fizz', id)
      if (!model) throw new Error('Pi: model unavailable')
      const continuing = !!opts.resume || messages.at(-1)?.role === 'tool'
      const prior = !continuing && messages.at(-1)?.role === 'user' ? messages.slice(0, -1) : messages
      const projected = transport?.project(prior)
      history.seed(prior, projected ?? [])
      const expanded = prior.flatMap((m, index) => m.role === 'tool' ? m.content.map(() => index) : [index])
      if (projected && projected.length === expanded.length) {
        projected.forEach((m, index) => fizzIndex.set(m as object, expanded[index]!))
      }
      for (const entry of history.manager.getEntries()) {
        if (entry.type === 'compaction') processedCompactions.add(entry.id)
      }
      const resourceLoader = await resources(opts.system, opts.piExtensions, opts.piSession?.extensionDir)
      const effort = opts.modelSettings?.reasoningEffort
      const thinkingLevel = model.reasoning && effort && effort !== 'none' && effort !== 'provider-default' ? effort : 'off'
      const { session } = await createAgentSession({
        modelRuntime: runtime, model, thinkingLevel, resourceLoader,
        sessionManager: history.manager, settingsManager: SettingsManager.inMemory({
          compaction: { enabled: false }, retry: { enabled: false }, cacheWarming: 'off'
        }), noTools: 'builtin', tools: customTools.map(t => t.name), customTools
      })
      const sdkStream = session.agent.streamFunction
      if (opts.piSession && transport) opts.piSession.providerStream = summaryStream(session)
      session.agent.streamFunction = (selected, context, hooks) => {
        if (selected.provider !== model.provider || selected.id !== model.id || selected.api !== model.api) {
          throw new Error('Pi: model selection must go through Fizz')
        }
        const enabled = session.getActiveToolNames()
        if (opts.piSession && nativeStep && resourceLoader.getExtensions().extensions.length) {
          opts.piSession.turn = { system: compatibleSystem, tools: enabled }
        }
        return request(sdkStream, enabled, context, hooks)
      }
      if (opts.piSession) opts.piSession.active = history.manager
      const fizzIndexOfEntry = (entryId: string) => {
        const entry = history.manager.getEntry(entryId)
        if (!entry || entry.type !== 'message') return undefined
        const message = entry.message
        const mapped = fizzIndex.get(message as object)
        if (mapped !== undefined) return mapped
        if (message.role === 'toolResult') return fizzByToolCall.get(message.toolCallId)
        if (message.role === 'user') return promptFizzIndex
        return undefined
      }
      // 扩展（如轮次上限插件）在边界写回 compaction / custom_message；把摘要折回 Fizz 持久消息。
      const applyExtensionCompactions = () => {
        for (const entry of history.manager.getBranch()) {
          if (entry.type !== 'compaction' || processedCompactions.has(entry.id)) continue
          processedCompactions.add(entry.id)
          const summary = entry.summary?.trim()
          if (!summary) continue
          const keptIndex = entry.firstKeptEntryId ? fizzIndexOfEntry(entry.firstKeptEntryId) : undefined
          if (keptIndex === undefined) continue
          let anchor = keptIndex
          while (anchor >= 0 && !(messages[anchor]?.role === 'user' && isConversationUserMessage(messages[anchor]!))) anchor -= 1
          if (anchor < 0) continue
          const kept = messages.slice(anchor)
          const keptUsers = kept.filter(isConversationUserMessage).length
          const retainedFrom = opts.userMessageIds?.at(-keptUsers)
          if (!retainedFrom) continue
          const before = estimateMessagesTokens(messages)
          const next = [compactionSummaryMessage(summary), ...kept]
          messages = next
          send({ type: 'compaction-delta', delta: '', before })
          send({ type: 'compaction-delta', delta: summary })
          send({ type: 'compaction-end', after: estimateMessagesTokens(next), retainedFrom })
          const { systemMessage: _system, ...checkpoint } = entry
          compactionCheckpoint = checkpoint as SavedCompaction
        }
      }
      const abort = () => { void session.abort() }
      try {
        stream.abortSignal.throwIfAborted()
        stream.abortSignal.addEventListener('abort', abort, { once: true })
        session.subscribe(event => {
          if (event.type === 'tool_execution_end') {
            timings.push({ toolCallId: event.toolCallId, toolName: event.toolName,
              durationMs: event.durationMs ?? 0, failed: event.isError })
          }
          if (event.type !== 'turn_end' || event.message.role !== 'assistant') return
          if (event.message.stopReason === 'error') {
            result.error ??= new Error(event.message.errorMessage || 'Pi: model response failed')
            return
          }
          const toolMessages: ModelMessage[] = []
          const parts: Array<NonNullable<Parameters<LoopGuard['recordStep']>[0]>[number]> = []
          for (const item of event.toolResults) {
            const { toolName, toolCallId, isError } = item
            const original = outputs.get(toolCallId)
            const output = original && isDeepStrictEqual(original.content, item.content) ? original.raw
              : item.content.some(p => p.type === 'image') ? { type: 'tool-content', content: item.content }
              : item.content.map(p => p.type === 'text' ? p.text : '').join('\n')
            send({ type: 'tool-result', toolName, toolCallId, output, ...(isError ? { isError } : {}) })
            parts.push({ type: 'tool-call', toolName, toolCallId, input: calls.get(toolCallId)?.arguments },
              { type: isError ? 'tool-error' : 'tool-result', toolName, toolCallId, output, error: output })
            toolMessages.push({ role: 'tool', content: [{ type: 'tool-result', toolName, toolCallId,
              output: toToolOutput(output, isError, opts.allowImages) }] })
          }
          messages = [...messages, ...toolMessages]
          const toolBase = messages.length - toolMessages.length
          event.toolResults.forEach((item, index) => {
            fizzIndex.set(item as object, toolBase + index)
            fizzByToolCall.set(item.toolCallId, toolBase + index)
          })
          guard.recordStep(parts)
          const total = nativeStep && event.message.usage && calculateContextTokens(event.message.usage)
          const piTokens = total && total > 0 ? total + event.toolResults.reduce((n, m) => n + estimateTokens(m), 0) : undefined
          result.contextMeasurement = { messages, usage: result.lastStepUsage, toolMessages, piTokens }
          previousStep = { durationMs: performance.now() - started, tools: timings }
        })
        if (resourceLoader.getExtensions().extensions.length) {
          await session.bindExtensions({})
          if (opts.piSession) opts.piSession.runner = session.extensionRunner
        }
        // 在 SDK 的上下文阶段同步 Fizz 断点。原生 transformContext、convertToLlm 各自只跑一次，
        // 插话、压缩及末步限制先于扩展，扩展改写不覆盖持久历史。
        const restored = continuing && resourceLoader.getExtensions().extensions.length ? opts.piSession?.turn : undefined
        if (restored) session.setActiveToolsByName(session.getActiveToolNames().filter(name => restored.tools.includes(name)))
        const sdkTransform = session.agent.transformContext
        const runner = session.extensionRunner
        const userSource = messages.at(-1)
        session.agent.transformContext = async (branch, abortSignal) => {
          stream.abortSignal.throwIfAborted()
          abortSignal?.throwIfAborted()
          if (guard.stop && opts.hasPendingSteer?.()) guard.reset()
          skipRequest = result.steps >= opts.maxSteps || !!guard.stop
          if (skipRequest) return []
          applyExtensionCompactions()
          // 先绑定本轮 input 变换，自动压缩与重试也必须使用同一份输入。
          if (!continuing && !result.steps && userSource?.role === 'user' && runner.hasHandlers('input')) {
            const nativeInput = branch.findLast(m => m.role === 'user')
            if (nativeInput) history.setInput(userSource, nativeInput)
          }
          const clean = withoutLoopHint(messages)
          const current = transport?.project(clean)
          const sections = getCurrentSystemMessage(branch)?.sections
          compatibleSystem = resourceLoader.getExtensions().extensions.length ? restored?.system ?? session.systemPrompt
            : [sections?.preamble, sections?.rules, opts.system].filter(Boolean).join('\n\n')
          const system = { role: 'system' as const, content: compatibleSystem, timestamp: 0 }
          const piTokens = current && piContextTokens([system, ...history.requestContext(current, clean)])
          const next = await opts.onStepBoundary?.({ messages: clean, stepNumber: result.steps, piTokens,
            measurement: result.contextMeasurement, previousStep })
          messages = guard.prepare(next?.messages ?? clean)
          forceFinal = next?.toolChoice === 'none'
          abortSignal?.throwIfAborted()
          const input = messages === clean ? current : transport?.project(messages)
          nativeStep = !!input
          if (!input) {
            if (runner.hasHandlers('context') || runner.hasHandlers('context_with_system') || runner.hasHandlers('input')) {
              throw new Error('Pi context hooks cannot process this attachment type')
            }
            return []
          }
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
          const images = typeof user === 'string' ? [] : user?.flatMap(p => p.type === 'file' && p.mediaType.startsWith('image/') && p.data instanceof Uint8Array
            ? [{ type: 'image' as const, mimeType: p.mediaType, data: Buffer.from(p.data).toString('base64') }] : [])
          promptFizzIndex = messages.findLastIndex(m => m.role === 'user')
          await session.prompt(prompt || '[attachment]', {
            expandPromptTemplates: false, images,
            // 扩展已消费输入，不是空响应；外层重试会重复扩展的副作用。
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
          history.finish(compactionCheckpoint)
          session.dispose()
        }
      }
    } catch (error) {
      result.error = error
    } finally {
      await runtime?.dispose()
    }
    if (stream.abortSignal.aborted) {
      result.finishReason = signal.aborted ? 'aborted' : 'stop'
      result.error = undefined
    } else if (result.error) {
      result.finishReason = 'error'
      send({ type: 'error', message: result.error instanceof Error ? result.error.message : String(result.error) })
    }
    return { ...result, totalUsage: stream.usage, loopStop: guard.stop }
  }
  const done = run().finally(() => { if (!stop.signal.aborted) output.close() })
  return { events, done }
}
