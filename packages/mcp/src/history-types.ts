/** 会话历史回溯（MCP history）的授权设置、证据与回执类型。 */

/** 会话历史回溯：内置 Agent（含容器）和外部 ACP 分别授权。 */
export interface HistoryMcpSettings {
  builtin: boolean
  acp: boolean
  /** 只授权本轮自动交接区间。缺省授权本轮之前的历史。 */
  incrementalOnly?: boolean
}

export interface HistoryEvidence {
  messageId: string
  role?: 'user' | 'assistant'
  toolCallId?: string
  toolName?: string
  status?: 'success' | 'error' | 'pending'
  text: string
}

export type HistoryAction = 'overview' | 'search' | 'read' | 'around' | 'tools' | 'tasks'
export interface HistoryLookupUsage {
  queries: number
  characters: number
  exhausted?: boolean
  sources: { action: HistoryAction; messageId: string }[]
}

/** 仅保存用量和可定位的来源，不复制查询词和原文。offered 只表示已传给适配器。 */
export interface HistoryReceipt extends HistoryLookupUsage {
  status: 'disabled' | 'unsupported' | 'failed' | 'offered' | 'used' | 'empty' | 'revoked'
  scope: 'builtin' | 'prior' | 'incremental'
  messages?: number
}

export const HISTORY_QUERY_LIMIT = 8
export const HISTORY_CHARACTER_LIMIT = 32_000
