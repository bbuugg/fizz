/**
 * 底层 TCP `net.Server.prototype.listen` 观测与插件来源 ALS（不依赖插件主动配合）。
 *
 * - 覆盖 `http.Server`（继承 `net.Server`）与 `ws` 的 WebSocketServer 底层 HTTP server；
 * - 只观测 TCP 端口监听，跳过 Unix domain socket / named pipe（路径参数或 `path` 选项）；
 * - `port: 0` 合法（系统随机分配），真实端口在 `'listening'` 后由 `server.address()` 给出；
 * - 只在宿主显式调用 `observeTcpListen` 后安装 hook，全部退订时恢复原方法。
 */
import { AsyncLocalStorage } from 'node:async_hooks'
import { Server as HttpServer } from 'node:http'
import { Server as NetServer } from 'node:net'

export interface PluginListenOrigin {
  pluginId: string
  pluginName: string
}

const originStorage = new AsyncLocalStorage<PluginListenOrigin>()

export function runWithPluginListenOrigin<T>(origin: PluginListenOrigin, fn: () => T): T {
  return originStorage.run(origin, fn)
}

export function currentPluginListenOrigin(): PluginListenOrigin | undefined {
  return originStorage.getStore()
}

export interface RequestedListenInfo {
  port: number
  host?: string
}

/** 解析 `server.listen(...)` 首参（兼容数字、数字字符串、`{ port, host }`；排除管道路径） */
export function parseListenArgs(args: readonly unknown[]): RequestedListenInfo | null {
  const first = args[0]
  let portRaw: unknown
  let hostRaw: unknown
  if (typeof first === 'number') {
    portRaw = first
    hostRaw = args[1]
  } else if (typeof first === 'string') {
    const trimmed = first.trim()
    if (!/^\d+$/.test(trimmed)) return null
    portRaw = Number(trimmed)
    hostRaw = args[1]
  } else if (first && typeof first === 'object' && !Array.isArray(first)) {
    const opts = first as Record<string, unknown>
    if (opts.path !== undefined && opts.path !== null && opts.path !== '') return null
    portRaw = opts.port
    hostRaw = opts.host
  } else {
    return null
  }
  const port = typeof portRaw === 'number' ? portRaw : typeof portRaw === 'string' && /^\d+$/.test(portRaw.trim()) ? Number(portRaw) : NaN
  if (!Number.isInteger(port) || port < 0 || port > 65535) return null
  const host =
    typeof hostRaw === 'string' && hostRaw.trim() && Number.isNaN(Number(hostRaw)) === true
      ? hostRaw.trim()
      : undefined
  return { port, ...(host ? { host } : {}) }
}

export function serverKindOf(server: NetServer): 'http' | 'tcp' {
  return server instanceof HttpServer ? 'http' : 'tcp'
}

export function readServerAddress(server: NetServer): { host: string; port: number } {
  try {
    const addr = server.address()
    if (addr && typeof addr === 'object') return { host: addr.address, port: addr.port }
  } catch {
    // server 尚未监听时 address() 抛 ERR_SERVER_NOT_RUNNING
  }
  return { host: '', port: 0 }
}

type ListenCallback = (server: NetServer, requested: RequestedListenInfo) => void

const callbacks = new Set<ListenCallback>()
let originalListen: typeof NetServer.prototype.listen | null = null

/** 订阅底层 listen 调用；返回退订函数（最后一个退订时恢复原生 `listen`） */
export function observeTcpListen(cb: ListenCallback): () => void {
  callbacks.add(cb)
  if (!originalListen) {
    originalListen = NetServer.prototype.listen
    const wrapped = function (this: NetServer, ...args: unknown[]): NetServer {
      const result = (originalListen as (...a: unknown[]) => NetServer).apply(this, args)
      const requested = parseListenArgs(args)
      if (requested) {
        for (const cbItem of [...callbacks]) {
          try {
            cbItem(this, requested)
          } catch {
            // 观察者异常绝不影响插件的 listen 调用
          }
        }
      }
      return result
    }
    NetServer.prototype.listen = wrapped as unknown as typeof NetServer.prototype.listen
  }
  return () => {
    callbacks.delete(cb)
    if (callbacks.size === 0 && originalListen) {
      NetServer.prototype.listen = originalListen
      originalListen = null
    }
  }
}

export type ChildListenEvent =
  | {
      phase: 'open'
      id: string
      kind: 'http' | 'tcp'
      host: string
      port: number
      startedAt: number
    }
  | { phase: 'close'; id: string }

/**
 * 子进程插件入口内安装：子进程里的所有 TCP listen 都属于该插件进程（无需再判归属），
 * 监听成功 / 关闭时通过回调上报纯 JSON 事件（由 runner 走 wire event 发回宿主）。
 */
export function startChildListenReporter(send: (event: ChildListenEvent) => void): () => void {
  const ids = new Map<NetServer, string>()
  let seq = 0
  const off = observeTcpListen((server) => {
    if (ids.has(server)) return
    const id = `s${++seq}`
    ids.set(server, id)
    const kind = serverKindOf(server)
    server.once('listening', () => {
      const addr = readServerAddress(server)
      send({
        phase: 'open',
        id,
        kind,
        host: addr.host || '0.0.0.0',
        port: addr.port,
        startedAt: Date.now()
      })
    })
    server.once('close', () => {
      ids.delete(server)
      send({ phase: 'close', id })
    })
  })
  return off
}
