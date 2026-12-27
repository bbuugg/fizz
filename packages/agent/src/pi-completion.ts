/** 无工具的单次 Pi 补全：标题与 Git 不再为一条文本创建第二种模型 / 消息协议。 */
import { InMemoryCredentialStore } from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { AiModelConfig } from '@fizz/contracts/types'
import { piTransport } from './pi-transport'
import { debugHttpFetch } from './resolve-model'

export async function completePiText(input: {
  model: AiModelConfig
  system: string
  prompt: string
  maxOutputTokens: number
  abortSignal?: AbortSignal
}) {
  const runtime = await ModelRuntime.create({ credentials: new InMemoryCredentialStore(), modelsPath: null,
    refreshOnCreate: false, allowModelNetwork: false, signal: input.abortSignal })
  try {
    const transport = await piTransport(runtime, input.model, { modelSettings: { maxOutputTokens: input.maxOutputTokens } },
      [], 200000, false, true)
    if (!transport) throw new Error('Pi: model unavailable')
    const response = await runtime.completeSimple(transport.model, {
      systemPrompt: input.system,
      messages: [{ role: 'user', content: input.prompt, timestamp: Date.now() }]
    }, { maxTokens: input.maxOutputTokens, maxRetries: 1, signal: input.abortSignal, fetch: debugHttpFetch })
    if (response.stopReason === 'error' || response.stopReason === 'aborted') {
      throw new Error(response.errorMessage || `Pi: ${response.stopReason}`)
    }
    return { text: response.content.flatMap(p => p.type === 'text' ? [p.text] : []).join(''),
      finishReason: response.stopReason, usage: { outputTokens: response.usage.output } }
  } finally {
    await runtime.dispose()
  }
}
