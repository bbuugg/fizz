/** 同一插件同一代只准备一次。异步准备不修改已发布的模块和样式。 */
export class ClientModules<T> {
  private loaded = new Map<string, { rev: string; module: T }>()
  private pending = new Map<string, { rev: string; task: Promise<T> }>()
  constructor(private dispose: (value: T) => void, private publish: (id: string, value?: T) => void) {}

  get(id: string) { return this.loaded.get(id) }
  ids() { return [...this.loaded.keys()].sort() }

  load(id: string, rev: string, prepare: (current: () => boolean) => Promise<T>): Promise<T> {
    const running = this.pending.get(id)
    if (running?.rev === rev) return running.task
    const previous = this.loaded.get(id)
    if (previous?.rev === rev) {
      this.pending.delete(id)
      return Promise.resolve(previous.module)
    }
    const current = (): boolean => this.pending.get(id)?.task === task
    const task: Promise<T> = Promise.resolve().then(() => prepare(current)).then(module => {
      if (!current()) {
        this.dispose(module)
        throw new Error('插件已卸载或版本已变更')
      }
      this.loaded.set(id, { rev, module })
      if (previous) this.dispose(previous.module)
      this.publish(id, module)
      return module
    }).finally(() => { if (current()) this.pending.delete(id) })
    this.pending.set(id, { rev, task })
    return task
  }

  unload(id: string) {
    this.pending.delete(id)
    const previous = this.loaded.get(id)
    this.loaded.delete(id)
    if (previous) this.dispose(previous.module)
    this.publish(id)
  }

  retain(keep: Set<string>) {
    for (const id of new Set([...this.loaded.keys(), ...this.pending.keys()])) {
      if (!keep.has(id)) this.unload(id)
    }
  }
}
