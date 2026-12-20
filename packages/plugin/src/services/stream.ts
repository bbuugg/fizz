/**
 * 插件事件 / 流式通道的服务端半：`ctx.stream.emit(event, data)`。
 *
 * 前端半用 `ctx.subscribe(event, handler)` 订阅（经宿主全局状态 WS 广播，web / desktop
 * IPC 桥 / mobile 三端同一套传输）。事件是瞬时通知，不重放、不落盘；跨调用累积的状态
 * 仍走 `ctx.storage` 或 RPC。
 */
import { Service } from '../service'
import type { Context } from '../context'

export type PluginStreamEmitter = (event: string, data: unknown) => void

export class PluginStreamService extends Service {
  private readonly emitter: PluginStreamEmitter

  constructor(ctx: Context, emitter: PluginStreamEmitter) {
    super(ctx)
    this.emitter = emitter
  }

  get name(): string {
    return 'stream'
  }

  /** 广播一条插件事件给所有已连接端的前端半（`data` 必须可 JSON 序列化） */
  emit(event: string, data?: unknown): void {
    const name = typeof event === 'string' ? event.trim() : ''
    if (!name) throw new Error('插件事件名不能为空')
    this.emitter(name, data ?? null)
  }
}
