/**
 * 手机版当前处于哪一屏：`home`（会话列表首页）或 `content`（当前会话 / 工具标签）。
 *
 * 放在模块级而不是 AppShell 的 state 里：Provider 包装过的 `openConversation`
 * 被通知点击、命令面板等远处的入口调用时也要能“打开具体对象就切到内容屏”，
 * 那些入口拿不到 AppShell 的 setter。设置页是 AppShell 里的独立覆盖层，不占这个状态。
 */
import { useSyncExternalStore } from 'react'

export type MobileScreen = 'home' | 'content'

let screen: MobileScreen = 'home'
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

export function getMobileScreen(): MobileScreen {
  return screen
}

export function setMobileScreen(next: MobileScreen): void {
  if (next === screen) return
  screen = next
  emit()
}

export function useMobileScreen(): MobileScreen {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getMobileScreen,
    () => 'home',
  )
}
