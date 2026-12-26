/** 宿主登记的活动插件后台任务（只读视图；任务状态与检查点归插件自己的存储）。 */
export interface ActivePluginTask {
  id: string
  pluginId: string
  conversationId: string
  kind: string
  title: string
  startedAt: number
}

/** 宿主管理计量与生命周期；data 仅由注册该 kind 的插件解释。 */
export interface PluginTaskLimits {
  maxRounds: number
  maxDurationMs: number
  maxTokens: number
}

export interface PluginTaskState<Data = unknown> extends Omit<ActivePluginTask, 'startedAt'> {
  workspaceId?: string
  status: 'running' | 'paused' | 'waiting' | 'completed' | 'stopped' | 'failed'
  reason?: string
  limits: PluginTaskLimits
  rounds: number
  tokens: number
  elapsedMs: number
  createdAt: number
  updatedAt: number
  data: Data
}
