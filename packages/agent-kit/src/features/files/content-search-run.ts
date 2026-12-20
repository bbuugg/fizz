/** 防抖自动搜索与手动重搜共用调度，只有最新一次请求可以更新结果。 */
export function scheduleContentSearch(run: (isCurrent: () => boolean) => void): {
  submit: () => void
  cancel: () => void
} {
  let generation = 0
  let cancelled = false
  const submit = (): void => {
    if (cancelled) return
    clearTimeout(timer)
    const current = ++generation
    run(() => !cancelled && generation === current)
  }
  const timer = setTimeout(submit, 300)
  return {
    submit,
    cancel: () => {
      cancelled = true
      clearTimeout(timer)
    }
  }
}
