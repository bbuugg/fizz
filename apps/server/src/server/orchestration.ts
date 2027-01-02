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
import type { AgentConfirmInput } from '@fizz/agent/types'
import type { AiPermissionMode } from '@fizz/workspace/model-settings'
import type { AdoptWorkerInput, CreateOrchestrationRunInput, CreateOrchestrationTaskInput, DispatchWorkerInput, OrchestrationDispatch, OrchestrationMessage, OrchestrationMessageKind, OrchestrationRun, OrchestrationSnapshot, OrchestrationTask } from '@fizz/workspace/orchestration'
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
import { canDelegate, cliProfile, listCliAgents, resolveCliLaunch } from './terminal/agent-resolver'
import { hasCliAgentCompletionHook } from './terminal/agent-hooks'
import { sendAgentMessage, serializeAgentInput } from './terminal/agent-input'
import { refreshTaskDependencies } from './orchestration-state'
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
      const aAlive = a.processEndedAt === undefined && a.detachedAt === undefined ? 0 : 1
      const bAlive = b.processEndedAt === undefined && b.detachedAt === undefined ? 0 : 1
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
        .dispatches.filter((dispatch) => dispatch.status === 'running' && !dispatch.awaitingInstruction && dispatch.id !== notice.id)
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

function validateDependencies(ids: string[], tasks: OrchestrationTask[]): void {
  const known = new Set(tasks.map(t => t.id))
  for (const id of ids) if (!known.has(id)) throw new Error(`任务依赖不存在：${id}`)
}

function requireReady(task: OrchestrationTask, tasks: OrchestrationTask[]): void {
  validateDependencies(task.dependsOn, tasks)
  if (!task.dependsOn.every(id => tasks.find(t => t.id === id)?.status === 'completed')) {
    throw new Error('任务依赖尚未完成')
  }
}

export function createOrchestrationTask(input: CreateOrchestrationTaskInput): OrchestrationTask {
  return mutate((data) => {
    const run = data.orchestrationRuns!.find((r) => r.id === input.runId)
    if (!run) throw new Error('编排 Run 不存在')
    const deps = [...new Set(input.dependsOn)]
    validateDependencies(deps, data.orchestrationTasks!)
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
  reusable = true,
  inferred = false
): void {
  const notice = mutate((data): WorkerCompletionNotice | undefined => {
    const dispatch = data.orchestrationDispatches!.find((d) => d.id === dispatchId)
    if (!dispatch || dispatch.status !== 'running') return undefined
    dispatch.status = status
    delete dispatch.awaitingInstruction
    if (inferred) dispatch.inferredCompletion = true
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
      ...(status === 'completed' && reusable ? { reusable: true } : {}),
      ...(inferred ? { inferredCompletion: true } : {}),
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

const submitting = new Set<string>()

function createWorkerObserver(dispatch: Pick<OrchestrationDispatch, 'id' | 'terminalId' | 'agentId' | 'origin'>, instanceId?: string) {
  const { terminalId, agentId } = dispatch
  const adopted = dispatch.origin === 'adopted'
  let exiting = false
  // 手动启动的 CLI 可能退出到 shell，或在同一个 PTY 内被另一个实例替代。
  function stillAttached(): boolean {
    if (exiting) return false
    if (!adopted) return true
    const status = getTerminalAgentStatus(terminalId)
    if (status && status.active !== false && status.agentId === agentId && status.instanceId === instanceId) return true
    exiting = true
    finalizeRound(dispatch.id, 'failed', undefined, '接管的 CLI Agent 已退出或被替换', false)
    markProcessEnded(dispatch.id)
    return false
  }
  let outputTail = ''
  let attachment: Attachment | undefined
  /** 当前轮等待输入的空闲起点（新的一轮开始时要清零） */
  let waitingSince: number | null = null
  const profile = cliProfile(agentId)
  const mode = profile?.completionMode ?? 'auto'
  const hooked = hasCliAgentCompletionHook(profile?.preset ?? agentId)
  const grace = profile?.idleTimeoutMs ?? (hooked && mode === 'auto' ? 30_000 : 10_000)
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
      if (waitingSince !== null && cleanTerminalResultText(buf.toString('utf8'))) waitingSince = null
      // 保留原始字节，转义序列可能跨 chunk 被切开，等落定取结果时再整体剥离
      outputTail = (outputTail + buf.toString('utf8')).slice(-12000)
    },
    onExit: (code: number, killed?: boolean) => {
      exiting = true
      void (async () => {
        const current = readSnapshot().dispatches.find((d) => d.id === dispatch.id)
        if (!current || current.processEndedAt !== undefined || current.detachedAt !== undefined) return
        // 进程退出时如果还有一轮没落定，按退出码把这一轮收掉；已经 completed 的轮次
        // 结果保持不变，只补上「进程已结束」。
        if (current.status === 'running') {
          if (killed) {
            // 用户手动停止终端（关标签 / 点停止 / 删会话）：静默取消，不生成通知唤醒主 Agent
            finalizeRound(dispatch.id, 'cancelled', undefined, '终端被手动停止')
          } else if (current.awaitingInstruction) {
            finalizeRound(dispatch.id, 'failed', undefined, '指令提交前终端已退出', false)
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
  function attach(observer: Attachment): void {
    attachment = observer
    dispatchObservers.set(dispatch.id, observer)
    orchestrationWorkers.set(dispatch.id, {
      terminalId,
      // 观察者不是 owner，统一走 TerminalSessions 的直写 / 直停接口（用户在终端面板接管也能发消息）
      adopted,
      write: (text) => stillAttached() && terminalSessions.write(terminalId, text),
      kill: () => {
        if (!adopted) terminalSessions.kill(terminalId)
      },
      beginRound
    })
    const watcher = setInterval(() => {
      void (async () => {
        if (!stillAttached() || submitting.has(dispatch.id)) return
        const current = store.snapshot().orchestrationDispatches?.find(d => d.id === dispatch.id)
        // 只有「当前这一轮还在跑」时才判定轮次完成；completed 后 watcher 继续活着，等下一次
        // worker_send 把 status 拨回 running（进程退出的收尾由 peer.onExit 负责）。
        if (!current || current.awaitingInstruction || current.processEndedAt !== undefined || current.status !== 'running') return
        const status = getTerminalAgentStatus(terminalId)
        if (!status || status.active === false || status.initializing) return
        if (status.state !== 'error' && (mode === 'exit' ||
          ((mode === 'hook' || mode === 'osc') && status.signalSource !== mode))) return
        if (mode === 'idle' && status.state === 'done') return
        if (status.state === 'waiting' && !status.waitingForInput) {
          // 只允许无显式信号的输出空闲兜底；人工授权 / 提问无论等多久都不算完成。
          waitingSince ??= Date.now()
          if (Date.now() - waitingSince < grace) return
        } else {
          waitingSince = null
          if (status.state !== 'done' && status.state !== 'error') return
        }
        const round = current.roundMessageId
        const failed = status.state === 'error'
        const text = (!failed && status.message) || await readWorkerResultText(attachment, outputTail)
        const latest = getTerminalAgentStatus(terminalId)
        if (!dispatchObservers.has(dispatch.id) || !stillAttached() || submitting.has(dispatch.id) ||
          latest?.state !== status.state || latest.updatedAt !== status.updatedAt || latest.waitingForInput ||
          getOrchestrationDispatch(dispatch.id)?.roundMessageId !== round) return
        if (failed) finalizeRound(dispatch.id, 'failed', text, status.message ?? 'Worker error')
        else finalizeRound(dispatch.id, 'completed', text, undefined, true, status.state === 'waiting')
      })()
    }, 1000)
    watcher.unref?.()
    dispatchWatchers.set(dispatch.id, watcher)
  }
  return { peer, attach }
}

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
  requireReady(task, snapshot.tasks)
  const agentId = input.agentId ?? task.agentId ?? 'claude'
  const agent = cliProfile(agentId)
  if (!agent) throw new Error(`未知的 CLI agent：${agentId}`)
  const prompt = input.prompt ?? task.prompt
  if (!canDelegate(agentId)) throw new Error(`此 CLI 智能体不允许委派：${agentId}`)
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

  const { peer, attach } = createWorkerObserver(dispatch)
  try {
    const agentCommand = resolveCliLaunch(agentId, prompt, true)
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
    const attachment = terminalSessions.connect(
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
            agentCommand
          },
          sink
        ),
      peer,
      undefined,
      { observer: true }
    )
    attach(attachment)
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
    if (status.active === false || occupied.has(status.terminalId) || !canDelegate(status.agentId)) continue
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
    requireReady(targetTask, snapshot.tasks)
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
  if (!canDelegate(agentId)) throw new Error(`此 CLI 智能体不允许委派：${agentId}`)
  const agentName = status.agentName || cliProfile(agentId)?.name || agentId
  const dispatchId = `dispatch-${randomUUID()}`
  const prompt = input.prompt ?? status.prompt ?? status.message ?? `Attached terminal ${terminalId}`
  const title = input.title ?? targetTask?.title ?? `接管 ${agentName}`
  const { peer, attach } = createWorkerObserver({ id: dispatchId, terminalId, agentId, origin: 'adopted' }, status.instanceId)
  const attachment = terminalSessions.observe(terminalId, peer)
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
    origin: 'adopted',
    ...(targetTask || input.prompt || (status.state !== 'working' && !status.waitingForInput)
      ? { awaitingInstruction: true } : {})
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
  attach(attachment)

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

export async function sendWorkerMessage(dispatchId: string, message: string): Promise<OrchestrationMessage> {
  const current = getOrchestrationDispatch(dispatchId)
  if (!current) throw new Error('Dispatch 不存在')
  return serializeAgentInput(current.terminalId, () => submitWorkerMessage(dispatchId, message))
}

async function submitWorkerMessage(dispatchId: string, message: string): Promise<OrchestrationMessage> {
  const snapshot = readSnapshot()
  const dispatch = snapshot.dispatches.find((d) => d.id === dispatchId)
  if (!dispatch) throw new Error('Dispatch 不存在')
  if (dispatch.detachedAt !== undefined) throw new Error('Worker 已解除接管')
  if (dispatch.processEndedAt !== undefined) throw new Error('Worker 进程已结束')
  if (dispatch.status !== 'running' && dispatch.status !== 'completed') throw new Error('Worker 已结束')
  if (!canDelegate(dispatch.agentId)) throw new Error(`此 CLI 智能体不允许委派：${dispatch.agentId}`)
  const runtime = orchestrationWorkers.get(dispatchId)
  if (!runtime) throw new Error('Worker 终端不可写入（服务可能已重启）')
  const resuming = dispatch.status === 'completed' || dispatch.awaitingInstruction
  // 提交延迟长于通知调度延迟，不能等到回车之后再撤销旧通知。
  if (resuming) clearWorkerNotification(dispatchId)
  submitting.add(dispatchId)
  try {
    const sent = await sendAgentMessage(text => {
      if (orchestrationWorkers.get(dispatchId) !== runtime) return false
      const current = getOrchestrationDispatch(dispatchId)
      if (!current || current.status !== dispatch.status || current.roundMessageId !== dispatch.roundMessageId) return false
      return runtime.write(text)
    }, message)
    if (!sent) throw new Error('Worker 终端已关闭或状态已变化，无法提交消息')
  } finally {
    submitting.delete(dispatchId)
  }
  if (resuming) {
    runtime.beginRound?.(message)
  }
  return mutate((data) => {
    const entry = addMessageInternal(data, {
      runId: dispatch.runId,
      taskId: dispatch.taskId,
      dispatchId,
      from: 'coordinator',
      kind: 'note',
      content: message
    })
    if (resuming) {
      const target = data.orchestrationDispatches!.find((d) => d.id === dispatchId)
      if (target && (target.status === 'completed' || target.awaitingInstruction)) {
        // 从「一轮完成」重新进入运行态：清掉上一轮结果，等新一轮结束再写回；
        // 进程没有退出（processEndedAt 仍为空），所以允许反复追问。
        target.status = 'running'
        target.roundMessageId = entry.id
        delete target.awaitingInstruction
        delete target.inferredCompletion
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
    return entry
  })
}

export interface OrchestrationDispatchWaitResult {
  /** 本次触发返回的那个已完成目标（兼容旧字段）；超时无完成时为 null */
  dispatch: OrchestrationDispatch | null
  /** 当前已结束的目标（同一拍多个完成时一起带回） */
  settled: OrchestrationDispatch[]
  /** 仍在运行的 dispatch id（供下一次 worker_wait 继续等） */
  running: string[]
  awaitingInstruction?: string[]
  waitingForInput?: string[]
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
  timeoutMs = 120_000,
  signal?: AbortSignal
): Promise<OrchestrationDispatchWaitResult> {
  const ids = [...new Set(dispatchIds.filter(Boolean))]
  if (ids.length === 0) return { dispatch: null, settled: [], running: [], timedOut: false }
  const deadline = Date.now() + Math.max(0, timeoutMs)
  for (;;) {
    if (signal?.aborted) return { dispatch: null, settled: [], running: [], timedOut: false }
    const dispatches = store.snapshot().orchestrationDispatches
    const targets = ids.map(id => dispatches?.find(d => d.id === id))
    // 全部目标都不存在（错 id）：不白等整个超时
    if (targets.every((dispatch) => !dispatch)) {
      return { dispatch: null, settled: [], running: [], timedOut: false }
    }
    const settled = targets.filter(
      (dispatch): dispatch is OrchestrationDispatch =>
        !!dispatch && dispatch.status !== 'running'
    ).map(d => ({ ...d }))
    const running: string[] = []
    const awaitingInstruction: string[] = []
    const waitingForInput: string[] = []
    for (const d of targets) {
      if (d?.status !== 'running') continue
      if (d.awaitingInstruction) awaitingInstruction.push(d.id)
      else if (getTerminalAgentStatus(d.terminalId)?.waitingForInput) waitingForInput.push(d.id)
      else running.push(d.id)
    }
    if (settled.length || awaitingInstruction.length || waitingForInput.length) {
      for (const dispatch of settled) clearWorkerNotification(dispatch.id)
      return { dispatch: settled[0] ?? null, settled, running, awaitingInstruction, waitingForInput, timedOut: false }
    }
    if (Date.now() >= deadline) return { dispatch: null, settled: [], running, timedOut: true }
    await new Promise<void>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const finish = (): void => {
        if (timer) clearTimeout(timer)
        signal?.removeEventListener('abort', finish)
        resolve()
      }
      timer = setTimeout(finish, 250)
      signal?.addEventListener('abort', finish, { once: true })
    })
  }
}

export async function waitForOrchestrationDispatch(
  dispatchId: string,
  timeoutMs = 120_000,
  signal?: AbortSignal
): Promise<OrchestrationDispatch | undefined> {
  const result = await waitForOrchestrationDispatches([dispatchId], timeoutMs, signal)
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
  const d = store.snapshot().orchestrationDispatches?.find(item => item.id === dispatchId)
  return d && { ...d }
}

export function listOrchestrationMessages(dispatchId: string): OrchestrationMessage[] {
  return readSnapshot().messages.filter((m) => m.dispatchId === dispatchId)
}

/** 给内置 Agent 工具 / fizz-workers MCP 共用的会话级回调集合 */
export function createOrchestrationToolCallbacks(input: {
  conversationId: string
  workspaceId: string
  getPermissionMode?: () => AiPermissionMode
  requestConfirm?: (req: AgentConfirmInput) => Promise<boolean>
}): OrchestrationToolCallbacks {
  const { conversationId, workspaceId } = input
  const authorize = async (toolName: string, command: string): Promise<void> => {
    const mode = input.getPermissionMode?.() ?? 'full'
    if (mode === 'readonly') throw new Error(`当前是只读模式：已拒绝调用「${toolName}」。`)
    if (mode !== 'confirm') return
    if (!input.requestConfirm) throw new Error(`「${toolName}」需要用户确认，但当前没有可用的确认通道，已取消这次调用。`)
    if (!await input.requestConfirm({ toolCallId: randomUUID(), toolName, command })) {
      throw new Error(`用户拒绝了这次调用：未执行「${toolName}」。`)
    }
    // A user may downgrade permissions while the confirmation card is pending.
    if (input.getPermissionMode?.() === 'readonly') {
      throw new Error(`审批等待期间权限已切换为只读模式：已拒绝调用「${toolName}」。`)
    }
  }
  return {
    start: async (startInput) => {
      if (startInput.dependsOn?.length) validateDependencies(startInput.dependsOn, listConversationOrchestration(conversationId).tasks)
      const agentId = startInput.agentId ?? 'claude'
      await authorize('worker_start', `启动协作 Agent（${agentId}）：${startInput.title ?? startInput.prompt.slice(0, 60)}\n${startInput.prompt}`)
      if (!canDelegate(agentId)) throw new Error(`此 CLI 智能体不允许委派：${agentId}`)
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
    adopt: async (adoptInput) => {
      await authorize('worker_adopt', `接管终端 Agent：${adoptInput.terminalId ?? adoptInput.taskId ?? '当前工作区'}`)
      return adoptOrchestrationWorker(adoptInput, { conversationId, workspaceId })
    },
    dispatch: async (dispatchInput) => {
      await authorize('worker_dispatch', `派发协作任务：${dispatchInput.taskId}\n${dispatchInput.prompt ?? ''}`)
      return dispatchOrchestrationWorker({
        taskId: dispatchInput.taskId,
        ...(dispatchInput.agentId ? { agentId: dispatchInput.agentId } : {}),
        ...(dispatchInput.prompt ? { prompt: dispatchInput.prompt } : {})
      })
    },
    wait: async (waitInput, waitOptions) => {
      const snapshot = listConversationOrchestration(conversationId)
      const latestDispatchIn = (taskId: string) =>
        snapshot.dispatches
          .filter((dispatch) => dispatch.taskId === taskId)
          .sort((a, b) => b.startedAt - a.startedAt)[0]
      const targetIds: string[] = []
      const addTarget = (dispatchId: string | undefined): void => {
        if (dispatchId && !targetIds.includes(dispatchId)) targetIds.push(dispatchId)
      }
      for (const dispatchId of waitInput.dispatchIds ?? []) {
        if (snapshot.dispatches.some(d => d.id === dispatchId)) addTarget(dispatchId)
      }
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
        waitInput.timeoutMs ?? 120_000,
        waitOptions?.signal
      )
      const current = listConversationOrchestration(conversationId)
      const targets = new Set(targetIds)
      const starts = new Map(current.dispatches.filter(d => targets.has(d.id)).map(d => [d.id, d.roundMessageId]))
      const messages = current.messages.filter(m => {
        if (!m.dispatchId || !starts.has(m.dispatchId)) return false
        const first = starts.get(m.dispatchId)
        if (first && first !== m.id) return false
        starts.set(m.dispatchId, undefined)
        return m.kind !== 'worker_done'
      })
      return {
        dispatch: result.dispatch,
        // 首个完整结果已在 dispatch，其余结果在 settled 各保留一次。
        settled: result.settled.map(d => d.id === result.dispatch?.id ? { id: d.id, status: d.status } : d),
        running: result.running,
        awaitingInstruction: result.awaitingInstruction,
        waitingForInput: result.waitingForInput,
        messages: messages.slice(-WORKER_LIST_LIMITS.messages).map(summarizeOrchestrationMessage),
        omittedMessages: Math.max(0, messages.length - WORKER_LIST_LIMITS.messages),
        timedOut: result.timedOut
      }
    },
    send: async (sendInput) => {
      await authorize('worker_send', `向协作 Agent 发送指令：${sendInput.message}`)
      return sendWorkerMessage(sendInput.dispatchId, sendInput.message)
    },
    stop: async (stopInput) => {
      await authorize('worker_stop', `停止协作 Agent：${stopInput.dispatchId}`)
      return cancelOrchestrationDispatch(stopInput.dispatchId)
    },
    agents: async (agentInput = {}) => {
      const all = agentInput.all === true
      return (await listCliAgents())
        .filter(agent => all || (agent.installed && canDelegate(agent.id)))
        .map(agent => all
          ? {
              id: agent.id,
              name: agent.name,
              description: agent.description,
              preset: agent.preset,
              installed: agent.installed,
              enabled: agent.enabled,
              allowDelegation: agent.allowDelegation,
              delegatable: canDelegate(agent.id)
            }
          : {
              id: agent.id,
              name: agent.name,
              description: agent.description,
              preset: agent.preset,
              installed: agent.installed
            })
    }
  }
}
