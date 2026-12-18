/** 同一仓库（含同一 common-dir 下的 worktree）写操作串行；失败不毒化后续任务。 */
const tails = new Map<string, Promise<unknown>>()
export async function serializeGitWrite<T>(key: string, signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve()
  const task = previous.catch(() => {}).then(() => {
    signal.throwIfAborted()
    return run()
  })
  tails.set(key, task)
  try { return await task } finally { if (tails.get(key) === task) tails.delete(key) }
}
