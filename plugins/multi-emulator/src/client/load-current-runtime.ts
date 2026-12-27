/** 只把仍属于当前回合的运行时加载结果交给界面；过期请求不更新状态、不弹错误。 */
export async function loadCurrentRuntime<T>(load: () => Promise<T>, isCurrent: () => boolean): Promise<
  { status: 'ready'; data: T } | { status: 'error' } | { status: 'stale' }
> {
  try {
    const data = await load()
    return isCurrent() ? { status: 'ready', data } : { status: 'stale' }
  } catch {
    return { status: isCurrent() ? 'error' : 'stale' }
  }
}
