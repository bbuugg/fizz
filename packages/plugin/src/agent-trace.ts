/** 只读执行追踪契约。缺失指标不补零；step usage 与 turn usage 不相加。 */
export interface AgentTraceTarget {
  conversationId: string
  requestId: string
  workspaceId?: string
  backend?: string
  parentToolCallId?: string
}
export interface AgentTraceEvent extends AgentTraceTarget {
  version: 1
  sequence: number
  at: number
  kind: string
  data: Record<string, unknown>
}
export type AgentTraceCapture = 'metrics' | 'redacted' | 'detailed'
export interface AgentTraceBatch {
  events: AgentTraceEvent[]
  dropped: number
}
