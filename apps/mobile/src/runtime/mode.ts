export type MobileRuntimeMode = 'remote' | 'local'

const MODE_KEY = 'fizz.mobile.runtimeMode'

/** No migration: native installs without an explicit selection must choose a mode once. */
export function loadMobileRuntimeMode(native: boolean): MobileRuntimeMode | null {
  if (!native) return 'remote'
  try {
    const value = localStorage.getItem(MODE_KEY)
    return value === 'remote' || value === 'local' ? value : null
  } catch {
    return null
  }
}

export function saveMobileRuntimeMode(mode: MobileRuntimeMode): void {
  // 切换后要重新启动客户端；写失败必须报错，不能刷新后又回到旧环境。
  localStorage.setItem(MODE_KEY, mode)
}
