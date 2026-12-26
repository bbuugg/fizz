/**
 * 多智能体编排层（Orca Orchestration 式最小模型）契约。
 *
 * Run 是一个命名空间（通常对应协调者会话）；Task 是带依赖的任务；Dispatch 是某任务在
 * 某个终端 CLI agent 上的一次执行尝试；Message 是 worker 与协调者之间的邮箱消息。
 */

export type OrchestrationTaskStatus =
  | 'pending'
  | 'ready'
  | 'dispatched'
  | 'completed'
  | 'failed'
  | 'blocked'
  | 'cancelled'

export type OrchestrationDispatchStatus = 'running' | 'completed' | 'failed' | 'cancelled'

export type OrchestrationMessageKind =
  | 'worker_done'
  | 'ask'
  | 'escalation'
  | 'question'
  | 'heartbeat'
  | 'note'

export interface OrchestrationRun {
  id: string
  conversationId: string
  workspaceId: string
  title: string
  createdAt: number
  updatedAt: number
}

export interface OrchestrationTask {
  id: string
  runId: string
  title: string
  prompt: string
  status: OrchestrationTaskStatus
  dependsOn: string[]
  agentId?: string
  result?: string
  error?: string
  createdAt: number
  updatedAt: number
}

export interface OrchestrationDispatch {
  id: string
  runId: string
  taskId: string
  terminalId: string
  agentId: string
  /** 当前 / 最近一轮的状态；`completed` 只代表这一轮结束，进程可能仍存活 */
  status: OrchestrationDispatchStatus
  /** 已绑定任务，尚未向接管的终端提交首条指令。 */
  awaitingInstruction?: boolean
  /** 本轮第一条消息，避免追问时回放之前的轮次。 */
  roundMessageId?: string
  /** 未收到显式完成事件，仅由持续输出空闲推断。 */
  inferredCompletion?: boolean
  startedAt: number
  /** 终端来源：managed = 编排层启动；adopted = worker_adopt 接管已有终端（缺省按 managed 处理） */
  origin?: 'managed' | 'adopted'
  /** 当前 / 最近一轮结束的时间（与进程是否退出无关） */
  endedAt?: number
  /** worker 终端进程真正退出的时间；缺省 = 进程仍存活，可继续 worker_send */
  processEndedAt?: number
  /** worker 终端进程退出码（异常退出 / 被停止时也有） */
  processExitCode?: number
  /** adopted worker 被解除接管（worker_stop）的时间；终端进程本身不会被杀 */
  detachedAt?: number
  result?: string
  error?: string
}

export interface OrchestrationMessage {
  id: string
  runId: string
  taskId?: string
  dispatchId?: string
  from: 'coordinator' | 'worker' | 'system'
  kind: OrchestrationMessageKind
  content: string
  createdAt: number
  readAt?: number
}

/** 全局编排快照（state-ws 的 `orchestration` 快照域 / GET /api/orchestration） */
export interface OrchestrationSnapshot {
  runs: OrchestrationRun[]
  tasks: OrchestrationTask[]
  dispatches: OrchestrationDispatch[]
  messages: OrchestrationMessage[]
}

export interface CreateOrchestrationRunInput {
  conversationId: string
  workspaceId: string
  title?: string
}

export interface CreateOrchestrationTaskInput {
  runId: string
  title: string
  prompt: string
  dependsOn?: string[]
  agentId?: string
}

export interface DispatchWorkerInput {
  taskId: string
  agentId?: string
  prompt?: string
  terminalId?: string
}

/** 接管一个已经在终端里运行（通常是用户手动启动）的 CLI agent */
export interface AdoptWorkerInput {
  terminalId?: string
  /** 复用已有待执行任务；不传则新建任务 */
  taskId?: string
  /** 复用已有 Run；不传则新建 Run（与 taskId 互斥语义：taskId 优先用其 run） */
  runId?: string
  title?: string
  prompt?: string
  agentId?: string
}
