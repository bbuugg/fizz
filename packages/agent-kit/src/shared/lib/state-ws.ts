/**
 * 全局状态推送：整个应用只开一条连接。服务端重连时下发 init 全量快照，
 * 后续 snapshot / list-patch 更新内存基线，event 只转发给当前订阅者。
 */
import { useEffect, useState } from 'react'
import type { ServerEvent } from '@fizz/agent/event-types'
import { applyListPatch } from '@fizz/agent/list-patch'
import type { ConversationSummary } from '@fizz/workspace'
import { openStateSocket } from '@fizz/agent-client/web-host'
import { createManagedSocket } from '@fizz/agent-client/managed-socket'

const snapshots = new Map<string, unknown>()
const listeners = new Map<string, Set<() => void>>()
const eventListeners = new Set<(event: ServerEvent) => void>()
let client: ReturnType<typeof createManagedSocket> | undefined

function emit(key: string): void {
  listeners.get(key)?.forEach((cb) => cb())
}

/** 幂等：订阅者增多也不能绕过已有的退避定时器。 */
export function initStateClient(): void {
  client ??= createManagedSocket({
    open: openStateSocket,
    heartbeat: { timeoutMs: 30_000 },
    probeOnResume: true,
    staleMs: 15_000,
    onMessage(data, _binary, ready) {
      if (typeof data !== 'string') return
      let msg: {
        type?: string
        snapshots?: Record<string, unknown>
        key?: string
        data?: unknown
        event?: ServerEvent
        upsert?: ConversationSummary[]
        remove?: string[]
      }
      try {
        msg = JSON.parse(data)
      } catch {
        return
      }
      if (msg.type === 'init' && msg.snapshots) {
        ready()
        for (const [k, v] of Object.entries(msg.snapshots)) snapshots.set(k, v)
        for (const key of snapshots.keys()) emit(key)
      } else if (msg.type === 'snapshot' && typeof msg.key === 'string') {
        snapshots.set(msg.key, msg.data)
        emit(msg.key)
      } else if (msg.type === 'list-patch' && msg.key === 'conversations' &&
        Array.isArray(msg.upsert) && Array.isArray(msg.remove)) {
        const previous = snapshots.get(msg.key) as ConversationSummary[] | undefined
        if (!previous) return
        snapshots.set(msg.key, applyListPatch(previous, { upsert: msg.upsert, remove: msg.remove }))
        emit(msg.key)
      } else if (msg.type === 'event' && msg.event) {
        for (const cb of [...eventListeners]) {
          try {
            cb(msg.event)
          } catch (err) {
            console.error('[state-ws] 事件订阅者抛错：', err)
          }
        }
      }
    }
  })
}

/** 安卓 WebView 解冻时强制重建连接，重新接收 init。 */
export function reconnectStateSocket(): void {
  if (client) client.reconnect()
  else initStateClient()
}

/** 读某个 key 的当前快照（没有返回 undefined） */
export function getSnapshot<T>(key: string): T | undefined {
  return snapshots.get(key) as T | undefined
}

/** 订阅某个 key 的更新；返回退订函数 */
export function subscribe(key: string, cb: () => void): () => void {
  let set = listeners.get(key)
  if (!set) {
    set = new Set()
    listeners.set(key, set)
  }
  set.add(cb)
  return () => {
    set?.delete(cb)
  }
}

/** 瞬时事件只通知当前订阅者，不缓存、不重放。 */
export function subscribeServerEvent(cb: (event: ServerEvent) => void): () => void {
  eventListeners.add(cb)
  return () => {
    eventListeners.delete(cb)
  }
}

/** React 版的「取某域最新值」；没收到时回落到 fallback。 */
export function useStateValue<T>(key: string, fallback: T): T {
  const [value, setValue] = useState<T>(() => getSnapshot<T>(key) ?? fallback)
  useEffect(() => {
    initStateClient()
    setValue(getSnapshot<T>(key) ?? fallback)
    return subscribe(key, () => setValue(getSnapshot<T>(key) ?? fallback))
  }, [key])
  return value
}

/** 需要区分「还不知道」和「确实不可用」时，不提供会误导用户的默认值。 */
export function useStateSnapshot<T>(key: string): T | undefined {
  const [value, setValue] = useState<T | undefined>(() => getSnapshot<T>(key))
  useEffect(() => {
    initStateClient()
    setValue(getSnapshot<T>(key))
    return subscribe(key, () => setValue(getSnapshot<T>(key)))
  }, [key])
  return value
}
