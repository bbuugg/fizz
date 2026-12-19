/**
 * 多智能体编排层：Run / Task / Dispatch / Message 持久化状态机 + 终端 CLI worker 启动。
 *
 * 设计目标（Orca Orchestration 的最小可用形态）：
 * - 协调者（内置对话 Agent）通过 `worker_*` 工具或 REST API 创建 Run/Task；
 * - worker 本质是「带 CLI agent 启动命令的会话终端」，走 terminalSessions 保活，
 *   因此用户可以在终端面板看到它、接管输入，hook / OSC 状态也能直接复用；
 * - 完成权威来自三处：hook/OSC 的 done 状态、终端退出事件、或显式 complete；
 * - **「一轮完成」与「进程结束」分开**：`dispatch.status = completed` 只代表这一轮结束，
 *   交互式 CLI 通常还停在输入提示符上（`processEndedAt` 为空）；此时仍可 `worker_send`
 *   把 dispatch 拨回 running 再跑一轮。只有进程真正退出（`processEndedAt` 写入）后，
 *   该 dispatch 才彻底不可写。
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { CoreData } from '@fizz/workspace'
import type {
  AdoptWorkerInput,
  CreateOrchestrationRunInput,
  CreateOrchestrationTaskInput,
  DispatchWorkerInput,
  OrchestrationDispatch,
  OrchestrationMessage,
  OrchestrationMessageKind,
  OrchestrationRun,
  OrchestrationSnapshot,
  OrchestrationTask
} from '@fizz/contracts'
import { domain, markDirty, orchestrationWorkers, store } from './state'
import {
  consumeConversationNotice,
  listPendingConversationNoticeIds,
  queueConversationNotice,
  type WorkerCompletionNotice
} from './conversation-notices'
import { terminalSessions, type Attachment } from './terminal/persistent'
import { openTerminalSession } from './terminal/pty'
import { cleanTerminalResultText } from './terminal/screen-text'
import { buildCliAgentArgv, getCliAgent, listCliAgents } from './terminal/agent-catalog'
import { hasCliAgentCompletionHook } from './terminal/agent-hooks'
import { sendAgentMessage } from './terminal/agent-input'
import type { OrchestrationToolCallbacks } from '@fizz/tools'
import {
  applyTerminalHookEvent,
  getTerminalAgentStatus,
  listTerminalAgentStatuses
} from './terminal/agent-status'

function mutate<T>(fn: (data: CoreData) => T): T {
  let result!: T
  store.mutate((data) => {
    data.orchestrationRuns ??= []
    data.orchestrationTasks ??= []
    data.orchestrationDispatches ??= []
    data.orchestrationMessages ??= []
    result = fn(data)
  })
  void store.flushCore().catch(() => undefined)
  markDirty(['orchestration', 'terminalSessions'])
  return result
}

function readSnapshot(): OrchestrationSnapshot {
  const data = store.snapshot()
  return {
    runs: (data.orchestrationRuns ?? []).map((r) => ({ ...r })),
    tasks: (data.orchestrationTasks ?? []).map((t) => ({ ...t, dependsOn: [...t.dependsOn] })),
    dispatches: (data.orchestrationDispatches ?? []).map((d) => ({ ...d })),
    messages: (data.orchestrationMessages ?? []).map((m) => ({ ...m }))
  }
}

export function listOrchestrationSnapshot(): OrchestrationSnapshot {
  return readSnapshot()
}

export function listConversationOrchestration(conversationId?: string): OrchestrationSnapshot {
  const all = readSnapshot()
  const runs = conversationId ? all.runs.filter((r) => r.conversationId === conversationId) : all.runs
  const runIds = new Set(runs.map((r) => r.id))
  return {
    runs,
    tasks: all.tasks.filter((t) => runIds.has(t.runId)),
    dispatches: all.dispatches.filter((d) => runIds.has(d.runId)),
    messages: all.messages.filter((m) => runIds.has(m.runId))
  }
}

/**
 * 给 `worker_list` 用的有界摘要。
 *
 * 编排历史会随轮次无限累积，而且同一份 worker 结果同时存在 task.result / dispatch.result /
 * worker_done 消息里；直接返回完整快照会让 `worker_list` 变成几十万字符的大 JSON，每次派活
 * 前现查都把它塞进模型上下文。这里按「活跃优先 + 最近」截取，文本字段只保留预览，并用
 * counts / omitted 说明总规模与省略数量。
 */
const WORKER_LIST_LIMITS = {
  runs: 10,
  tasks: 40,
  dispatches: 40,
  messages: 20,
  previewChars: 240
} as const

function clipWorkerListText(value: string | undefined): string | undefined {
  if (value === undefined) return undefined
  const text = value.trim()
  if (text.length <= WORKER_LIST_LIMITS.previewChars) return text
  return `${text.slice(0, WORKER_LIST_LIMITS.previewChars)}…`
}

function summarizeOrchestrationTask(task: OrchestrationTask): Record<string, unknown> {
  const { prompt, result, error, ...rest } = task
  return {
    ...rest,
    dependsOn: [...task.dependsOn],
    ...(prompt !== undefined ? { promptPreview: clipWorkerListText(prompt) } : {}),
    ...(result !== undefined ? { resultPreview: clipWorkerListText(result) } : {}),
    ...(error !== undefined ? { errorPreview: clipWorkerListText(error) } : {})
  }
}

function summarizeOrchestrationDispatch(dispatch: OrchestrationDispatch): Record<string, unknown> {
  const { result, error, ...rest } = dispatch
  return {
    ...rest,
    ...(result !== undefined ? { resultPreview: clipWorkerListText(result) } : {}),
    ...(error !== undefined ? { errorPreview: clipWorkerListText(error) } : {})
  }
}

function summarizeOrchestrationMessage(message: OrchestrationMessage): Record<string, unknown> {
  const { content, ...rest } = message
  return {
    ...rest,
    contentPreview: clipWorkerListText(content) ?? '',
    contentChars: content.length
  }
}

/** 生成 `worker_list` 的 runs/tasks/dispatches/messages 有界摘要（不含 terminalAgents） */
export function summarizeConversationOrchestrationForWorkerList(conversationId: string): Record<string, unknown> {
  const snapshot = listConversationOrchestration(conversationId)
  const dispatches = [...snapshot.dispatches]
    .sort((a, b) => {
      const aAlive = a.status === 'running' || a.processEndedAt === undefined ? 0 : 1
      const bAlive = b.status === 'running' || b.processEndedAt === undefined ? 0 : 1
      if (aAlive !== bAlive) return aAlive - bAlive
      return b.startedAt - a.startedAt
    })
    .slice(0, WORKER_LIST_LIMITS.dispatches)
  const dispatchTaskIds = new Set(dispatches.map((d) => d.taskId))
  const dispatchRunIds = new Set(dispatches.map((d) => d.runId))

  const tasksSorted = [...snapshot.tasks].sort((a, b) => {
    const aActive = a.status === 'pending' || a.status === 'ready' || a.status === 'dispatched' ? 0 : 1
    const bActive = b.status === 'pending' || b.status === 'ready' || b.status === 'dispatched' ? 0 : 1
    if (aActive !== bActive) return aActive - bActive
    return b.updatedAt - a.updatedAt
  })
  const tasks: OrchestrationTask[] = []
  for (const task of tasksSorted) {
    if (tasks.length >= WORKER_LIST_LIMITS.tasks) break
    if (dispatchTaskIds.has(task.id)) tasks.push(task)
  }
  const selectedTaskIds = new Set(tasks.map((t) => t.id))
  for (const task of tasksSorted) {
    if (tasks.length >= WORKER_LIST_LIMITS.tasks) break
    if (!selectedTaskIds.has(task.id)) tasks.push(task)
  }

  const runsSorted = [...snapshot.runs].sort((a, b) => b.updatedAt - a.updatedAt)
  const runs: OrchestrationRun[] = []
  for (const run of runsSorted) {
    if (dispatchRunIds.has(run.id)) runs.push(run)
  }
  const selectedRunIds = new Set(runs.map((r) => r.id))
  for (const run of runsSorted) {
    if (runs.length >= WORKER_LIST_LIMITS.runs) break
    if (!selectedRunIds.has(run.id)) {
      runs.push(run)
      selectedRunIds.add(run.id)
    }
  }

  const messages = [...snapshot.messages]
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, WORKER_LIST_LIMITS.messages)
    .reverse()

  return {
    runs: runs.map((run) => ({
      ...run,
      title: clipWorkerListText(run.title) ?? ''
    })),
    tasks: tasks.map(summarizeOrchestrationTask),
    dispatches: dispatches.map(summarizeOrchestrationDispatch),
    messages: messages.map(summarizeOrchestrationMessage),
    counts: {
      runs: snapshot.runs.length,
      tasks: snapshot.tasks.length,
      dispatches: snapshot.dispatches.length,
      messages: snapshot.messages.length
    },
    omitted: {
      runs: snapshot.runs.length - runs.length,
      tasks: snapshot.tasks.length - tasks.length,
      dispatches: snapshot.dispatches.length - dispatches.length,
      messages: snapshot.messages.length - messages.length
    }
  }
}

// ---------------------------------------------------------------------------
// worker 完成 → 通知主智能体（复用 conversation-notices 的统一队列）
// ---------------------------------------------------------------------------

function clearWorkerNotification(dispatchId: string): void {
  consumeConversationNotice('worker', dispatchId)
}

function listPendingWorkerNoticeIds(conversationId: string): string[] {
  return listPendingConversationNoticeIds(conversationId, 'worker')
}

function queueWorkerNotification(notice: WorkerCompletionNotice): void {
  queueConversationNotice({
    ...notice,
    extraLines: () => {
      const remaining = listConversationOrchestration(notice.conversationId)
        .dispatches.filter((dispatch) => dispatch.status === 'running' && dispatch.id !== notice.id)
        .map((dispatch) => dispatch.id)
      return remaining.length > 0
        ? [
            `仍在运行的 worker：${remaining.join(', ')}。处理完当前工作后，可调用 worker_wait（不传目标或传这些 dispatchId）等待下一个完成的 worker。`
          ]
        : []
    }
  })
}

export function createOrchestrationRun(input: CreateOrchestrationRunInput): OrchestrationRun {
  const now = Date.now()
  const run: OrchestrationRun = {
    id: `run-${randomUUID()}`,
    conversationId: input.conversationId,
    workspaceId: input.workspaceId,
    title: input.title?.trim() || 'Orchestration Run',
    createdAt: now,
    updatedAt: now
  }
  mutate((data) => {
    data.orchestrationRuns!.push(run)
  })
  return run
}

function ensureRun(input: { runId?: string; conversationId: string; workspaceId: string }): OrchestrationRun {
  if (input.runId) {
    const found = readSnapshot().runs.find((r) => r.id === input.runId)
    if (!found) throw new Error('编排 Run 不存在')
    return found
  }
  return createOrchestrationRun({ conversationId: input.conversationId, workspaceId: input.workspaceId })
}

function computeReady(task: OrchestrationTask, tasks: OrchestrationTask[]): OrchestrationTask['status'] {
  if (task.status !== 'pending' && task.status !== 'ready') return task.status
  const deps = task.dependsOn.map((id) => tasks.find((t) => t.id === id)).filter(Boolean) as OrchestrationTask[]
  if (deps.some((t) => t.status === 'failed' || t.status === 'cancelled')) return 'blocked'
  return deps.every((t) => t.status === 'completed') ? 'ready' : 'pending'
}

function refreshTaskDependencies(data: CoreData): void {
  const tasks = data.orchestrationTasks ?? []
  for (const task of tasks) {
    if (task.status === 'pending' || task.status === 'ready') {
      task.status = computeReady(task, tasks)
    }
  }
}

export function createOrchestrationTask(input: CreateOrchestrationTaskInput): OrchestrationTask {
  return mutate((data) => {
    const run = data.orchestrationRuns!.find((r) => r.id === input.runId)
    if (!run) throw new Error('编排 Run 不存在')
    const deps = (input.dependsOn ?? []).filter((id) => data.orchestrationTasks!.some((t) => t.id === id))
    const now = Date.now()
    const task: OrchestrationTask = {
      id: `task-${randomUUID()}`,
      runId: input.runId,
      title: input.title.trim() || input.prompt.slice(0, 60) || 'Task',
      prompt: input.prompt,
      status: 'pending',
      dependsOn: deps,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      createdAt: now,
      updatedAt: now
    }
    task.status = computeReady(task, data.orchestrationTasks!)
    data.orchestrationTasks!.push(task)
    run.updatedAt = now
    refreshTaskDependencies(data)
    return { ...task, dependsOn: [...task.dependsOn] }
  })
}

function addMessageInternal(
  data: CoreData,
  input: {
    runId: string
    taskId?: string
    dispatchId?: string
    from: OrchestrationMessage['from']
    kind: OrchestrationMessageKind
    content: string
  }
): OrchestrationMessage {
  const message: OrchestrationMessage = {
    id: `msg-${randomUUID()}`,
    runId: input.runId,
    ...(input.taskId ? { taskId: input.taskId } : {}),
    ...(input.dispatchId ? { dispatchId: input.dispatchId } : {}),
    from: input.from,
    kind: input.kind,
    content: input.content,
    createdAt: Date.now()
  }
  data.orchestrationMessages!.push(message)
  return message
}

export function addOrchestrationMessage(input: {
  runId: string
  taskId?: string
  dispatchId?: string
  from?: OrchestrationMessage['from']
  kind: OrchestrationMessageKind
  content: string
}): OrchestrationMessage {
  return mutate((data) => addMessageInternal(data, { ...input, from: input.from ?? 'system' }))
}

/** 一轮结果文本：优先取终端渲染后的屏幕，拿不到时退回清理过的原始输出 */
async function readWorkerResultText(
  attachment: Attachment | undefined,
  rawTail: string
): Promise<string | undefined> {
  let screen = ''
  if (attachment) {
    try {
      screen = await attachment.screenText()
    } catch {
      screen = ''
    }
  }
  const fromScreen = cleanTerminalResultText(screen.slice(-6000))
  if (fromScreen) return fromScreen
  const fromRaw = cleanTerminalResultText(rawTail)
  return fromRaw || undefined
}

/**
 * 结束当前一轮（completed / failed / cancelled）：写回本轮结果与任务状态。
 *
 * 与进程退出分开：这里**不清理** watcher / observer / runtime —— 交互式 CLI 干完一轮后
 * 进程还停在输入提示符上，之后仍可通过 `worker_send` 再开一轮。真正的进程收尾在
 * `markProcessEnded`，dispatch 上的 `processEndedAt` 才是「进程没了」的唯一判据。
 */
function finalizeRound(
  dispatchId: string,
  status: Exclude<OrchestrationDispatch['status'], 'running'>,
  result?: string,
  error?: string,
  reusable = true
): void {
  const notice = mutate((data): WorkerCompletionNotice | undefined => {
    const dispatch = data.orchestrationDispatches!.find((d) => d.id === dispatchId)
    if (!dispatch || dispatch.status !== 'running') return undefined
    dispatch.status = status
    dispatch.endedAt = Date.now()
    if (result !== undefined) dispatch.result = result
    if (error !== undefined) dispatch.error = error
    const task = data.orchestrationTasks!.find((t) => t.id === dispatch.taskId)
    if (task) {
      task.status = status === 'completed' ? 'completed' : status === 'cancelled' ? 'cancelled' : 'failed'
      if (result !== undefined) task.result = result
      if (error !== undefined) task.error = error
      task.updatedAt = Date.now()
    }
    addMessageInternal(data, {
      runId: dispatch.runId,
      taskId: dispatch.taskId,
      dispatchId: dispatch.id,
      from: 'worker',
      kind: status === 'completed' ? 'worker_done' : 'note',
      content: status === 'completed' ? result ?? 'Worker completed' : error ?? `Worker ${status}`
    })
    refreshTaskDependencies(data)
    // cancelled 是显式忽略（worker_stop / 删会话），不唤醒主智能体；completed / failed 待通知
    if (status !== 'completed' && status !== 'failed') return undefined
    const run = data.orchestrationRuns!.find((r) => r.id === dispatch.runId)
    const conversationId = run?.conversationId
    if (!conversationId) return undefined
    return {
      kind: 'worker',
      conversationId,
      id: dispatch.id,
      taskId: dispatch.taskId,
      ...(task?.title ? { title: task.title } : {}),
      status,
      ...(result !== undefined ? { result } : {}),
      ...(error !== undefined ? { error } : {}),
      ...(reusable ? { reusable: true } : {}),
      createdAt: Date.now()
    }
  })
  if (notice) queueWorkerNotification(notice)
  if (status === 'cancelled') clearWorkerNotification(dispatchId)
}

/** 清理 watcher / 只读观察者 / 运行态句柄（不改 dispatch 状态） */
function releaseWorkerRuntime(dispatchId: string): void {
  const watcher = dispatchWatchers.get(dispatchId)
  if (watcher) {
    clearInterval(watcher)
    dispatchWatchers.delete(dispatchId)
  }
  const observer = dispatchObservers.get(dispatchId)
  if (observer) {
    dispatchObservers.delete(dispatchId)
    try {
      observer.detach()
    } catch {
      // 终端可能已经结束并清理
    }
  }
  orchestrationWorkers.delete(dispatchId)
}

/** 进程真正退出（或终端已不可用）时清理运行时资源并记下退出信息；不改本轮结果 */
function markProcessEnded(dispatchId: string, exitCode?: number): void {
  releaseWorkerRuntime(dispatchId)
  mutate((data) => {
    const dispatch = data.orchestrationDispatches!.find((d) => d.id === dispatchId)
    if (!dispatch || dispatch.processEndedAt !== undefined) return
    dispatch.processEndedAt = Date.now()
    if (exitCode !== undefined) dispatch.processExitCode = exitCode
  })
}

const dispatchWatchers = new Map<string, ReturnType<typeof setInterval>>()
/** 编排层只读观察者的 detach 句柄（worker 结束后释放，不占着终端 owner） */
const dispatchObservers = new Map<string, { detach(): void }>()

export async function dispatchOrchestrationWorker(
  input: DispatchWorkerInput,
  context: { conversationId?: string; workspaceId?: string } = {}
): Promise<OrchestrationDispatch> {
  const snapshot = readSnapshot()
  const task = snapshot.tasks.find((t) => t.id === input.taskId)
  if (!task) throw new Error('任务不存在')
  const run = snapshot.runs.find((r) => r.id === task.runId)
  if (!run) throw new Error('编排 Run 不存在')
  if (task.status !== 'ready' && task.status !== 'pending') {
    throw new Error(`任务当前状态为 ${task.status}，不能派发`)
  }
  if (task.status === 'pending') {
    const deps = task.dependsOn.map((id) => snapshot.tasks.find((t) => t.id === id)).filter(Boolean) as OrchestrationTask[]
    if (!deps.every((t) => t.status === 'completed')) throw new Error('任务依赖尚未完成')
  }
  const agentId = input.agentId ?? task.agentId ?? 'claude'
  const agent = getCliAgent(agentId)
  if (!agent) throw new Error(`未知的 CLI agent：${agentId}`)
  const prompt = input.prompt ?? task.prompt
  const conversationId = run.conversationId || context.conversationId || ''
  const workspaceId = run.workspaceId || context.workspaceId || ''
  const workspace = workspaceId ? domain.getWorkspace(workspaceId) : undefined
  const cwd = workspace?.path ?? ''
  const terminalId = input.terminalId ?? `term-${randomBytes(16).toString('hex')}`
  const now = Date.now()
  const dispatch: OrchestrationDispatch = {
    id: `dispatch-${randomUUID()}`,
    runId: run.id,
    taskId: task.id,
    terminalId,
    agentId: agent.id,
    status: 'running',
    startedAt: now,
    origin: 'managed'
  }
  mutate((data) => {
    data.orchestrationDispatches!.push(dispatch)
    const target = data.orchestrationTasks!.find((t) => t.id === task.id)
    if (target) {
      target.status = 'dispatched'
      target.agentId = agent.id
      target.updatedAt = now
    }
    addMessageInternal(data, {
      runId: run.id,
      taskId: task.id,
      dispatchId: dispatch.id,
      from: 'coordinator',
      kind: 'note',
      content: `Dispatched to ${agent.name} (terminal ${terminalId})`
    })
  })

  let outputTail = ''
  let attachment: Attachment | undefined
  /** 当前轮等待输入的空闲起点（新的一轮开始时要清零） */
  let waitingSince: number | null = null
  const hooked = hasCliAgentCompletionHook(agent.id)
  const beginRound = (message?: string): void => {
    outputTail = ''
    waitingSince = null
    // 立即把终端状态拨回 working：否则 watcher 下一拍会看到上一轮残留的 done / waiting，
    // 把刚发出的一轮误判成已经结束。这是宿主自己拨的状态，不能标成显式通道，
    // 否则无 hook / OSC 的 agent 在 worker_send 第二轮会失去输出空闲兜底、永远收不了尾。
    applyTerminalHookEvent(
      terminalId,
      {
        event: 'working',
        ...(message ? { prompt: message } : {})
      },
      'hook',
      { explicit: false }
    )
  }
  const peer = {
    onData: (buf: Buffer) => {
      // 保留原始字节，转义序列可能跨 chunk 被切开，等落定取结果时再整体剥离
      outputTail = (outputTail + buf.toString('utf8')).slice(-12000)
    },
    onExit: (code: number, killed?: boolean) => {
      void (async () => {
        const current = readSnapshot().dispatches.find((d) => d.id === dispatch.id)
        if (!current || current.processEndedAt !== undefined) return
        // 进程退出时如果还有一轮没落定，按退出码把这一轮收掉；已经 completed 的轮次
        // 结果保持不变，只补上「进程已结束」。
        if (current.status === 'running') {
          if (killed) {
            // 用户手动停止终端（关标签 / 点停止 / 删会话）：静默取消，不生成通知唤醒主 Agent
            finalizeRound(dispatch.id, 'cancelled', undefined, '终端被手动停止')
          } else {
            const text = await readWorkerResultText(attachment, outputTail)
            // 取屏幕文本期间可能已被取消 / 结束，重新确认再落定
            const latest = readSnapshot().dispatches.find((d) => d.id === dispatch.id)
            if (latest && latest.status === 'running' && latest.processEndedAt === undefined) {
              // 进程已退出：这轮结果不可再复用该 worker
              if (code === 0) finalizeRound(dispatch.id, 'completed', text, undefined, false)
              else finalizeRound(dispatch.id, 'failed', text, `进程退出码 ${code}`, false)
            }
          }
        }
        markProcessEnded(dispatch.id, code)
      })()
    },
    onProgress: () => undefined,
    send: () => undefined
  }
  try {
    const params = new URLSearchParams({
      terminalId,
      workspaceId,
      cols: '120',
      rows: '30',
      cwd,
      agent: agent.id,
      prompt
    })
    if (conversationId) params.set('conversationId', conversationId)
    attachment = terminalSessions.connect(
      new URL(`http://localhost/api/terminal?${params.toString()}`),
      (sink) =>
        openTerminalSession(
          {
            cwd,
            cols: 120,
            rows: 30,
            terminalId,
            conversationId,
            workspaceId,
            agentId: agent.id,
            agentName: agent.name,
            prompt,
            launchedAgent: true,
            // CLI agent 当 PTY 主进程启动：退出即结束终端，不需要再套 shell / 退出标记
            agentCommand: buildCliAgentArgv(agent, prompt)
          },
          sink
        ),
      peer,
      undefined,
      { observer: true }
    )
    dispatchObservers.set(dispatch.id, attachment)
    orchestrationWorkers.set(dispatch.id, {
      terminalId,
      // 观察者不是 owner，统一走 TerminalSessions 的直写 / 直停接口（用户在终端面板接管也能发消息）
      write: (text) => terminalSessions.write(terminalId, text),
      kill: () => {
        terminalSessions.kill(terminalId)
      },
      beginRound
    })
    const watcher = setInterval(() => {
      void (async () => {
        const current = readSnapshot().dispatches.find((d) => d.id === dispatch.id)
        // 只有「当前这一轮还在跑」时才判定轮次完成；completed 后 watcher 继续活着，等下一次
        // worker_send 把 status 拨回 running（进程退出的收尾由 peer.onExit 负责）。
        if (!current || current.processEndedAt !== undefined || current.status !== 'running') return
        const status = getTerminalAgentStatus(terminalId)
        if (!status || status.active === false) return
        if (status.state === 'done') {
          finalizeRound(
            dispatch.id,
            'completed',
            status.message ?? (await readWorkerResultText(attachment, outputTail))
          )
        } else if (status.state === 'error') {
          const text = await readWorkerResultText(attachment, outputTail)
          finalizeRound(dispatch.id, 'failed', text, status.message ?? 'Worker error')
        } else if (status.state === 'waiting') {
          /**
           * 交互式 CLI 干完一轮后停在输入提示符上，进程不退出；没有 hook 的 agent 只能靠
           * 「输出安静后回到等待输入」兜底完成。有 hook 的给 30s 宽限：hook 还没上报或旧版
           * CLI 不认注入的 hook 时，也不至于让协调者永远等下去。
           */
          waitingSince ??= Date.now()
          const grace = hooked ? 30_000 : 0
          if (Date.now() - waitingSince >= grace) {
            finalizeRound(
              dispatch.id,
              'completed',
              status.message ?? (await readWorkerResultText(attachment, outputTail))
            )
          }
        } else {
          waitingSince = null
        }
      })()
    }, 1000)
    watcher.unref?.()
    dispatchWatchers.set(dispatch.id, watcher)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    finalizeRound(dispatch.id, 'failed', undefined, message, false)
    markProcessEnded(dispatch.id)
    throw error
  }
  return dispatch
}

export interface AdoptableTerminalAgent {
  terminalId: string
  agentId: string
  agentName: string
  state: string
  active: boolean
  conversationId?: string
  workspaceId?: string
  prompt?: string
  message?: string
}

/**
 * 当前会话 / 工作区里可被接管的终端 CLI agent：
 * 只看已被终端通道识别、进程仍活跃、且尚未被任何 dispatch 纳管的终端。
 */
export function listAdoptableTerminalAgents(
  conversationId: string,
  workspaceId: string
): AdoptableTerminalAgent[] {
  const occupied = new Set(
    readSnapshot()
      .dispatches.filter((d) => d.processEndedAt === undefined && d.detachedAt === undefined)
      .map((d) => d.terminalId)
  )
  const result: AdoptableTerminalAgent[] = []
  for (const status of listTerminalAgentStatuses()) {
    if (status.active === false || occupied.has(status.terminalId)) continue
    const info = terminalSessions.info(status.terminalId)
    if (!info) continue
    if (info.workspaceId !== workspaceId) continue
    if (info.conversationId && conversationId && info.conversationId !== conversationId) continue
    result.push({
      terminalId: status.terminalId,
      agentId: status.agentId,
      agentName: status.agentName,
      state: status.state,
      active: true,
      ...(status.conversationId ?? info.conversationId
        ? { conversationId: status.conversationId ?? info.conversationId }
        : {}),
      ...(status.workspaceId ?? info.workspaceId
        ? { workspaceId: status.workspaceId ?? info.workspaceId }
        : {}),
      ...(status.prompt ? { prompt: status.prompt } : {}),
      ...(status.message ? { message: status.message } : {})
    })
  }
  return result
}

/**
 * 把一个已经在终端里运行的 CLI agent（通常是用户手动敲命令启动的）接管的编排层：
 * 不重启终端、不注入 prompt，只挂只读观察者 + 写句柄，之后 worker_send / worker_wait /
 * worker_stop 与托管 worker 完全一致。
 */
export async function adoptOrchestrationWorker(
  input: AdoptWorkerInput,
  context: { conversationId?: string; workspaceId?: string } = {}
): Promise<OrchestrationDispatch> {
  const snapshot = readSnapshot()
  let targetTask: OrchestrationTask | undefined
  let targetRun: OrchestrationRun | undefined
  if (input.taskId) {
    targetTask = snapshot.tasks.find((t) => t.id === input.taskId)
    if (!targetTask) throw new Error('任务不存在')
    targetRun = snapshot.runs.find((r) => r.id === targetTask!.runId)
    if (!targetRun) throw new Error('编排 Run 不存在')
    if (targetTask.status !== 'ready' && targetTask.status !== 'pending') {
      throw new Error(`任务当前状态为 ${targetTask.status}，不能接管`)
    }
    if (targetTask.status === 'pending') {
      const deps = targetTask.dependsOn
        .map((id) => snapshot.tasks.find((t) => t.id === id))
        .filter(Boolean) as OrchestrationTask[]
      if (!deps.every((t) => t.status === 'completed')) throw new Error('任务依赖尚未完成')
    }
  } else if (input.runId) {
    targetRun = snapshot.runs.find((r) => r.id === input.runId)
    if (!targetRun) throw new Error('编排 Run 不存在')
  }
  const conversationId = targetRun?.conversationId || context.conversationId || ''
  const workspaceId = targetRun?.workspaceId || context.workspaceId || ''
  if (!workspaceId) throw new Error('缺少工作区上下文，无法接管终端')

  let terminalId = input.terminalId?.trim()
  if (!terminalId) {
    const candidates = listAdoptableTerminalAgents(conversationId, workspaceId).filter(
      (candidate) => !input.agentId || candidate.agentId === input.agentId
    )
    if (candidates.length === 0) throw new Error('当前会话没有可接管的终端 Agent')
    if (candidates.length > 1) {
      throw new Error(
        `有多个可接管的终端 Agent，请指定 terminalId：${candidates.map((c) => c.terminalId).join(', ')}`
      )
    }
    terminalId = candidates[0]!.terminalId
  }

  const info = terminalSessions.info(terminalId)
  if (!info) throw new Error('终端不存在或已关闭，无法接管')
  if (info.workspaceId !== workspaceId) throw new Error('终端不属于当前工作区')
  if (info.conversationId && conversationId && info.conversationId !== conversationId) {
    throw new Error('终端不属于当前会话')
  }
  const status = getTerminalAgentStatus(terminalId)
  if (!status || status.active === false) throw new Error('该终端当前没有正在运行的 CLI Agent')
  if (input.agentId && input.agentId !== status.agentId) {
    throw new Error(`终端里的 agent 是 ${status.agentId}，与指定的 ${input.agentId} 不一致`)
  }
  const duplicate = snapshot.dispatches.find(
    (d) => d.terminalId === terminalId && d.processEndedAt === undefined && d.detachedAt === undefined
  )
  if (duplicate) throw new Error(`该终端已被接管或派发（dispatch ${duplicate.id}）`)

  const agentId = status.agentId
  const agentName = status.agentName || getCliAgent(agentId)?.name || agentId
  const dispatchId = `dispatch-${randomUUID()}`
  const prompt = input.prompt ?? status.prompt ?? status.message ?? `Attached terminal ${terminalId}`
  const title = input.title ?? targetTask?.title ?? `接管 ${agentName}`

  let outputTail = ''
  let waitingSince: number | null = null
  let attachment: Attachment | undefined
  const beginRound = (message?: string): void => {
    outputTail = ''
    waitingSince = null
    applyTerminalHookEvent(
      terminalId,
      {
        event: 'working',
        ...(message ? { prompt: message } : {})
      },
      'hook',
      { explicit: false }
    )
  }
  const peer = {
    onData: (buf: Buffer) => {
      outputTail = (outputTail + buf.toString('utf8')).slice(-12000)
    },
    onExit: (code: number, killed?: boolean) => {
      void (async () => {
        const current = readSnapshot().dispatches.find((d) => d.id === dispatchId)
        if (!current || current.processEndedAt !== undefined || current.detachedAt !== undefined) return
        if (current.status === 'running') {
          if (killed) {
            // 用户手动停止终端：静默取消，不生成通知唤醒主 Agent
            finalizeRound(dispatchId, 'cancelled', undefined, '终端被手动停止')
          } else {
            const text = await readWorkerResultText(attachment, outputTail)
            const latest = readSnapshot().dispatches.find((d) => d.id === dispatchId)
            if (latest && latest.status === 'running' && latest.processEndedAt === undefined) {
              // 进程已退出：这轮结果不可再复用该 worker
              if (code === 0) finalizeRound(dispatchId, 'completed', text, undefined, false)
              else finalizeRound(dispatchId, 'failed', text, `进程退出码 ${code}`, false)
            }
          }
        }
        markProcessEnded(dispatchId, code)
      })()
    },
    onProgress: () => undefined,
    send: () => undefined
  }
  attachment = terminalSessions.observe(terminalId, peer) ?? undefined
  if (!attachment) throw new Error('终端不存在或已关闭，无法接管')

  const run =
    targetRun ??
    createOrchestrationRun({
      conversationId,
      workspaceId,
      ...(input.title ? { title: input.title } : {})
    })
  const task =
    targetTask ??
    createOrchestrationTask({
      runId: run.id,
      title,
      prompt,
      agentId
    })
  const now = Date.now()
  const dispatch: OrchestrationDispatch = {
    id: dispatchId,
    runId: run.id,
    taskId: task.id,
    terminalId,
    agentId,
    status: 'running',
    startedAt: now,
    origin: 'adopted'
  }
  mutate((data) => {
    data.orchestrationDispatches!.push(dispatch)
    const target = data.orchestrationTasks!.find((t) => t.id === task.id)
    if (target) {
      target.status = 'dispatched'
      target.agentId = agentId
      if (input.prompt) target.prompt = input.prompt
      target.updatedAt = now
    }
    addMessageInternal(data, {
      runId: run.id,
      taskId: task.id,
      dispatchId,
      from: 'coordinator',
      kind: 'note',
      content: `Adopted terminal agent ${agentName} (terminal ${terminalId})`
    })
  })
  dispatchObservers.set(dispatch.id, attachment)
  orchestrationWorkers.set(dispatch.id, {
    terminalId,
    adopted: true,
    write: (text) => terminalSessions.write(terminalId, text),
    kill: () => undefined,
    beginRound
  })

  const hooked = hasCliAgentCompletionHook(agentId)
  const watcher = setInterval(() => {
    void (async () => {
      const current = readSnapshot().dispatches.find((d) => d.id === dispatch.id)
      if (
        !current ||
        current.processEndedAt !== undefined ||
        current.detachedAt !== undefined ||
        current.status !== 'running'
      ) {
        return
      }
      const currentStatus = getTerminalAgentStatus(terminalId)
      if (!currentStatus || currentStatus.active === false) return
      if (currentStatus.state === 'done') {
        finalizeRound(
          dispatch.id,
          'completed',
          currentStatus.message ?? (await readWorkerResultText(attachment, outputTail))
        )
      } else if (currentStatus.state === 'error') {
        const text = await readWorkerResultText(attachment, outputTail)
        finalizeRound(dispatch.id, 'failed', text, currentStatus.message ?? 'Worker error')
      } else if (currentStatus.state === 'waiting') {
        waitingSince ??= Date.now()
        const grace = hooked ? 30_000 : 0
        if (Date.now() - waitingSince >= grace) {
          finalizeRound(
            dispatch.id,
            'completed',
            currentStatus.message ?? (await readWorkerResultText(attachment, outputTail))
          )
        }
      } else {
        waitingSince = null
      }
    })()
  }, 1000)
  watcher.unref?.()
  dispatchWatchers.set(dispatch.id, watcher)

  // 接管时若 agent 当前没在干活（空闲 / 已完成），直接把这次「接管」记成一轮完成，
  // 不触发自动唤醒；之后协调者 worker_send 会把它重新拨回 running 开新一轮。
  if (status.state !== 'working') {
    const failed = status.state === 'error'
    const result =
      status.message ??
      status.prompt ??
      (await readWorkerResultText(attachment, outputTail)) ??
      (failed ? undefined : '已接管（当前空闲）')
    mutate((data) => {
      const target = data.orchestrationDispatches!.find((d) => d.id === dispatch.id)
      if (!target || target.status !== 'running') return
      target.status = failed ? 'failed' : 'completed'
      target.endedAt = Date.now()
      if (failed) {
        if (result !== undefined) target.error = result
        else target.error = 'Worker error'
      } else if (result !== undefined) {
        target.result = result
      }
      const targetTask = data.orchestrationTasks!.find((t) => t.id === target.taskId)
      if (targetTask) {
        targetTask.status = failed ? 'failed' : 'completed'
        if (failed) {
          if (result !== undefined) targetTask.error = result
        } else if (result !== undefined) {
          targetTask.result = result
        }
        targetTask.updatedAt = Date.now()
      }
      refreshTaskDependencies(data)
    })
  }

  return readSnapshot().dispatches.find((d) => d.id === dispatch.id) ?? dispatch
}

export function cancelOrchestrationDispatch(dispatchId: string): OrchestrationDispatch | undefined {
  const dispatch = readSnapshot().dispatches.find((d) => d.id === dispatchId)
  if (!dispatch) return undefined
  if (dispatch.processEndedAt !== undefined || dispatch.detachedAt !== undefined) return dispatch
  const runtime = orchestrationWorkers.get(dispatchId)
  // 正在跑的一轮先标 cancelled，再杀进程（onExit 会看到 cancelled 只补 processEndedAt）；
  // 已完成但进程还停在提示符上的 worker 只结束进程，保留 completed 结果。
  if (dispatch.status === 'running') {
    finalizeRound(dispatchId, 'cancelled', undefined, '用户取消')
  }
  if (dispatch.origin === 'adopted') {
    // 接管来的终端属于用户：解除观察即可，不杀终端进程
    releaseWorkerRuntime(dispatchId)
    mutate((data) => {
      const target = data.orchestrationDispatches!.find((d) => d.id === dispatchId)
      if (target && target.detachedAt === undefined) target.detachedAt = Date.now()
    })
  } else {
    if (runtime) runtime.kill()
    if (readSnapshot().dispatches.find((d) => d.id === dispatchId)?.processEndedAt === undefined) {
      markProcessEnded(dispatchId)
    }
  }
  clearWorkerNotification(dispatchId)
  return readSnapshot().dispatches.find((d) => d.id === dispatchId)
}

export function completeOrchestrationDispatch(
  dispatchId: string,
  result: string
): OrchestrationDispatch | undefined {
  finalizeRound(dispatchId, 'completed', result)
  return readSnapshot().dispatches.find((d) => d.id === dispatchId)
}

export function sendWorkerMessage(dispatchId: string, message: string): OrchestrationMessage {
  const snapshot = readSnapshot()
  const dispatch = snapshot.dispatches.find((d) => d.id === dispatchId)
  if (!dispatch) throw new Error('Dispatch 不存在')
  if (dispatch.detachedAt !== undefined) throw new Error('Worker 已解除接管')
  if (dispatch.processEndedAt !== undefined) throw new Error('Worker 进程已结束')
  if (dispatch.status !== 'running' && dispatch.status !== 'completed') throw new Error('Worker 已结束')
  const runtime = orchestrationWorkers.get(dispatchId)
  if (!runtime) throw new Error('Worker 终端不可写入（服务可能已重启）')
  const resuming = dispatch.status === 'completed'
  if (!sendAgentMessage(runtime.write, message)) {
    throw new Error('Worker 终端已关闭，无法写入')
  }
  if (resuming) {
    // 主动给已完成 worker 开新一轮：上一轮尚未投递的完成通知作废，等新一轮结束再通知
    clearWorkerNotification(dispatchId)
    runtime.beginRound?.(message)
  }
  return mutate((data) => {
    if (resuming) {
      const target = data.orchestrationDispatches!.find((d) => d.id === dispatchId)
      if (target && target.status === 'completed') {
        // 从「一轮完成」重新进入运行态：清掉上一轮结果，等新一轮结束再写回；
        // 进程没有退出（processEndedAt 仍为空），所以允许反复追问。
        target.status = 'running'
        delete target.endedAt
        delete target.result
        delete target.error
        const task = data.orchestrationTasks!.find((t) => t.id === target.taskId)
        if (task) {
          task.status = 'dispatched'
          delete task.result
          delete task.error
          task.updatedAt = Date.now()
        }
        // 依赖本任务的 pending / ready 任务跟着退回等待（已经 dispatched / completed 的不动）。
        refreshTaskDependencies(data)
      }
    }
    return addMessageInternal(data, {
      runId: dispatch.runId,
      taskId: dispatch.taskId,
      dispatchId,
      from: 'coordinator',
      kind: 'note',
      content: message
    })
  })
}

export interface OrchestrationDispatchWaitResult {
  /** 本次触发返回的那个已完成目标（兼容旧字段）；超时无完成时为 null */
  dispatch: OrchestrationDispatch | null
  /** 当前已结束的目标（同一拍多个完成时一起带回） */
  settled: OrchestrationDispatch[]
  /** 仍在运行的 dispatch id（供下一次 worker_wait 继续等） */
  running: string[]
  timedOut: boolean
}

/**
 * 等一组 dispatch 中**任意一个**结束当前这一轮（completed / failed / cancelled）就返回。
 *
 * 返回时把 settled 的待投递通知消费掉：主智能体既然在 wait 里拿到结果了，就不该在
 * 本轮结束后再被自动唤醒一次。
 */
export async function waitForOrchestrationDispatches(
  dispatchIds: readonly string[],
  timeoutMs = 120_000
): Promise<OrchestrationDispatchWaitResult> {
  const ids = [...new Set(dispatchIds.filter(Boolean))]
  if (ids.length === 0) return { dispatch: null, settled: [], running: [], timedOut: false }
  const deadline = Date.now() + Math.max(0, timeoutMs)
  for (;;) {
    const snapshot = readSnapshot()
    const targets = ids.map((id) => snapshot.dispatches.find((d) => d.id === id))
    // 全部目标都不存在（错 id）：不白等整个超时
    if (targets.every((dispatch) => !dispatch)) {
      return { dispatch: null, settled: [], running: [], timedOut: false }
    }
    const settled = targets.filter(
      (dispatch): dispatch is OrchestrationDispatch =>
        !!dispatch && dispatch.status !== 'running'
    )
    const running = targets
      .filter((dispatch): dispatch is OrchestrationDispatch => !!dispatch && dispatch.status === 'running')
      .map((dispatch) => dispatch.id)
    if (settled.length > 0) {
      for (const dispatch of settled) clearWorkerNotification(dispatch.id)
      return { dispatch: settled[0] ?? null, settled, running, timedOut: false }
    }
    if (Date.now() >= deadline) return { dispatch: null, settled: [], running, timedOut: true }
    await new Promise((resolve) => setTimeout(resolve, 250))
  }
}

export async function waitForOrchestrationDispatch(
  dispatchId: string,
  timeoutMs = 120_000
): Promise<OrchestrationDispatch | undefined> {
  const result = await waitForOrchestrationDispatches([dispatchId], timeoutMs)
  if (result.dispatch) return result.dispatch
  return readSnapshot().dispatches.find((d) => d.id === dispatchId)
}

export function ensureOrchestrationRun(input: {
  runId?: string
  conversationId: string
  workspaceId: string
}): OrchestrationRun {
  return ensureRun(input)
}

export function getOrchestrationTask(taskId: string): OrchestrationTask | undefined {
  return readSnapshot().tasks.find((t) => t.id === taskId)
}

export function getOrchestrationDispatch(dispatchId: string): OrchestrationDispatch | undefined {
  return readSnapshot().dispatches.find((d) => d.id === dispatchId)
}

export function listOrchestrationMessages(dispatchId: string): OrchestrationMessage[] {
  return readSnapshot().messages.filter((m) => m.dispatchId === dispatchId)
}

/** 给内置 Agent 工具 / fizz-workers MCP 共用的会话级回调集合 */
export function createOrchestrationToolCallbacks(input: {
  conversationId: string
  workspaceId: string
}): OrchestrationToolCallbacks {
  const { conversationId, workspaceId } = input
  return {
    start: async (startInput) => {
      const run = startInput.runId
        ? ensureOrchestrationRun({
            runId: startInput.runId,
            conversationId,
            workspaceId
          })
        : createOrchestrationRun({
            conversationId,
            workspaceId,
            ...(startInput.title ? { title: startInput.title } : {})
          })
      const task = createOrchestrationTask({
        runId: run.id,
        title: startInput.title ?? startInput.prompt.slice(0, 60),
        prompt: startInput.prompt,
        ...(startInput.agentId ? { agentId: startInput.agentId } : {}),
        ...(startInput.dependsOn?.length ? { dependsOn: startInput.dependsOn } : {})
      })
      if (task.status !== 'ready') return { runId: run.id, task, dispatch: null }
      const dispatch = await dispatchOrchestrationWorker({
        taskId: task.id,
        ...(startInput.agentId ? { agentId: startInput.agentId } : {}),
        ...(startInput.prompt ? { prompt: startInput.prompt } : {})
      })
      return { runId: run.id, task, dispatch }
    },
    list: async () => ({
      // terminalAgents 放最前：它是本工具最需要「现查现用」的实时字段
      terminalAgents: listAdoptableTerminalAgents(conversationId, workspaceId),
      // 历史编排数据只返回有界摘要，避免大结果 / 全部历史消息把 worker_list 撑爆
      ...summarizeConversationOrchestrationForWorkerList(conversationId)
    }),
    adopt: async (adoptInput) =>
      adoptOrchestrationWorker(adoptInput, { conversationId, workspaceId }),
    dispatch: async (dispatchInput) =>
      dispatchOrchestrationWorker({
        taskId: dispatchInput.taskId,
        ...(dispatchInput.agentId ? { agentId: dispatchInput.agentId } : {}),
        ...(dispatchInput.prompt ? { prompt: dispatchInput.prompt } : {})
      }),
    wait: async (waitInput) => {
      const snapshot = listConversationOrchestration(conversationId)
      const latestDispatchIn = (taskId: string) =>
        snapshot.dispatches
          .filter((dispatch) => dispatch.taskId === taskId)
          .sort((a, b) => b.startedAt - a.startedAt)[0]
      const targetIds: string[] = []
      const addTarget = (dispatchId: string | undefined): void => {
        if (dispatchId && !targetIds.includes(dispatchId)) targetIds.push(dispatchId)
      }
      for (const dispatchId of waitInput.dispatchIds ?? []) addTarget(dispatchId)
      for (const taskId of waitInput.taskIds ?? []) addTarget(latestDispatchIn(taskId)?.id)

      const hasExplicitTarget =
        (waitInput.dispatchIds?.length ?? 0) > 0 ||
        (waitInput.taskIds?.length ?? 0) > 0
      if (!hasExplicitTarget) {
        // 不传目标：等当前会话任意一个仍在跑的 worker，或尚未被消费的完成通知
        for (const dispatch of snapshot.dispatches) {
          if (dispatch.status === 'running') addTarget(dispatch.id)
        }
        for (const dispatchId of listPendingWorkerNoticeIds(conversationId)) addTarget(dispatchId)
      }

      if (targetIds.length === 0) {
        return {
          dispatch: null,
          settled: [],
          running: [],
          messages: [],
          timedOut: false
        }
      }
      const result = await waitForOrchestrationDispatches(
        targetIds,
        waitInput.timeoutMs ?? 120_000
      )
      return {
        dispatch: result.dispatch,
        settled: result.settled,
        running: result.running,
        messages: targetIds.flatMap((dispatchId) => listOrchestrationMessages(dispatchId)),
        timedOut: result.timedOut
      }
    },
    send: async (sendInput) => sendWorkerMessage(sendInput.dispatchId, sendInput.message),
    stop: async (stopInput) => cancelOrchestrationDispatch(stopInput.dispatchId),
    agents: async () => listCliAgents()
  }
}
