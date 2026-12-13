"use client";

import { useEffect, useLayoutEffect, useRef } from 'react'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import {
  activeTabKey,
  allTabKeys,
  closeTabs,
  openTabKeys,
  useOpenTabsVersion
} from '@fizz/agent-kit/shared/lib/panel-store'
import {
  alignConversationTab,
  conversationOfTab,
  openNewConversationTab,
  staleConversationTabs
} from './conversation-tabs'
import { consumeNewConversation } from './conversation-tab-handoff'
import { storedNewChatDrafts } from '@fizz/agent-kit/shared/lib/chat-draft'

export type ConversationPanelPlatform = 'desktop' | 'mobile'

/**
 * 会话功能在通用面板之外需要维护的同步线：
 *
 * - 没有标签时提供一个新对话内容；
 * - 当前会话变化时对齐会话标签；
 * - 会话从清单消失（**删除**；归档不算）时关闭对应标签；
 * - 用户关光面板后把当前会话退回空态。
 *
 * 这些动作都属于会话功能，不属于面板壳层的布局职责。组件本身不渲染内容，
 * 只在 `FeaturePanelProvider` 内订阅并维护这些领域状态。
 */
export function ConversationPanelLifecycle({
  platform
}: {
  platform: ConversationPanelPlatform
}) {
  const { app } = useAppContext()
  const activeConversationId = app.activeConversationId
  const tabsVersion = useOpenTabsVersion()
  const restoredDraftsRef = useRef(false)
  const hasRestoredDraftsRef = useRef(false)

  /** 只恢复未发送的正文；标签与布局重新生成，不把运行期身份写进存储。 */
  useLayoutEffect(() => {
    if (restoredDraftsRef.current) return
    restoredDraftsRef.current = true
    const scopes = storedNewChatDrafts()
    hasRestoredDraftsRef.current = scopes.length > 0
    // 手机仍是单页，保留其他存档，避免一次挂出多个不可访问的页面。
    for (const scope of platform === 'mobile' ? scopes.slice(0, 1) : scopes) openNewConversationTab(scope)
  }, [platform])

  /** `app` 每次渲染都是新对象，异步清理时只读 ref 里的最新实例。 */
  const actionsRef = useRef({ app })
  actionsRef.current = { app }

  /** 面板一开始没有标签时，先放入一个可开始新对话的内容。 */
  useLayoutEffect(() => {
    if (openTabKeys().length > 0) return
    // desktop 启动恢复会先由会话状态补上真实标签，避免先闪出一颗新对话内容。
    if (platform === 'desktop' && activeConversationId) return
    openNewConversationTab()
  }, [activeConversationId, platform, tabsVersion])

  /** 当前会话由侧栏选择、启动恢复或新对话发送产生时，对齐到功能标签。 */
  const mountedRef = useRef(false)
  useEffect(() => {
    const conversationId = activeConversationId
    if (!conversationId) return
    const firstMount = !mountedRef.current
    mountedRef.current = true
    alignConversationTab(conversationId, {
      // 冷启动恢复的正文不是旧会话的来源，不能被「焦点草稿接下会话」的兜底吞掉。
      sourceTab: consumeNewConversation(conversationId) ?? (firstMount && hasRestoredDraftsRef.current ? { tabKey: null } : undefined),
      focus: platform === 'mobile' || !(firstMount && activeTabKey() !== null)
    })
  }, [activeConversationId, platform])

  /**
   * 会话被删除后回收仍指向它的标签，并纠正当前会话。
   *
   * **归档不算「没了」**：归档只是从时间线挪进「已归档」组，用户仍要能重新打开读它
   * （打开后发一条消息会自动取消归档，见 `beginTurnUserMessage`）。所以这里按
   * **全部**会话判存活 —— 早先按 `!archivedAt` 过滤，结果是「点开归档会话的瞬间
   * 标签被回收、面板弹回空态」，看起来像打不开。
   */
  useEffect(() => {
    if (!app.conversationsLoaded) return
    const alive = new Set(app.conversations.map((conversation) => conversation.id))
    const stale = staleConversationTabs(alive)
    if (stale.length) closeTabs(stale)

    const current = actionsRef.current.app.activeConversationId
    if (!current || alive.has(current)) return
    const nextKey = activeTabKey()
    const nextConversation = nextKey ? conversationOfTab(nextKey) : undefined
    if (nextConversation) {
      if (platform === 'mobile') {
        actionsRef.current.app.openConversation(nextConversation)
      } else {
        actionsRef.current.app.openConversation(nextConversation, { keepScroll: true })
      }
      return
    }
    actionsRef.current.app.openConversation(null, { keepScroll: nextConversation === null })
  }, [app.conversations, app.conversationsLoaded, platform])

  /** 真实关光面板后，不让刷新重新恢复已关闭的会话。 */
  const hadTabsRef = useRef(false)
  useEffect(() => {
    const currentApp = actionsRef.current.app
    if (allTabKeys().length > 0) {
      hadTabsRef.current = true
      return
    }
    if (!hadTabsRef.current) return
    if (activeConversationId === null) return
    currentApp.openConversation(null)
  }, [activeConversationId, tabsVersion])

  return null
}
