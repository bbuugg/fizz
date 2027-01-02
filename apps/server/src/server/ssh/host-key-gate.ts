/**
 * SSH 主机密钥确认闸门：服务端发事件问用户、挂起等待、答复后解铃。
 *
 * 复用 `confirm-gate` 的模式（事件广播下去 + HTTP POST 答复上来），但**不挂 ChatRun**：
 * SSH 连接不属于任何一轮对话。待决状态全部在 `state.ts` 的 globalThis 注册表里，
 * 所以 tsx 侧注册（connect.ts）与 Turbopack 侧答复（Route Handler）看到同一份实例。
 *
 * 失败一律关闭：超时 / 没人答复（无前端）/ 取消 / 拒绝，全部返回 `approved: false`。
 */
import { randomBytes } from 'node:crypto'
import type { SshHostKeyCheckEvent, SshHostKeyCheckResolvedEvent } from '@fizz/agent/event-types'
import {
  emitServerEvent,
  pendingHostKeyChecks,
  inflightHostKeyChecks,
  rejectedHostKeys,
  sessionTrustedHostKeys,
  type HostKeyDecision
} from '../state'
import { hostIdentity } from './host-key'

/** 用户决策的权威截止时间：连接层的 readyTimeout 要比它宽一截（见 connect.ts） */
export const HOST_KEY_PROMPT_TIMEOUT_MS = 120_000

export interface HostKeyCheckRequest {
  host: string
  port: number
  fingerprint: string
  algorithm: string
  /** 跳板链里「第 N/M 跳：user@host」，单跳为空 */
  hopLabel?: string
  /** 覆盖超时（单测用），正常走 HOST_KEY_PROMPT_TIMEOUT_MS */
  timeoutMs?: number
  /** 显式用户操作（打开 SSH 终端）：忽略此前的拒绝记录，允许重新弹窗确认 */
  force?: boolean
  /** 取消信号（terminal kill）：只取消这条连接的等待，不影响同主机其它 waiter */
  signal?: AbortSignal
}

type PendingEntry = {
  /** 所有等待这次确认的连接（并发首连同一主机时复用一个对话框，故有多个 waiter） */
  waiters: Array<(decision: HostKeyDecision) => void>
  timer?: NodeJS.Timeout
  host: string
  port: number
  /** 原始确认事件：WS 重连 / 新端接入时按它补发 */
  event: SshHostKeyCheckEvent
}

/**
 * 挂一个 waiter，并把 signal 的 abort 只作用于这一个 waiter。
 *
 * 同一 host:port 的并发连接共用待决请求；单个连接被取消时只摘掉自己的 waiter，
 * 不能把整条确认（连同其它连接 / 监控）一起取消。所有 waiter 都取消后才收尾整个请求。
 */
function addWaiter(
  id: string,
  entry: PendingEntry,
  signal: AbortSignal | undefined,
  resolve: (decision: HostKeyDecision) => void
): void {
  let finished = false
  const finish = (decision: HostKeyDecision): void => {
    if (finished) return
    finished = true
    signal?.removeEventListener('abort', onAbort)
    resolve(decision)
  }
  const onAbort = (): void => {
    if (finished) return
    finished = true
    signal?.removeEventListener('abort', onAbort)
    const index = entry.waiters.indexOf(finish)
    if (index >= 0) entry.waiters.splice(index, 1)
    resolve({ approved: false, reason: 'cancelled' })
    if (entry.waiters.length === 0 && pendingHostKeyChecks.get(id) === entry) {
      settle(id, { approved: false, reason: 'cancelled' })
    }
  }
  entry.waiters.push(finish)
  signal?.addEventListener('abort', onAbort, { once: true })
}

/** 把一个待决请求收尾：清定时器、删注册表、广播 resolved、唤醒所有 waiter */
function settle(id: string, decision: HostKeyDecision): boolean {
  const entry = pendingHostKeyChecks.get(id)
  if (!entry) return false
  if (entry.timer) clearTimeout(entry.timer)
  pendingHostKeyChecks.delete(id)
  const identity = hostIdentity(entry.host, entry.port)
  if (inflightHostKeyChecks.get(identity) === id) inflightHostKeyChecks.delete(identity)
  const resolved: SshHostKeyCheckResolvedEvent = {
    type: 'ssh:host-key-check-resolved',
    id,
    approved: decision.approved,
    ...(decision.reason ? { reason: decision.reason } : {})
  }
  if (decision.approved) {
    rejectedHostKeys.delete(identity)
    // 永久信任（memory 缺省）落盘由连接层做；仅本次运行只在内存里记指纹
    sessionTrustedHostKeys.delete(identity)
    if (decision.remember === false) {
      sessionTrustedHostKeys.set(identity, {
        fingerprint: entry.event.fingerprint,
        algorithm: entry.event.algorithm
      })
    }
  } else {
    rejectedHostKeys.add(identity)
  }
  emitServerEvent(resolved)
  for (const waiter of entry.waiters) {
    try {
      waiter(decision)
    } catch {
      // 单个 waiter 出错不该影响其它等待同一答复的连接
    }
  }
  return true
}

/**
 * 请求用户确认一台未知主机密钥。
 *
 * 并发首连同一 host:port 且密钥完全一致时复用在途请求，避免弹窗堆叠。
 * 同地址出现不同指纹或算法必须失败关闭，绝不共享另一把密钥的批准。
 * 返回 Promise 在用户答复 / 超时 / 取消时 settle；任何失败路径都是 `approved: false`。
 */
export function requestHostKeyCheck(req: HostKeyCheckRequest): Promise<HostKeyDecision> {
  if (req.signal?.aborted) return Promise.resolve({ approved: false, reason: 'cancelled' })
  const identity = hostIdentity(req.host, req.port)
  const inflightId = inflightHostKeyChecks.get(identity)
  const inflight = inflightId ? pendingHostKeyChecks.get(inflightId) : undefined
  if (inflightId && inflight) {
    if (inflight.event.fingerprint !== req.fingerprint || inflight.event.algorithm !== req.algorithm) {
      return Promise.resolve({ approved: false, reason: 'mismatch' })
    }
    return new Promise<HostKeyDecision>((resolve) => {
      addWaiter(inflightId, inflight, req.signal, resolve)
    })
  }
  // 同一次运行内已经拒绝 / 取消 / 超时过：后台自动重试直接 fail closed，
  // 不再重新弹窗（否则监控每 2 秒、巡检每 30 秒都会把对话框重新顶出来）。
  if (!req.force && rejectedHostKeys.has(identity)) {
    return Promise.resolve({ approved: false, reason: 'rejected' })
  }

  const id = `hk-${randomBytes(12).toString('hex')}`
  const timeoutMs = req.timeoutMs ?? HOST_KEY_PROMPT_TIMEOUT_MS
  const event: SshHostKeyCheckEvent = {
    type: 'ssh:host-key-check',
    id,
    host: req.host,
    port: req.port,
    fingerprint: req.fingerprint,
    algorithm: req.algorithm,
    ...(req.hopLabel ? { hopLabel: req.hopLabel } : {}),
    expiresAt: Date.now() + timeoutMs
  }
  return new Promise<HostKeyDecision>((resolve) => {
    const entry: PendingEntry = {
      waiters: [],
      host: req.host,
      port: req.port,
      event
    }
    entry.timer = setTimeout(() => {
      settle(id, { approved: false, reason: 'timeout' })
    }, timeoutMs)
    pendingHostKeyChecks.set(id, entry)
    inflightHostKeyChecks.set(identity, id)
    addWaiter(id, entry, req.signal, resolve)
    emitServerEvent(event)
  })
}

/** 用户在对话框里答复了：由 POST /api/ssh/host-key-check 调用。返回是否命中待决请求。 */
export function resolveHostKeyCheck(
  id: string,
  reply: { approved: boolean; remember?: boolean }
): boolean {
  return settle(
    id,
    reply.approved === true
      ? { approved: true, ...(reply.remember === false ? { remember: false } : {}) }
      : { approved: false, reason: 'rejected' }
  )
}

/** 这台主机当前是否处于「已拒绝 / 取消 / 超时」的抑制状态（连接层用来省掉无谓握手） */
export function isHostKeyRejected(host: string, port?: number): boolean {
  return rejectedHostKeys.has(hostIdentity(host, port))
}

/** 查仅本次运行有效的主机信任（不落盘） */
export function findSessionTrustedHostKey(
  host: string,
  port?: number
): { fingerprint: string; algorithm: string } | undefined {
  return sessionTrustedHostKeys.get(hostIdentity(host, port))
}

/** 清掉某主机的会话信任（永久信任变更 / 撤销时调用） */
export function forgetSessionHostKey(host: string, port?: number): void {
  sessionTrustedHostKeys.delete(hostIdentity(host, port))
}

/**
 * 当前待决的主机密钥确认事件（供状态 WS 在 `init` 后补发给新连接 / 刷新后的页面）。
 * 返回副本数组，调用方不要改事件对象。
 */
export function listPendingHostKeyCheckEvents(): SshHostKeyCheckEvent[] {
  return [...pendingHostKeyChecks.values()].map((entry) => entry.event)
}
