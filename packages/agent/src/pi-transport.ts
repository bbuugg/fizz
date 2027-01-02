/** Pi 原生记录直接续聊；域消息只用于尚未进入 Pi 的输入或外部 Agent 交接。 */
import type { AssistantMessage, Context, Message, SimpleStreamOptions } from '@earendil-works/pi-ai'
import { ModelRuntime, type AgentSession, type ToolDefinition } from '@earendil-works/pi-coding-agent'
import { lazyApi, normalizeContext } from '@earendil-works/pi-ai'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import type { AgentEngineOptions } from './engine'
import type { piHistory } from './pi-history'
import { debugHttpFetch } from './resolve-model'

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

// 使用公开的 provider stream hook，让扩展的 modelRegistry.complete 也经过同一 HTTP 策略。
const nativeApis = {
  'openai-completions': lazyApi(() => import('@earendil-works/pi-ai/api/openai-completions')),
  'openai-responses': lazyApi(() => import('@earendil-works/pi-ai/api/openai-responses')),
  'anthropic-messages': lazyApi(() => import('@earendil-works/pi-ai/api/anthropic-messages')),
  'google-generative-ai': lazyApi(() => import('@earendil-works/pi-ai/api/google-generative-ai'))
}

export async function piTransport(runtime: ModelRuntime, config: AiModelConfig, options: Pick<AgentEngineOptions, 'modelSettings'>,
  tools: ToolDefinition[], window: number, images: boolean, reasoning: boolean, session?: ReturnType<typeof piHistory>) {
  const endpoint = provider(config)
  if (!endpoint) return
  const api = nativeApis[endpoint.api as keyof typeof nativeApis]
  const id = config.model
  // 用户配置的展示名是扩展看到的 provider 身份；缺省仍落在内部占位 provider。
  const providerId = config.name?.trim() || 'fizz-upstream'
  // 实际 key 只随本次请求传递，不放进扩展可见的 provider 注册表。
  runtime.registerProvider(providerId, { ...endpoint, streamSimple: (model, context, opts) =>
    api.streamSimple(model, context, { ...opts, fetch: debugHttpFetch, maxRetries: opts?.maxRetries ?? 0 }), models: [{
    id, name: id, reasoning, input: images ? ['text', 'image'] : ['text'], contextWindow: window,
    maxTokens: options.modelSettings?.maxOutputTokens ?? 8192,
    // Pi 的 xhigh / max 只有显式映射后才可选；原样映射，不做降级。
    thinkingLevelMap: { xhigh: 'xhigh', max: 'max' },
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
  }] })
  await runtime.setRuntimeApiKey(providerId, config.apiKey || 'EMPTY')
  const model = runtime.getModel(providerId, id)
  if (!model) throw new Error('Pi: upstream model unavailable')
  function project(messages: Message[]) {
    const input = messages.map(m => m.role === 'assistant' && m.api === 'fizz-history'
      ? { ...m, api: model!.api, provider: model!.provider, model: model!.id } : m)
    return session ? session.restore(input, messages) : input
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
        toolChoice: context.tools?.length ? 'auto' : undefined
      })
    },
    checkpoint(message: AssistantMessage): AssistantMessage {
      session?.record(message)
      return message
    }
  }
}
