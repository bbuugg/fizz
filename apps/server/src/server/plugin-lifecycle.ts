/** 每个 id 一条生命周期队列。停止时立即拒绝新调用，避免任务取消等待自身。 */
export class PluginLifecycle<T extends {}> {
  private active = new Map<string, { rev: string; value: T; started: number; mountMs: number }>()
  private mounts = new Map<string, { rev: string; promise: Promise<T> }>()
  private stops = new Map<string, Promise<void>>()
  private failed = new Set<string>()

  ids() { return new Set([...this.active.keys(), ...this.mounts.keys(), ...this.stops.keys(), ...this.failed]) }
  get(id: string) { return this.active.get(id) }
  state(id: string) {
    if (this.stops.has(id)) return 'stopping'
    if (this.mounts.has(id)) return 'starting'
    if (this.active.has(id)) return 'running'
    return this.failed.has(id) ? 'failed' : 'idle'
  }

  async ensure(id: string, rev: string, mount: () => Promise<T>, dispose: (value: T) => Promise<void>, healthy: (value: T) => boolean): Promise<T> {
    if (this.stops.has(id)) throw new Error('插件正在停止，请重试')
    const pending = this.mounts.get(id)
    if (pending) {
      if (pending.rev !== rev) throw new Error('插件版本正在切换，请重试')
      return pending.promise
    }
    const old = this.active.get(id)
    if (old?.rev === rev && healthy(old.value)) return old.value
    this.active.delete(id)
    this.failed.delete(id)
    const promise = Promise.resolve().then(async () => {
      if (old) await dispose(old.value)
      if (this.stops.has(id)) throw new Error('插件挂载已取消')
      const started = Date.now()
      const value = await mount()
      if (this.stops.has(id) || !healthy(value)) {
        await dispose(value)
        throw new Error('插件挂载已取消')
      }
      this.active.set(id, { rev, value, started, mountMs: Date.now() - started })
      return value
    }).catch(error => {
      if (!this.stops.has(id)) this.failed.add(id)
      throw error
    }).finally(() => this.mounts.delete(id))
    this.mounts.set(id, { rev, promise })
    return promise
  }

  stop(id: string, dispose: (value: T) => Promise<void>): Promise<void> {
    const existing = this.stops.get(id)
    if (existing) return existing
    const pending = this.mounts.get(id)
    const old = this.active.get(id)
    this.active.delete(id)
    this.failed.delete(id)
    const task = Promise.resolve().then(async () => {
      if (pending) await pending.promise.catch(() => undefined)
      if (old) await dispose(old.value)
    }).finally(() => this.stops.delete(id))
    this.stops.set(id, task)
    return task
  }
}

/** 目录替换和卸载共用互斥登记；启动流程在读取和发布前都检查。 */
// 发布阶段允许加载新目录，但仍独占写锁，直到提交或回滚完成。
const mutations = new Map<string, { blocked: boolean }>()
export function editingPlugin(id: string) { return mutations.has(id.toLowerCase()) }
export function pluginMountBlocked(id: string) { return mutations.get(id.toLowerCase())?.blocked === true }
export function beginPluginEdit(id: string) {
  if (editingPlugin(id)) throw new Error('该插件正在安装、卸载或重启，请稍后重试')
  const key = id.toLowerCase()
  const state = { blocked: true }
  mutations.set(key, state)
  return {
    allowMount() { state.blocked = false },
    blockMount() { state.blocked = true },
    release() { if (mutations.get(key) === state) mutations.delete(key) }
  }
}
