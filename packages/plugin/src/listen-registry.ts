/**
 * 宿主侧「插件监听服务」注册表（底层真值聚合，不依赖插件主动配合）。
 *
 * 来源两路合并：
 * 1. **host 模式插件**（与宿主同进程）：`installHostListenObserver()` 钩住
 *    `net.Server.prototype.listen`，用插件 `apply` / RPC 执行期的 `AsyncLocalStorage` 归属
 *    判断 socket 属于哪个插件（不在插件上下文里的监听——例如宿主自己的 HTTP 端口——直接忽略），
 *    跟 `'listening'` / `'close'` 走，查询时再核对 `server.listening` 真值；
 * 2. **process 模式插件**（隔离子进程）：子进程 runner 内 `startChildListenReporter` 上报，
 *    宿主按子进程实例 `ownerToken` 分组记账，子进程 `stop()` / 退出时整体清理。
 */
import type { Server as NetServer } from 'node:net'
import type { PluginListeningServiceInfo } from '@fizz/contracts/agent-api'
import {
  currentPluginListenOrigin,
  observeTcpListen,
  readServerAddress,
  serverKindOf,
} from './listen-hook'

interface HostRecord {
  key: string
  pluginId: string
  pluginName: string
  server: NetServer
  kind: 'http' | 'tcp'
  host: string
  port: number
  startedAt: number
}

interface ChildRecord {
  id: string
  kind: 'http' | 'tcp'
  host: string
  port: number
  startedAt: number
}

interface ChildOwnerBucket {
  pluginId: string
  pluginName: string
  items: Map<string, ChildRecord>
}

const hostRecords = new Map<string, HostRecord>()
const childOwners = new Map<string, ChildOwnerBucket>()
let hostObserverOff: (() => void) | null = null
let seq = 0

/** 幂等安装宿主进程内 `listen` 观察器（多次调用 `createApp` 只装一次） */
export function installHostListenObserver(): void {
  if (hostObserverOff) return
  hostObserverOff = observeTcpListen((server, requested) => {
    const origin = currentPluginListenOrigin()
    if (!origin?.pluginId) return
    const key = `inproc-${++seq}`
    const kind = serverKindOf(server)
    const rec: HostRecord = {
      key,
      pluginId: origin.pluginId,
      pluginName: origin.pluginName || origin.pluginId,
      server,
      kind,
      host: requested.host ?? '',
      port: requested.port,
      startedAt: Date.now()
    }
    hostRecords.set(key, rec)
    const onListening = (): void => {
      const addr = readServerAddress(server)
      rec.host = addr.host || rec.host
      if (addr.port) rec.port = addr.port
    }
    const onClose = (): void => {
      hostRecords.delete(key)
      server.off('listening', onListening)
    }
    server.once('listening', onListening)
    server.once('close', onClose)
  })
}

export function handleChildListenEvent(
  ownerToken: string,
  pluginId: string,
  pluginName: string,
  event: unknown
): void {
  if (!event || typeof event !== 'object' || Array.isArray(event)) return
  const e = event as Record<string, unknown>
  if (typeof e.id !== 'string' || !e.id) return
  if (e.phase === 'close') {
    childOwners.get(ownerToken)?.items.delete(e.id)
    return
  }
  if (e.phase !== 'open') return
  const port = typeof e.port === 'number' ? e.port : NaN
  if (!Number.isInteger(port) || port <= 0 || port > 65535) return
  let bucket = childOwners.get(ownerToken)
  if (!bucket) {
    bucket = { pluginId, pluginName: pluginName || pluginId, items: new Map() }
    childOwners.set(ownerToken, bucket)
  }
  bucket.items.set(e.id, {
    id: e.id,
    kind: e.kind === 'http' ? 'http' : 'tcp',
    host: typeof e.host === 'string' && e.host ? e.host : '0.0.0.0',
    port,
    startedAt: typeof e.startedAt === 'number' ? e.startedAt : Date.now()
  })
}

export function clearChildListenOwner(ownerToken: string): void {
  childOwners.delete(ownerToken)
}

/** 当前所有真实仍在监听的插件服务（按插件与端口排序） */
export function listPluginListeningServices(): PluginListeningServiceInfo[] {
  const out: PluginListeningServiceInfo[] = []
  for (const rec of hostRecords.values()) {
    if (!rec.server.listening) continue
    out.push({
      key: rec.key,
      pluginId: rec.pluginId,
      pluginName: rec.pluginName,
      runtime: 'host',
      kind: rec.kind,
      host: rec.host || '0.0.0.0',
      port: rec.port,
      startedAt: rec.startedAt
    })
  }
  for (const [ownerToken, bucket] of childOwners.entries()) {
    for (const item of bucket.items.values()) {
      out.push({
        key: `child-${ownerToken}-${item.id}`,
        pluginId: bucket.pluginId,
        pluginName: bucket.pluginName,
        runtime: 'process',
        kind: item.kind,
        host: item.host,
        port: item.port,
        startedAt: item.startedAt
      })
    }
  }
  return out.sort((a, b) => a.pluginId.localeCompare(b.pluginId) || a.port - b.port)
}

/** 测试专用：清空登记表并卸掉 host 原型 hook */
export function resetPluginListenRegistryForTest(): void {
  hostRecords.clear()
  childOwners.clear()
  hostObserverOff?.()
  hostObserverOff = null
}
