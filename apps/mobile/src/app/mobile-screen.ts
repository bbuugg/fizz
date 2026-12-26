/**
 * 手机版当前处于哪一屏：`home`（会话列表首页）或 `content`（当前会话 / 工具标签）。
 *
 * 放在模块级而不是 AppShell 的 state 里：Provider 包装过的 `openConversation`
 * 被通知点击、命令面板等远处的入口调用时也要能“打开具体对象就切到内容屏”，
 * 那些入口拿不到 AppShell 的 setter。设置页是 AppShell 里的独立覆盖层，不占这个状态。
 */
import { useSyncExternalStore } from 'react'
import { releaseConversationViewEntry } from '@fizz/agent-kit/shared/lib/conversation-entry-hold'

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

/**
 * 「会话页滑入完成后再执行」的一次性回调。
 *
 * 从首页 / 归档 / 定时任务 / 通知进入会话时，先只切屏与标签（页面壳和骨架先滑进来），
 * 真正的消息装载放在 SwipeBackLayer 的进场动画结束后执行，避免首帧渲染消息导致掉帧。
 * 后退回首页 / 新的进入覆盖旧回调时丢弃未执行的那一份，并松开消息区保持。
 */
let pendingContentEnter: (() => void) | null = null

export function queueMobileContentEnter(action: () => void): void {
  pendingContentEnter = action
}

export function flushMobileContentEnter(): void {
  const action = pendingContentEnter
  pendingContentEnter = null
  action?.()
}

export function cancelMobileContentEnter(): void {
  pendingContentEnter = null
  releaseConversationViewEntry()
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
