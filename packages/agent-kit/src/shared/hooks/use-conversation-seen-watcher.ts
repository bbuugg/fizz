/** 三端共用：只有前台真正显示且装载完成的会话，才能清掉持久化的未查看红点。 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  conversationOfTab,
  useConversationTabsVersion
} from '@fizz/agent-kit/features/chat/conversation-tabs'
import { usePanelState } from '@fizz/agent-kit/shared/lib/panel-store'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import {
  createConversationSeenTracker,
  conversationTabsInView,
  isConversationViewForeground,
  unseenConversationsInView,
  conversationSeenBlockers,
  type ConversationSeenView
} from '@fizz/agent-kit/shared/lib/conversation-seen'
import {
  ensureNativeAppStateTracking,
  isNativeAppForeground,
  isNativeShell,
  subscribeNativeAppState
} from '@fizz/agent-kit/shared/lib/native-notify'

export function useConversationSeenWatcher({ contentVisible, singlePane = false }: ConversationSeenView): void {
  const dialogObscured = useSyncExternalStore(conversationSeenBlockers.subscribe, conversationSeenBlockers.getSnapshot, () => false)
  const panels = usePanelState()
  useConversationTabsVersion()
  // 分屏中各组实际显示的标签都算；不能拿仍停留在旧会话的 activeConversationId 猜。
  const visibleIds = conversationTabsInView(panels, singlePane).flatMap((key) => {
    const id = conversationOfTab(key)
    return id ? [id] : []
  })
  const unread = useAgentStore(useShallow((state) =>
    unseenConversationsInView(state.conversations, visibleIds, state.slices)
  ))
  const tracker = useRef<ReturnType<typeof createConversationSeenTracker> | null>(null)
  if (!tracker.current) {
    tracker.current = createConversationSeenTracker(async (id, runId) => {
      const api = useAgentStore.getState().getApi()
      if (api) await api.markConversationSeen(id, runId)
    })
  }

  useEffect(() => {
    let disposed = false
    let nativeStateReady = !isNativeShell()
    const acknowledge = (): void => {
      if (disposed || !nativeStateReady) return
      const foreground = isConversationViewForeground({
        // 监听回调也现读租约，不能在 Dialog 刚打开、effect 尚未重挂时使用旧的可见性。
        contentVisible: contentVisible && !conversationSeenBlockers.getSnapshot(),
        pageVisible: document.visibilityState === 'visible',
        windowFocused: document.hasFocus(),
        nativeShell: isNativeShell(),
        nativeAppActive: isNativeAppForeground()
      })
      void tracker.current?.(unread, foreground)
    }
    document.addEventListener('visibilitychange', acknowledge)
    window.addEventListener('focus', acknowledge)
    const unsubscribe = subscribeNativeAppState(acknowledge)
    if (!nativeStateReady) {
      void ensureNativeAppStateTracking().then(() => {
        nativeStateReady = true
        acknowledge()
      })
    }
    acknowledge()
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', acknowledge)
      window.removeEventListener('focus', acknowledge)
      unsubscribe()
    }
  }, [unread, contentVisible, dialogObscured])
}
