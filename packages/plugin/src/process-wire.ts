/** 双向 IPC：普通调用的参数句柄随响应回收；注册和返回会话的调用可以跨请求保留。 */
import { currentWireCallContext, withPluginCallContext, type PluginWireCallContext } from './call-context'
export type WireMessage = { type: string; id?: number; value?: any; error?: string; target?: number; args?: any; context?: PluginWireCallContext }
type Scope = { ids: Map<object, number>; cleanup: Array<() => void> }
type Pending = { resolve(value: any): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> | undefined; scope?: Scope }
const TAG = '__fizz_wire__'
const resultReleases = new WeakMap<object, () => void>()
/** 返回会话结束时同时释放入参回调、取消信号及对端会话方法。 */
export function releaseWireResult(value: object): void {
  const release = resultReleases.get(value)
  resultReleases.delete(value)
  release?.()
}
export class ProcessWire {
  private proxyIds = new WeakMap<object, number>()
  /** RPC 业务截止时间由路由控制，不能叠加普通 IPC 调用的 180s 看门狗。 */
  invokeRpc(proxy: object, args: unknown[]): Promise<unknown> {
    const id = this.proxyIds.get(proxy)
    if (id === undefined) return Promise.reject(new Error('无效的插件 RPC 代理'))
    return this.call(id, args, 0)
  }
  private sequence = 0
  private functions = new Map<number, (...args: any[]) => any>()
  private functionIds = new WeakMap<(...args: any[]) => any, number>()
  private signalIds = new WeakMap<AbortSignal, number>()
  private signals = new Map<number, AbortController>()
  private pending = new Map<number, Pending>()
  private releases = new Set<() => void>()
  private closed?: Error
  onEvent?: (value: any) => void
  constructor(private send: (message: WireMessage) => void, private fail: (error: Error) => void, private timeoutMs = 180_000) {}
  encode(value: any, depth = 0, scope?: Scope): any {
    if (depth > 40) throw new Error('插件 IPC 对象嵌套过深')
    if (typeof value === 'function') {
      const ids = scope?.ids ?? this.functionIds
      const existing = ids.get(value)
      if (existing && this.functions.has(existing)) return { [TAG]: 'function', id: existing }
      if (this.functions.size >= 4096) throw new Error('插件 IPC 回调过多')
      const id = ++this.sequence
      this.functions.set(id, value)
      ids.set(value, id)
      scope?.cleanup.push(() => this.functions.delete(id))
      return { [TAG]: 'function', id }
    }
    if (value instanceof AbortSignal) {
      const ids = scope?.ids ?? this.signalIds
      const existing = ids.get(value)
      if (existing) return { [TAG]: 'signal', id: existing, aborted: value.aborted }
      if (this.releases.size >= 4096) throw new Error('插件 IPC 取消订阅过多，请重建插件运行时')
      const id = ++this.sequence
      ids.set(value, id)
      const abort = (): void => { if (!this.closed) this.send({ type: 'abort', id }) }
      value.addEventListener('abort', abort, { once: true })
      const release = (): void => {
        value.removeEventListener('abort', abort)
        this.releases.delete(release)
      }
      this.releases.add(release)
      scope?.cleanup.push(release)
      return { [TAG]: 'signal', id, aborted: value.aborted }
    }
    if (Array.isArray(value)) return value.map(v => this.encode(v, depth + 1, scope))
    if (value && typeof value === 'object' && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer)) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.encode(v, depth + 1, scope)]))
    }
    return value
  }
  decode(value: any, onFunction?: (id: number) => void): any {
    if (value?.[TAG] === 'function') {
      onFunction?.(value.id)
      const proxy = (...args: any[]) => this.call(value.id, args)
      this.proxyIds.set(proxy, value.id)
      return proxy
    }
    if (value?.[TAG] === 'signal') {
      const existing = this.signals.get(value.id)
      if (existing) {
        if (value.aborted) existing.abort()
        return existing.signal
      }
      const controller = new AbortController()
      if (value.aborted) controller.abort()
      this.signals.set(value.id, controller)
      return controller.signal
    }
    if (Array.isArray(value)) return value.map(v => this.decode(v, onFunction))
    if (value && typeof value === 'object' && !ArrayBuffer.isView(value) && !(value instanceof ArrayBuffer)) {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.decode(v, onFunction)]))
    }
    return value
  }
  event(value: unknown): void { this.send({ type: 'event', value: this.encode(value) }) }
  call(target: number, args: unknown[], ms = this.timeoutMs, persistent = false): Promise<any> {
    if (this.closed) return Promise.reject(this.closed)
    if (this.pending.size >= 128) return Promise.reject(new Error('插件 IPC 并发上限（128）'))
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      const timer = ms === 0 ? undefined : setTimeout(() => {
        const error = new Error(`插件调用超时（${ms}ms），已终止隔离进程`)
        this.fail(error)
        this.close(error)
      }, ms)
      const scope: Scope | undefined = persistent ? undefined : { ids: new Map(), cleanup: [] }
      this.pending.set(id, { resolve, reject, timer, scope })
      try {
        const context = currentWireCallContext()
        this.send({ type: 'call', id, target, args: this.encode(args, 0, scope), ...(context ? { context } : {}) })
      }
      catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error))
        this.fail(failure)
        this.close(failure)
      }
    })
  }
  expose(fn: (...args: any[]) => any): number {
    const id = ++this.sequence
    this.functions.set(id, fn)
    return id
  }
  async receive(message: WireMessage): Promise<void> {
    if (this.closed) return
    if (message.type === 'abort') { this.signals.get(message.id!)?.abort(); return }
    if (message.type === 'release') {
      for (const id of message.value.signals) this.signals.delete(id)
      for (const id of message.value.functions) this.functions.delete(id)
      return
    }
    if (message.type === 'event') { this.onEvent?.(this.decode(message.value)); return }
    if (message.type === 'result') {
      const entry = this.pending.get(message.id!)
      if (!entry) return
      this.pending.delete(message.id!)
      clearTimeout(entry.timer)
      // 返回的会话 / 订阅方法仍可能调用传入的回调，不能在注册完成时就拆掉。
      const functions: number[] = []
      const value = this.decode(message.value, id => functions.push(id))
      const scope = entry.scope
      const release = (): void => {
        if (this.closed || !scope) return
        for (const cleanup of scope.cleanup) cleanup()
        const signals: number[] = []
        for (const [arg, id] of scope.ids) if (arg instanceof AbortSignal) signals.push(id)
        if (signals.length || functions.length) this.send({ type: 'release', value: { signals, functions } })
      }
      if (!functions.length) release()
      else if (typeof value === 'function') {
        // WS、trace 的返回值是一次性退订函数。
        entry.resolve(async (...args: unknown[]) => {
          try { return await value(...args) } finally { release() }
        })
        return
      } else resultReleases.set(value, release)
      if (message.error) entry.reject(new Error(message.error)); else entry.resolve(value)
      return
    }
    if (message.type !== 'call') return
    try {
      const fn = this.functions.get(message.target!)
      if (!fn) throw new Error('插件 IPC 句柄不存在')
      const args = this.decode(message.args)
      const context = message.context
      const result = context
        ? await withPluginCallContext(context, () => fn(...args))
        : await fn(...args)
      // 每份返回值独占句柄，避免回收一次调用时误删另一个会话复用的同名方法。
      if (!this.closed) this.send({ type: 'result', id: message.id, value: this.encode(result, 0, { ids: new Map(), cleanup: [] }) })
    } catch (error) {
      if (!this.closed) this.send({ type: 'result', id: message.id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  close(error = new Error('插件进程已关闭')): void {
    if (this.closed) return
    this.closed = error
    for (const entry of this.pending.values()) { clearTimeout(entry.timer); entry.reject(error) }
    this.pending.clear()
    for (const release of this.releases) release()
    this.releases.clear()
    for (const controller of this.signals.values()) controller.abort()
    this.signals.clear()
    this.functions.clear()
  }
}
