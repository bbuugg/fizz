/**
 * 插件级 WebSocket 端点：`ctx.ws.handle(handler)`。
 *
 * 宿主在 `/api/plugins/ws/<pluginId>` 暴露一条带鉴权的升级入口（见 apps/server 的
 * `plugin-ws.ts` 与 `ws.ts` 分流），连接建立后交给插件注册的 handler。插件可以借此
 * 做实时推送、长连接中继（例如接口调试的 WebSocket 中继）—— RPC 只能一问一答，撑不住。
 *
 * 一个插件只注册一个入口（同一个 pluginId 一条路径）；handler 可以返回清理函数，
 * 连接关闭或插件卸载时调用。
 */
import { Service } from '../service'
import type { Dispose } from '../types'

export interface PluginWsConnection {
  /** 当前连接的查询参数（不含 token） */
  query: Record<string, string>
  /** 发一帧：字符串走文本帧，Uint8Array 走二进制帧 */
  send(data: string | Uint8Array): void
  /** 订阅上行帧；返回退订函数 */
  onMessage(cb: (data: string | Uint8Array) => void): Dispose
  /** 订阅关闭；返回退订函数 */
  onClose(cb: (code?: number, reason?: string) => void): Dispose
  /** 主动关闭连接 */
  close(code?: number, reason?: string): void
}

export interface PluginWsRequestInfo {
  /** 升级请求的完整路径（含 `/api/plugins/ws/<pluginId>`） */
  path: string
  query: Record<string, string>
  /** 当前项目根目录（项目级插件分流时有值） */
  workspacePath?: string
}

export type PluginWsHandler = (
  conn: PluginWsConnection,
  req: PluginWsRequestInfo
) => void | Dispose | Promise<void | Dispose>

export class PluginWsService extends Service {
  private handler: PluginWsHandler | null = null
  private readonly connections = new Set<{ close: () => void }>()

  get name(): string {
    return 'ws'
  }

  /** 注册插件级 WS 连接处理器（重复注册抛错，避免静默覆盖） */
  handle(handler: PluginWsHandler): Dispose {
    if (typeof handler !== 'function') throw new Error('ws.handle 需要一个函数')
    if (this.handler) throw new Error('插件已经注册过 ws.handle')
    this.handler = handler
    return this.bind(() => {
      if (this.handler === handler) this.handler = null
    })
  }

  /** 宿主用：取当前注册的处理器 */
  getHandler(): PluginWsHandler | null {
    return this.handler
  }

  /** 宿主用：登记一条活跃连接，插件运行时卸载时统一关闭 */
  trackConnection(conn: { close: () => void }): void {
    this.connections.add(conn)
  }

  /** 宿主用：连接已结束，从活跃表移除 */
  untrackConnection(conn: { close: () => void }): void {
    this.connections.delete(conn)
  }

  /** 关闭全部活跃连接（插件卸载 / 热重载时调用） */
  closeAll(): void {
    for (const conn of [...this.connections]) {
      try {
        conn.close()
      } catch {
        // 已经关了
      }
    }
    this.connections.clear()
  }
}
