/**
 * 插件级 WebSocket 端点：`/api/plugins/ws/<pluginId>`。
 *
 * 由 `ws.ts` 统一分流进来（`upgrade` 事件只能挂一个监听器）。鉴权与其它 WS 同款走
 * `?token=`；连接建立后交给插件 `ctx.ws.handle(...)` 注册的处理器。desktop 经 IPC 桥、
 * web / mobile 经浏览器 WS 打到同一条路径，协议由插件自己解释。
 */
import type { Duplex } from 'node:stream'
import type { IncomingMessage } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import { PLUGIN_WS_PATH } from '@fizz/contracts/agent-api'
import { withPluginCallContext, type PluginWsConnection, type WorkspaceInfo } from '@fizz/plugin'
import { attachSocketHeartbeat, rejectSocket } from './lib/ws'
import { verifyWsToken } from './auth'
import { domain } from './state'
import { discoverServerPlugins } from './plugin-roots'
import { getPluginRuntime } from './plugin-runtime'

const wss = new WebSocketServer({ noServer: true })

/** 匹配 `/api/plugins/ws/<pluginId>`，返回解码后的 pluginId（不匹配返回 null） */
export function matchPluginWsPath(pathname: string): string | null {
  const prefix = `${PLUGIN_WS_PATH}/`
  if (!pathname.startsWith(prefix)) return null
  const rest = pathname.slice(prefix.length)
  if (!rest || rest.includes('/')) return null
  try {
    const id = decodeURIComponent(rest)
    return id || null
  } catch {
    return null
  }
}

function rejectUpgrade(socket: Duplex, status: string): void {
  rejectSocket(socket, `HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`)
}

export async function handlePluginWsUpgrade(
  req: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  url: URL,
  auth: boolean
): Promise<void> {
  const pluginId = matchPluginWsPath(url.pathname)
  if (!pluginId) {
    rejectUpgrade(socket, '404 Not Found')
    return
  }
  if (auth) {
    const error = await verifyWsToken(url, socket)
    if (error) {
      rejectUpgrade(socket, '401 Unauthorized')
      return
    }
  }
  if (socket.destroyed) return

  const workspaceId = url.searchParams.get('workspaceId')?.trim() || undefined
  const workspace = workspaceId ? domain.getWorkspace(workspaceId) : undefined
  const callContext = {
    language: domain.getLanguage() === 'en' ? ('en' as const) : ('zh' as const),
    ...(workspace
      ? { workspace: { path: workspace.path ?? '', ...(workspace.name ? { name: workspace.name } : {}), ...(workspace.remote ? { remote: true } : {}) } satisfies WorkspaceInfo }
      : {})
  }
  let runtime: Awaited<ReturnType<typeof getPluginRuntime>>
  try {
    const all = await discoverServerPlugins()
    const descriptor = all.find((item) => item.id === pluginId)
    if (!descriptor || !descriptor.enabled) {
      rejectUpgrade(socket, '404 Not Found')
      return
    }
    runtime = await getPluginRuntime(descriptor)
  } catch (err) {
    console.warn(`[plugin-ws] 插件「${pluginId}」挂载失败：`, err)
    rejectUpgrade(socket, '500 Internal Server Error')
    return
  }
  const handler = runtime.ws.getHandler()
  if (!handler) {
    rejectUpgrade(socket, '404 Not Found')
    return
  }
  const log = runtime.ctx.logger

  const query: Record<string, string> = {}
  url.searchParams.forEach((value, key) => {
    if (key !== 'token') query[key] = value
  })

  wss.handleUpgrade(req, socket, head, (ws: WebSocket) => {
    attachSocketHeartbeat(ws, 'plugin')
    const messageSubs = new Set<(data: string | Uint8Array) => void>()
    const closeSubs = new Set<(code?: number, reason?: string) => void>()
    const tracked = {
      close: () => {
        try {
          ws.close()
        } catch {
          // 已经关了
        }
      }
    }
    runtime.ws.trackConnection(tracked)
    let disposed = false

    const conn: PluginWsConnection = {
      query,
      send(data) {
        if (ws.readyState !== ws.OPEN) return
        try {
          ws.send(typeof data === 'string' ? data : Buffer.from(data))
        } catch {
          // 发送失败说明连接正在关，close 会清场
        }
      },
      onMessage(cb) {
        messageSubs.add(cb)
        return () => {
          messageSubs.delete(cb)
        }
      },
      onClose(cb) {
        closeSubs.add(cb)
        return () => {
          closeSubs.delete(cb)
        }
      },
      close(code = 1000, reason = '') {
        try {
          ws.close(code, reason)
        } catch {
          // 已经关了
        }
      }
    }

    ws.on('message', (raw: unknown, isBinary: boolean) => {
      const data: string | Uint8Array = isBinary
        ? Buffer.isBuffer(raw)
          ? new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength)
          : new Uint8Array(raw as ArrayBuffer)
        : String(raw)
      for (const cb of [...messageSubs]) {
        try {
          withPluginCallContext(callContext, () => cb(data))
        } catch (err) {
          log.warn(`[plugin-ws] ${pluginId} 消息处理器抛错：`, err)
        }
      }
    })
    ws.on('close', (code: number, reason: Buffer) => {
      runtime.ws.untrackConnection(tracked)
      const text = reason?.toString?.('utf8') ?? ''
      for (const cb of [...closeSubs]) {
        try {
          withPluginCallContext(callContext, () => cb(code, text))
        } catch {
          // 关闭回调抛错不影响清理
        }
      }
      messageSubs.clear()
      closeSubs.clear()
    })
    ws.on('error', () => undefined)

    void Promise.resolve()
      .then(() =>
        withPluginCallContext(callContext, () =>
          handler(conn, {
            path: url.pathname,
            query,
            ...(workspace?.path ? { workspacePath: workspace.path } : {})
          })
        )
      )
      .then((dispose) => {
        if (typeof dispose === 'function' && !disposed) {
          const run = (): void => {
            if (disposed) return
            disposed = true
            try {
              const result = dispose()
              if (result && typeof (result as Promise<void>).catch === 'function') {
                void (result as Promise<void>).catch(() => undefined)
              }
            } catch {
              // 清理失败不影响连接
            }
          }
          if (ws.readyState === ws.CLOSED || ws.readyState === ws.CLOSING) run()
          else ws.once('close', run)
        }
      })
      .catch((err: unknown) => {
        log.warn(`[plugin-ws] ${pluginId} 处理器失败：`, err)
        try {
          ws.close(1011, '插件 WS 处理器失败')
        } catch {
          // 已经关了
        }
      })
  })
}
