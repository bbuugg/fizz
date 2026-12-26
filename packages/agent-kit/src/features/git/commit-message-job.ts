/**
 * Git 提交信息生成的**跨挂载状态机**。
 *
 * 生成跑在服务端后台任务里（`git-commit-message`），面板关掉 / 换仓库 / 切会话都可能把
 * GitPanel 卸载，但任务还在跑。状态如果只挂在组件 state 上，会出现两个老毛病：
 *
 * - 生成中关掉面板，任务成功了也没人接结果，重开是一片空白；
 * - 面板等的是那条长 HTTP 回应，回应慢 / 丢了，按钮就一直转圈停不下来。
 *
 * 所以任务 id、状态与结果按「工作区 + 会话 + 仓库」存在模块级（`jobs`），组件只管订阅：
 * - 开跑时**同时**听 POST 回应与后台任务详情轮询（服务端登记的状态才是权威），谁先到终态用谁；
 * - 取消只把本机状态立刻置为 `canceled`（按钮马上停），服务端取消请求在后台跑；
 * - 客户端另有兜底期限：服务端 60s 超时之外再宽限一段，到点仍无终态就判失败并请求取消，
 *   保证 loading 一定能收场。
 */
import type { AgentApi } from '@fizz/agent-client/api'

export type CommitMessageJobStatus = 'running' | 'done' | 'failed' | 'canceled'

export interface CommitMessageJob {
  taskId: string
  status: CommitMessageJobStatus
  message?: string
  error?: string
}

export interface StartCommitMessageJobInput {
  workspaceId: string
  conversationId?: string
  configId?: string
  modelId?: string
  acpAgentId?: string
  acpModelId?: string
  repo?: string
}

export interface CommitMessageJobOptions {
  pollMs?: number
  timeoutMs?: number
}

/** 轮询后台任务详情的间隔 */
export const COMMIT_MESSAGE_JOB_POLL_MS = 1000
/** 客户端兜底期限：服务端模型调用 60s 超时，这里多留一点余量 */
export const COMMIT_MESSAGE_JOB_TIMEOUT_MS = 75_000

const jobs = new Map<string, CommitMessageJob>()
const listeners = new Map<string, Set<() => void>>()

/** 同一个工作区 / 会话 / 仓库共用一个槽；不同仓库互不串台 */
export function commitMessageJobKey(
  workspaceId: string,
  conversationId: string | undefined,
  repoKey: string
): string {
  return `${workspaceId}\u0000${conversationId ?? ''}\u0000${repoKey}`
}

export function getCommitMessageJob(key: string): CommitMessageJob | undefined {
  return jobs.get(key)
}

export function subscribeCommitMessageJob(key: string, listener: () => void): () => void {
  let set = listeners.get(key)
  if (!set) {
    set = new Set()
    listeners.set(key, set)
  }
  set.add(listener)
  return () => {
    set.delete(listener)
    if (set.size === 0) listeners.delete(key)
  }
}

function setJob(key: string, next: CommitMessageJob | undefined): void {
  if (next) jobs.set(key, next)
  else jobs.delete(key)
  const set = listeners.get(key)
  if (!set) return
  for (const listener of [...set]) listener()
}

/** 任务结束且结果已被面板取走后清掉，避免下次重开又应用一遍旧结果 */
export function clearCommitMessageJob(key: string, taskId: string): void {
  if (jobs.get(key)?.taskId === taskId) setJob(key, undefined)
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

const TIMED_OUT = Symbol('timeout')

/** 单个请求本身也可能挂住：用竞速让轮询循环仍能走到兜底期限 */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  return new Promise((resolve) => {
    let done = false
    const timer = setTimeout(() => {
      if (done) return
      done = true
      resolve(TIMED_OUT)
    }, ms)
    promise.then(
      (value) => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(value)
      },
      () => {
        if (done) return
        done = true
        clearTimeout(timer)
        resolve(TIMED_OUT)
      }
    )
  })
}

/**
 * 启动一次生成。已有的运行中任务会被复用（连点两下不会起两个后台任务）。
 * 调用方不需要 await 它；状态变化经 `subscribeCommitMessageJob` 推给面板。
 */
export function startCommitMessageJob(
  key: string,
  api: AgentApi,
  input: StartCommitMessageJobInput,
  options: CommitMessageJobOptions = {}
): void {
  const existing = jobs.get(key)
  if (existing?.status === 'running') return

  const taskId = `git-message-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`}`
  const pollMs = options.pollMs ?? COMMIT_MESSAGE_JOB_POLL_MS
  const timeoutMs = options.timeoutMs ?? COMMIT_MESSAGE_JOB_TIMEOUT_MS
  const startedAt = Date.now()
  let settled = false

  setJob(key, { taskId, status: 'running' })

  const stillActive = (): boolean => {
    const current = jobs.get(key)
    return current?.taskId === taskId && current.status === 'running'
  }

  const settle = (patch: Pick<CommitMessageJob, 'status' | 'message' | 'error'>): void => {
    if (settled) return
    settled = true
    if (!stillActive()) return
    setJob(key, {
      taskId,
      status: patch.status,
      ...(patch.message !== undefined ? { message: patch.message } : {}),
      ...(patch.error !== undefined ? { error: patch.error } : {})
    })
  }

  // 第一条线：原始 POST 回应。正常会直接带回 message / canceled / detached。
  void api
    .generateGitCommitMessage(
      input.workspaceId,
      {
        taskId,
        ...(input.configId ? { configId: input.configId } : {}),
        ...(input.modelId ? { modelId: input.modelId } : {}),
        ...(input.acpAgentId ? { acpAgentId: input.acpAgentId } : {}),
        ...(input.acpModelId ? { acpModelId: input.acpModelId } : {}),
        conversationId: input.conversationId
      },
      input.repo
    )
    .then((result) => {
      if (settled || !stillActive()) return
      if ('message' in result) settle({ status: 'done', message: result.message })
      else if ('canceled' in result) settle({ status: 'canceled' })
      // detached：任务继续在服务端跑，交给下面的详情轮询
    })
    .catch((error: unknown) => {
      if (settled || !stillActive()) return
      settle({ status: 'failed', error: errorMessage(error) })
    })

  // 第二条线：轮询后台任务详情。面板关了也继续（模块级），成功结果从任务详情里拿。
  void (async () => {
    while (!settled && stillActive()) {
      if (Date.now() - startedAt >= timeoutMs) {
        void Promise.resolve(api.cancelBackgroundTask(taskId)).catch(() => undefined)
        settle({ status: 'failed', error: '生成提交信息超时' })
        return
      }
      await sleep(pollMs)
      if (settled || !stillActive()) return
      if (Date.now() - startedAt >= timeoutMs) continue
      const detail = await withTimeout(
        api.getBackgroundTask(taskId).catch(() => null),
        pollMs * 2
      )
      if (settled || !stillActive() || detail === TIMED_OUT || detail === null) continue
      if (detail.task.status === 'done') {
        if (detail.result !== undefined) settle({ status: 'done', message: detail.result })
        // 任务已完成但详情里还没带 result（协议异常）：继续等 POST 回应或兜底期限
      } else if (detail.task.status === 'failed') {
        settle({ status: 'failed', error: detail.task.error ?? '生成提交信息失败，请检查模型配置后重试' })
      } else if (detail.task.status === 'canceled') {
        settle({ status: 'canceled' })
      }
    }
  })()
}

/**
 * 取消：先立刻把本机状态置为 `canceled`（按钮不再转圈），再请服务端停任务。
 * 返回服务端取消请求的 promise；没有可取消的任务时返回 undefined。
 */
export function cancelCommitMessageJob(key: string, api: AgentApi): Promise<void> | undefined {
  const job = jobs.get(key)
  if (!job || job.status !== 'running') return undefined
  setJob(key, { taskId: job.taskId, status: 'canceled' })
  return Promise.resolve(api.cancelBackgroundTask(job.taskId)).then(() => undefined)
}
