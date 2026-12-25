/** 同进程期限只限制等待；硬中止由插件进程监督器负责，不能拿它中断同步 JS。 */
export async function withDeadline<T>(label: string, run: () => T | PromiseLike<T>, ms: number, cancel?: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      Promise.resolve().then(run),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          try { cancel?.() } catch { /* 取消失败不能成为定时器里的未捕获异常。 */ }
          reject(new Error(`${label}超时（${ms}ms）`))
        }, ms)
      })
    ])
  } finally { if (timer) clearTimeout(timer) }
}

export class PluginCircuitBreaker {
  private entries = new Map<string, { version: string; failures: number; retryAt: number }>()
  constructor(private now = Date.now, private threshold = 3, private cooldownMs = 60_000) {}
  assertAvailable(id: string, version: string): void {
    const entry = this.entries.get(id)
    if (!entry) return
    if (entry.version !== version || (entry.retryAt && entry.retryAt <= this.now())) {
      this.entries.delete(id)
      return
    }
    if (entry.retryAt) throw new Error(`插件「${id}」连续失败，已暂停；请稍后重试或停用后重新启用`)
  }
  failure(id: string, version: string): void {
    const previous = this.entries.get(id)
    const failures = previous?.version === version ? previous.failures + 1 : 1
    this.entries.set(id, { version, failures, retryAt: failures >= this.threshold ? this.now() + this.cooldownMs : 0 })
  }
  reset(id?: string): void { if (id) this.entries.delete(id); else this.entries.clear() }
  status(): Array<{ id: string; failures: number; retryAt: number }> {
    return [...this.entries].map(([id, { failures, retryAt }]) => ({ id, failures, retryAt }))
  }
}

export const pluginBreaker = new PluginCircuitBreaker()
export function pluginsSafeMode(): boolean {
  return process.env.FIZZ_SAFE_MODE === '1' || process.argv.includes('--safe-mode')
}
