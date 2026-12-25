/**
 * 通用诊断追踪订阅服务（`ctx.trace`）。
 *
 * 把 `@fizz/plugin` 已有的只读追踪总线（`subscribeTrace` / `sanitizeTraceData`）正式开放成
 * 插件服务，替代宿主按插件 id / 钩子名做特判的接线方式。
 *
 * - 宿主内插件：默认 bridge 直接订阅当前进程的追踪总线；
 * - 隔离进程插件：bridge 由 `process-host` 经 `ProcessWire` 注入（回调与退订句柄都走远端句柄）。
 * 订阅 disposer 一律绑定到插件 fiber 与服务 Context，插件卸载 / 重建时自动退订。
 */
import type { AgentTraceBatch, AgentTraceCapture } from '@fizz/contracts'
import { Service } from '../service'
import { sanitizeTraceData, subscribeTrace } from '../trace'
import type { Context } from '../context'
import type { Dispose } from '../types'

export interface TraceHostBridge {
  subscribe(
    listener: (batch: AgentTraceBatch) => void | Promise<void>,
    mode?: AgentTraceCapture
  ): Dispose | Promise<Dispose>
}

const defaultBridge: TraceHostBridge = {
  subscribe: (listener, mode) => subscribeTrace(batch => listener(batch), mode)
}

function normalizeMode(mode?: AgentTraceCapture): AgentTraceCapture {
  return mode === 'redacted' || mode === 'detailed' ? mode : 'metrics'
}

export class TraceService extends Service {
  private readonly active = new Set<Dispose>()

  get name(): string {
    return 'trace'
  }

  constructor(
    ctx: Context,
    private readonly bridge: TraceHostBridge = defaultBridge
  ) {
    super(ctx)
    // 兜底：无论调用时有没有活动 fiber，服务所在 Context 卸载时都把全部订阅退干净。
    this.effect(() => () => {
      for (const dispose of [...this.active]) dispose()
      this.active.clear()
    })
  }

  subscribe(
    listener: (batch: AgentTraceBatch) => void | Promise<void>,
    mode: AgentTraceCapture = 'metrics'
  ): Dispose {
    if (typeof listener !== 'function') throw new Error('trace.subscribe 需要监听器函数')
    let disposed = false
    let remote: Dispose | Promise<Dispose>
    try {
      remote = this.bridge.subscribe(batch => listener(batch), normalizeMode(mode))
    } catch (err) {
      throw err
    }
    const dispose: Dispose = () => {
      if (disposed) return
      disposed = true
      this.active.delete(dispose)
      void Promise.resolve(remote)
        .then(unsub => {
          if (typeof unsub === 'function') return unsub()
          return undefined
        })
        .catch(() => undefined)
    }
    this.active.add(dispose)
    return this.bind(dispose)
  }

  sanitize(value: unknown, mode: AgentTraceCapture = 'metrics'): unknown {
    return sanitizeTraceData(value, normalizeMode(mode))
  }
}
