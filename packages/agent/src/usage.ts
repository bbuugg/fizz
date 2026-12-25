/** SDK 单步、整轮和断点续跑用量统一口径；计费累计与最后一步的上下文测量分开。 */
export type RawUsage = {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  reasoningTokens?: number
  cachedInputTokens?: number
}

export function normalizeUsage(usage: unknown): RawUsage | null {
  if (!usage || typeof usage !== 'object') return null
  const u = usage as Record<string, unknown>
  const num = (v: unknown): number | undefined =>
    typeof v === 'number' && Number.isFinite(v) ? v : undefined
  const inputTokens = num(u.inputTokens ?? u.promptTokens) ?? 0
  const outputTokens = num(u.outputTokens ?? u.completionTokens) ?? 0
  const totalTokens = num(u.totalTokens) ?? inputTokens + outputTokens
  const reasoningTokens = num(u.reasoningTokens ?? u.reasonedTokens) ??
    num((u.outputTokenDetails as Record<string, unknown> | undefined)?.reasoningTokens)
  const cachedInputTokens = num(u.cachedInputTokens) ??
    num((u.inputTokenDetails as Record<string, unknown> | undefined)?.cacheReadTokens)
  return {
    inputTokens, outputTokens, totalTokens,
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {})
  }
}

export function mergeRawUsage(a: RawUsage | null, b: RawUsage | null): RawUsage | null {
  if (!a) return b
  if (!b) return a
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    totalTokens: a.totalTokens + b.totalTokens,
    ...(a.reasoningTokens !== undefined || b.reasoningTokens !== undefined
      ? { reasoningTokens: (a.reasoningTokens ?? 0) + (b.reasoningTokens ?? 0) }
      : {}),
    ...(a.cachedInputTokens !== undefined || b.cachedInputTokens !== undefined
      ? { cachedInputTokens: (a.cachedInputTokens ?? 0) + (b.cachedInputTokens ?? 0) }
      : {})
  }
}
