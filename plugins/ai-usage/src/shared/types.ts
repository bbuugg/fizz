export type ProviderKind = 'balance' | 'quota' | 'local'

export type ProviderStatus = 'ok' | 'error' | 'unconfigured'

export type MetricFormat = 'currency' | 'tokens' | 'percent' | 'number'

export interface UsageMetric {
  /** 稳定的文案 key，前端查不到翻译时回落到 label */
  key: string
  /** 可选兜底文案（如模型名） */
  label?: string
  /** 追加在翻译后的标题后的动态名称（如 Gemini 模型 ID） */
  name?: string
  used?: number
  total?: number
  remaining?: number
  /** 已用百分比 0..100 */
  percent?: number
  format?: MetricFormat
  /** 货币符号、tokens、requests 等 */
  unit?: string
  /** 重置时间（epoch ms） */
  resetsAt?: number
  /** 窗口长度（分钟），用于通用窗口标签 */
  windowMinutes?: number
  unlimited?: boolean
}

export interface UsageDetail {
  key?: string
  label?: string
  value: string
}

export interface UsageError {
  key: string
  detail?: string
}

export interface ProviderUsage {
  id: string
  name: string
  kind: ProviderKind
  status: ProviderStatus
  metrics: UsageMetric[]
  details?: UsageDetail[]
  updatedAt: number
  stale?: boolean
  error?: UsageError
  source?: string
}

export interface UsageSnapshot {
  providers: ProviderUsage[]
  fetchedAt: number
  refreshIntervalMs: number
}
