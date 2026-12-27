/** 单次游戏挂载的资源所有权；不修改宿主原型或全局对象。 */
export class GameResources {
  private cleanups = new Set<() => void>()
  active = true

  own(cleanup: () => void): () => void {
    if (!this.active) {
      this.cleanup(cleanup)
      return () => {}
    }
    this.cleanups.add(cleanup)
    return () => { this.cleanups.delete(cleanup) }
  }

  listen(target: EventTarget, type: string, listener: EventListener, options?: boolean | AddEventListenerOptions): () => void {
    const guarded: EventListener = event => {
      if (this.active) listener.call(target, event)
    }
    target.addEventListener(type, guarded, options)
    const cleanup = () => target.removeEventListener(type, guarded, options)
    const release = this.own(cleanup)
    return () => { cleanup(); release() }
  }

  dispose(): void {
    if (!this.active) return
    this.active = false
    const cleanups = [...this.cleanups].reverse()
    this.cleanups.clear()
    for (const cleanup of cleanups) this.cleanup(cleanup)
  }

  private cleanup(fn: () => void): void {
    try { fn() } catch { /* 单项释放失败不能留下其他资源。 */ }
  }
}
