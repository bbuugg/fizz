/** 只观察宿主主题，不安装 next-themes，也不修改 documentElement。 */
import { useSyncExternalStore } from 'react'
function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}
function snapshot() { return document.documentElement.classList.contains('dark') ? 'dark' : 'light' }
export function useTheme() {
  const resolvedTheme = useSyncExternalStore(subscribe, snapshot, () => 'light')
  return { resolvedTheme, theme: resolvedTheme }
}
