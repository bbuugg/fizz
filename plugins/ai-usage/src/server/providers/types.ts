import type { ProviderKind, UsageDetail, UsageMetric } from '../../shared/types'

export interface ProviderData {
  metrics: UsageMetric[]
  details?: UsageDetail[]
  source?: string
}

export interface ProviderAdapter {
  id: string
  name: string
  kind: ProviderKind
  /** 覆盖全局刷新间隔（毫秒） */
  ttlMs?: number
  fetch(now: number): Promise<ProviderData>
}

export interface SessionsBridge {
  listMessageFacts(query: { since?: number; until?: number }): Promise<
    Array<{
      role: 'user' | 'assistant'
      createdAt: number
      modelId?: string
      inputTokens?: number
      outputTokens?: number
      totalTokens?: number
      cachedInputTokens?: number
    }>
  >
}

export interface PluginCtx {
  sessions?: SessionsBridge
  rpc: {
    handle(
      method: string,
      handler: (payload: unknown) => Promise<unknown> | unknown,
      options?: { timeoutMs?: number }
    ): () => void
  }
  inject(services: string[], fn: (ctx: PluginCtx) => void): void
}
