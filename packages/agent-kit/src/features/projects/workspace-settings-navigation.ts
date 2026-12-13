/** 分类切换只记录访问过的页面；保存期间不切页，不因切页重置表单。 */
export interface SettingsNavigation<T extends string> {
  active: T
  visited: T[]
}

export function visitSettingsPage<T extends string>(
  state: SettingsNavigation<T>, next: T, available: readonly T[], busy: boolean
): SettingsNavigation<T> {
  if (busy || !available.includes(next) || (state.active === next && state.visited.includes(next))) return state
  return {
    active: next,
    visited: state.visited.includes(next) ? state.visited : [...state.visited, next]
  }
}
