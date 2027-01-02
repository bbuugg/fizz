/**
 * 统一任务桥接：把服务端的后台任务登记表（`apps/server/src/server/background-tasks.ts`）
 * 的能力暴露给 Agent 层（子智能体派活 + `task_*` 工具族）。
 *
 * 为什么放一个接口而不是让 `@fizz/agent` 直接依赖服务端：agent 包只负责编排，不持有
 * 任务表；单测 / 容器运行时没有任务登记表时可以不传（退回本地的子智能体任务表）。
 * 形状直接复用 contracts 的后台任务视图，服务端那边用 `startBackgroundTask` 一行适配。
 */
import type { BackgroundTaskDetail, BackgroundTaskLogLevel, BackgroundTaskView } from './api-types'

/** 子智能体任务体的收场结果（映射到后台任务的 done / failed / canceled） */
export interface SubagentTaskOutcome {
  /** 结论正文（`task_wait` / 详情面板读它） */
  result?: string
  /** 不传 = done；failed = 失败（带 error）；canceled = 已停止 */
  status?: 'done' | 'failed' | 'canceled'
  error?: string
}

export interface SubagentTaskStartInput {
  /** 任务 id；缺省由登记表生成（调用方需要与 toolCallId 对齐时显式传） */
  id?: string
  subagentId: string
  name: string
  /** 一句话说明（列表副标题 / title 的一部分） */
  summary: string
  /** 派活原文（详情里的副标题） */
  task: string
  startedAt: number
  /** 是否附着在当前轮次：父轮收尾会中止仍附着的任务（缺省 true） */
  attachedToTurn?: boolean
  run: (ctx: {
    signal: AbortSignal
    log: (text: string, level?: BackgroundTaskLogLevel) => void
  }) => Promise<SubagentTaskOutcome | void>
}

export interface SubagentTaskHandle {
  id: string
  /** 取消并等收场（走任务登记表，语义与后台任务取消一致） */
  cancel: () => Promise<BackgroundTaskView | null>
  /** 显式转到后台：脱离当前轮次，后续父轮收尾不再中止它 */
  detach: () => void
  /** 是否仍附着在当前轮次（显式转后台后为 false） */
  isAttachedToTurn: () => boolean
}

export interface AgentTaskBridge {
  /** 登记并启动一个子智能体任务 */
  startSubagentTask: (input: SubagentTaskStartInput) => SubagentTaskHandle
  /** 任务清单（命令任务 + 子智能体任务，统一口径） */
  listTasks: () => BackgroundTaskView[]
  /** 单条任务详情（含日志与结果正文） */
  getTaskDetail: (id: string) => BackgroundTaskDetail | null
  /** 取消任务（走登记表，abort 任务 signal；已结束 / 不存在是 no-op） */
  cancelTask: (id: string) => Promise<BackgroundTaskView | null>
  /** 等一批任务结束（any / all），最多等 timeoutMs；整轮中止时立刻收场 */
  waitTasks: (
    ids: string[],
    mode: 'any' | 'all',
    timeoutMs: number,
    signal?: AbortSignal
  ) => Promise<void>
  /**
   * 标记这些后台子智能体的结果已经被主智能体领取（取消对应的自动唤醒通知）。
   * 可选：没有自动唤醒能力的实现（容器 / 单测）可不提供。
   */
  acknowledgeTaskResult?: (ids: string[]) => void
}
