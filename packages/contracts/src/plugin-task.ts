/** 插件长任务：宿主管生命周期 / 预算，data 的业务含义归插件。 */
export type PluginTaskStatus = 'running' | 'paused' | 'waiting' | 'completed' | 'stopped' | 'failed'
export interface PluginTaskLimits {
  maxRounds: number
  maxDurationMs: number
  maxTokens: number
}
export interface PluginConversationTask {
  id: string
  pluginId: string
  kind: string
  conversationId: string
  workspaceId: string
  title: string
  status: PluginTaskStatus
  reason?: string
  data: unknown
  limits: PluginTaskLimits
  rounds: number
  tokens: number
  elapsedMs: number
  createdAt: number
  updatedAt: number
}
