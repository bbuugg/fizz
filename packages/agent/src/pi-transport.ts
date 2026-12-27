/** Fizz 历史是唯一真源。每步从最新 checkpoint 投影 Pi 消息；同轮尽量复用原生签名。 */
import type { ModelMessage } from 'ai'
import type { Api, AssistantMessage, Context, ImageContent, Message, Model, SimpleStreamOptions, TextContent, ToolCall } from '@earendil-works/pi-ai'
import { ModelRuntime, type AgentSession, type ToolDefinition } from '@earendil-works/pi-coding-agent'
import { InMemoryCredentialStore, normalizeContext } from '@earendil-works/pi-ai'
import { interruptibleStream } from './stream-lifecycle'
import type { AiModelConfig } from '@fizz/contracts/types'
import type { AgentEngineOptions } from './engine'
import type { piHistory } from './pi-history'
import { debugHttpFetch } from './resolve-model'

type Block = TextContent | ImageContent
const text = (value: string): TextContent => ({ type: 'text', text: value })

// 扩展直接调 runtime.complete 时也使用 Fizz 配置的凭据与 HTTP 策略，但注册表仍只暴露占位 key。
type PrepareRequest = (model: Model<Api>, options?: Record<string, unknown>) => Promise<unknown>
const originalPrepare = new WeakMap<ModelRuntime, PrepareRequest>()
const runtimeConfig = new WeakMap<ModelRuntime, AiModelConfig>()
function bridgeRequest(runtime: ModelRuntime, config: AiModelConfig) {
  runtimeConfig.set(runtime, config)
  const target = runtime as unknown as { prepareRequest?: PrepareRequest }
  if (typeof target.prepareRequest !== 'function' || originalPrepare.has(runtime)) return
  const original = target.prepareRequest.bind(runtime)
  originalPrepare.set(runtime, original)
  target.prepareRequest = (model, options) => {
    const current = runtimeConfig.get(runtime) ?? config
    return original(model, {
      ...(options ?? {}),
      apiKey: current.apiKey || 'EMPTY',
      fetch: debugHttpFetch,
      maxRetries: 0
    })
  }
}

function provider(config: AiModelConfig) {
  const url = config.baseURL?.trim().replace(/\/+$/, '')
  switch (config.kind) {
    case 'anthropic':
      // Anthropic SDK 自己追加 /v1/messages，Fizz 的 API 根地址通常含 /v1。
      return { api: 'anthropic-messages', baseUrl: url?.replace(/\/v1$/, '') || 'https://api.anthropic.com' }
    case 'google':
      return { api: 'google-generative-ai', baseUrl: url || 'https://generativelanguage.googleapis.com/v1beta' }
    case 'deepseek':
      return { api: 'openai-completions', baseUrl: url || 'https://api.deepseek.com' }
    case 'openai-compatible':
      if (!url) throw new Error('Pi: OpenAI-compatible provider requires a base URL')
      return { api: config.apiStyle === 'responses' ? 'openai-responses' : 'openai-completions', baseUrl: url }
    case 'openai':
      return { api: config.apiStyle === 'chat-completions' ? 'openai-completions' : 'openai-responses',
        baseUrl: url || 'https://api.openai.com/v1' }
  }
}

/** 不从 URL 拉取附件，也不丢弃 Pi 不支持的 PDF 等文件：整步交回原传输层。 */
function userContent(content: Extract<ModelMessage, { role: 'user' }>['content']): string | Block[] | undefined {
  if (typeof content === 'string') return content
  const blocks: Block[] = []
  for (const p of content) {
    if (p.type === 'text') blocks.push(text(p.text))
    else if (p.type === 'file' && p.mediaType.startsWith('image/') && p.data instanceof Uint8Array) {
      blocks.push({ type: 'image', mimeType: p.mediaType, data: Buffer.from(p.data).toString('base64') })
    } else return undefined
  }
  return blocks
}

function history(messages: ModelMessage[], model: Model<Api>, originals: WeakMap<ModelMessage, AssistantMessage>) {
  const result: Message[] = []
  for (const m of messages) {
    const timestamp = result.length
    if (m.role === 'system') {
      if (typeof m.content !== 'string') return
      result.push({ role: 'system', content: m.content, timestamp })
    } else if (m.role === 'user') {
      const content = userContent(m.content)
      if (content === undefined) return
      result.push({ role: 'user', content, timestamp })
    } else if (m.role === 'assistant') {
      const original = originals.get(m)
      if (original) { result.push(original); continue }
      const content: AssistantMessage['content'] = []
      if (typeof m.content === 'string') content.push(text(m.content))
      else for (const part of m.content) {
        if (part.type === 'text') content.push(text(part.text))
        else if (part.type === 'reasoning') content.push({ type: 'thinking', thinking: part.text })
        else if (part.type === 'tool-call') content.push({ type: 'toolCall', name: part.toolName,
          id: part.toolCallId, arguments: part.input as ToolCall['arguments'] })
        else return
      }
      result.push({ role: 'assistant', content, timestamp, api: model.api, provider: model.provider, model: model.id,
        stopReason: content.some(p => p.type === 'toolCall') ? 'toolUse' : 'stop',
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } })
    } else {
      for (const p of m.content) {
        if (p.type !== 'tool-result') return
        const content: Block[] = []
        const out = p.output
        if (out.type === 'content') {
          for (const block of out.value) {
            if (block.type === 'text') content.push(text(block.text))
            else if (block.type === 'file' && block.mediaType.startsWith('image/') && block.data.type === 'data') {
              const data = block.data.data
              if (typeof data !== 'string') return
              content.push({ type: 'image', data, mimeType: block.mediaType })
            } else return
          }
        } else if ('value' in out) content.push(text(typeof out.value === 'string' ? out.value : JSON.stringify(out.value)))
        else return
        result.push({ role: 'toolResult', toolName: p.toolName, toolCallId: p.toolCallId, timestamp,
          isError: out.type === 'error-text' || out.type === 'error-json', content })
      }
    }
  }
  return result
}

/** 仅用于历史含附件而待压缩前缀为纯文本的兼容路径。 */
export async function streamPiSummary(config: AiModelConfig, messages: ModelMessage[], system: string,
  maxOutputTokens: number, window: number, onDelta: (text: string) => void, signal = new AbortController().signal) {
  signal.throwIfAborted()
  const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null,
    refreshOnCreate: false, allowModelNetwork: false, signal })
  try {
    const transport = piTransport(runtime, config, { modelSettings: { maxOutputTokens } }, [], window, false, false)
    const input = transport?.project(messages)
    if (!transport || !input) return false
    const source = await transport.request(runtime.streamSimple.bind(runtime), input, new Set(), signal, system)
    for await (const part of interruptibleStream(source, signal)) {
      if (part.type === 'text_delta') onDelta(part.delta)
      if (part.type === 'error') return false
      if (part.type === 'done') return !signal.aborted && part.reason === 'stop'
    }
    return false
  } finally {
    await runtime.dispose()
  }
}

export function piTransport(runtime: ModelRuntime, config: AiModelConfig, options: Pick<AgentEngineOptions, 'modelSettings'>,
  tools: ToolDefinition[], window: number, images: boolean, reasoning: boolean, session?: ReturnType<typeof piHistory>) {
  const endpoint = provider(config)
  if (!endpoint) return
  const id = config.model
  bridgeRequest(runtime, config)
  // 用户配置的展示名是扩展看到的 provider 身份；缺省仍落在内部占位 provider。
  const providerId = config.name?.trim() || 'fizz-upstream'
  // 实际 key 只随本次请求传递，不放进扩展可见的 provider 注册表。
  runtime.registerProvider(providerId, { ...endpoint, apiKey: 'in-process', models: [{
    id, name: id, reasoning, input: images ? ['text', 'image'] : ['text'], contextWindow: window,
    maxTokens: options.modelSettings?.maxOutputTokens ?? 8192,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  }] })
  const model = runtime.getModel(providerId, id)
  if (!model) throw new Error('Pi: upstream model unavailable')
  const originals = new WeakMap<ModelMessage, AssistantMessage>()
  const effort = options.modelSettings?.reasoningEffort
  function project(messages: ModelMessage[]) {
    const input = history(messages, model!, originals)
    return input && session ? session.restore(input, messages) : input
  }
  return {
    model, project,
    async request(stream: AgentSession['agent']['streamFunction'], transcript: Message[], active: ReadonlySet<string>,
      signal: AbortSignal, systemPrompt: string, hooks?: SimpleStreamOptions) {
      const context: Context = { systemPrompt, messages: transcript,
        tools: tools.filter(t => active.has(t.name)).map(({ name, description, parameters }) => ({ name, description, parameters })) }
      // 使用 createAgentSession 创建的原生请求函数；SDK 负责 provider 生命周期，宿主限定凭据和重试。
      return stream(model, normalizeContext(context), {
        ...hooks,
        sessionId: session?.manager.getSessionId(),
        signal, apiKey: config.apiKey || 'EMPTY', fetch: debugHttpFetch, maxRetries: 0,
        maxTokens: options.modelSettings?.maxOutputTokens, temperature: options.modelSettings?.temperature,
        reasoning: reasoning && effort !== 'none' && effort !== 'provider-default' ? effort : undefined,
        toolChoice: context.tools?.length ? 'auto' : undefined
      })
    },
    checkpoint(message: AssistantMessage): ModelMessage {
      const checkpoint: ModelMessage = { role: 'assistant', content: message.content.map(p => {
        if (p.type === 'thinking') return { type: 'reasoning', text: p.thinking }
        if (p.type === 'text') return text(p.text)
        return { type: 'tool-call', toolName: p.name, toolCallId: p.id, input: p.arguments }
      }) }
      session?.record(message)
      originals.set(checkpoint, message)
      return checkpoint
    }
  }
}
