/**
 * 事件方法基座：给 `HooksService` 复用（不挂载为 `ctx.events` 服务；Context 本身已有
 * `on` / `emit` / `emitSafe` / `waterfall` / `bail`，不另起一套并行入口）。
 */
import { Service } from '../service'
import type { Context } from '../context'
import type { Dispose, Listener } from '../types'

export class EventsService extends Service {
  constructor(ctx: Context) {
    super(ctx)
  }

  get name(): string {
    return 'events'
  }

  /** 监听事件；返回 disposer（随 Context 卸载自动回收，无需手动调） */
  on(name: string, listener: Listener): Dispose {
    return this.ctx.on(name, listener)
  }

  /** 一对多广播，不收集返回值 */
  emit(name: string, ...args: unknown[]): void {
    this.ctx.emit(name, ...args)
  }

  /**
   * 安全广播：单个监听器抛错只记日志，不中断其余监听器，也不把异常抛回调用方。
   * 长驻的会话状态钩子用它分发（见 `Context.emitSafe`）。
   */
  emitSafe(name: string, ...args: unknown[]): void {
    this.ctx.emitSafe(name, ...args)
  }

  /**
   * 拦截型钩子：监听器签名 `(...args, next)`，可读 / 改参数再 `next(...)` 继续，
   * 或直接返回自己的结果**中断链路**（不再往下走）。
   */
  waterfall<T>(name: string, args: unknown[], fallback: (...a: unknown[]) => T): T {
    return this.ctx.waterfall(name, args, fallback)
  }

  /** 异步版 waterfall（逐个 await 监听器，`next()` 返回 Promise）：给需要现读内容的钩子用 */
  async waterfallAsync<T>(
    name: string,
    args: unknown[],
    fallback: (...a: unknown[]) => unknown
  ): Promise<T> {
    return this.ctx.waterfallAsync<T>(name, args, fallback)
  }

  /** 收集型：返回第一个「非 undefined」的监听器结果 */
  bail<T>(name: string, ...args: unknown[]): T | undefined {
    return this.ctx.bail<T>(name, ...args)
  }
}