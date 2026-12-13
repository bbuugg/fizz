/** SidePanel tab actions shared by the context menu and its focused unit tests. */
export type SideTabCloseAction = 'current' | 'others' | 'left' | 'right' | 'all'

export function sideTabCloseKeys(
  tabKeys: readonly string[],
  targetKey: string,
  action: SideTabCloseAction
): string[] {
  const index = tabKeys.indexOf(targetKey)
  if (index < 0) return []

  switch (action) {
    case 'current':
      return [targetKey]
    case 'others':
      return tabKeys.filter((key) => key !== targetKey)
    case 'left':
      return tabKeys.slice(0, index)
    case 'right':
      return tabKeys.slice(index + 1)
    case 'all':
      return [...tabKeys]
  }
}
