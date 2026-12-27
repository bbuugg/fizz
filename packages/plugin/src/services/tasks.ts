import type { PluginTaskLimits, PluginTaskState } from '@fizz/contracts'
import type { PluginTurnInput } from './turns'

/** 一次性后台任务使用 start；需要检查点和多轮调度时使用 define。 */
export interface PluginTaskRuntime {
  readonly signal: AbortSignal
  log(message: string): void
}

export interface PluginTaskStart {
  /** 任务 id（由插件生成，同一时刻全局唯一） */
  id: string
  /** 缺省为全局任务（如设置页下载），不占用任何会话的任务槽位。 */
  conversationId?: string
  /** 后台任务种类（用于宿主后台任务面板展示） */
  kind: string
  title: string
  run(task: PluginTaskRuntime): Promise<void>
}

export interface PluginTaskPolicy<Data> {
  kind: string
  limits: PluginTaskLimits
  parse(value: unknown): Data
  prepare(task: PluginTaskState<Data>, checkpoint: (update: (current: Data) => Data) => Promise<void>, log: PluginTaskRuntime['log']): Pick<PluginTurnInput, 'text' | 'plugin'>
  decide(before: Data, current: PluginTaskState<Data>): {
    status: 'continue' | 'paused' | 'waiting' | 'completed'
    reason?: string
    data?: Data
  }
}

export interface ManagedPluginTasks<Data> {
  get(conversationId: string): Promise<PluginTaskState<Data> | null>
  start(input: { id: string; conversationId: string; workspaceId?: string; authorized: true; title: string; data: Data }): Promise<PluginTaskState<Data>>
  control(input: { id: string; conversationId: string; action: 'pause' | 'resume' | 'stop'; authorized?: boolean }): Promise<PluginTaskState<Data>>
}

export interface PluginTasksService {
  define<Data>(policy: PluginTaskPolicy<Data>): ManagedPluginTasks<Data>
  /** 登记并立刻开跑；立即返回，不等任务结束 */
  start(input: PluginTaskStart): Promise<void>
  /** 取消并等待任务收场；任务不存在 / 已结束直接返回 */
  cancel(id: string): Promise<void>
  isRunning(id: string): boolean
}
