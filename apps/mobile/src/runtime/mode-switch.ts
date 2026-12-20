import type { MobileRuntimeMode } from './mode'

interface RuntimeModeSwitchOptions {
  mode: MobileRuntimeMode | null
  stopLocal: () => Promise<unknown>
  saveMode: (mode: MobileRuntimeMode) => void
  resetClient: () => void
  reload: () => void
  onSwitching: (switching: boolean) => void
  onError: (error: unknown) => void
}

/** 切环境不是登出。重建整个客户端，清除模块级 API / 页面 / 队列缓存，但不删除身份。 */
export function createRuntimeModeSwitcher(options: RuntimeModeSwitchOptions) {
  let switching = false
  return async (next: MobileRuntimeMode): Promise<void> => {
    if (switching || next === options.mode) return
    switching = true
    options.onSwitching(true)
    try {
      if (options.mode === 'local') await options.stopLocal()
      options.resetClient()
      options.saveMode(next)
      options.reload()
      // 成功后保持门禁，直到新客户端启动；不能重新挂载旧环境的工作台。
    } catch (error) {
      switching = false
      options.onSwitching(false)
      options.onError(error)
    }
  }
}
