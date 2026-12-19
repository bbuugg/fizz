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
import { getToolTab } from '@fizz/agent-kit/shared/lib/tool-tabs'
import { restoredPanelDraftScopes } from '@fizz/agent-kit/features/panel-contributions/panel-session-persistence'

export type ConversationPanelPlatform = 'desktop' | 'mobile'

/**
 * 会话功能在通用面板之外需要维护的同步线：
 *
 * - 手机单标签壳零标签时提供一个新对话内容（桌面端允许空面板，不显示任何标签）；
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

  /** 只恢复未发送的正文；不把运行期身份写进存储（面板标签与布局另由持久化快照恢复）。 */
  useLayoutEffect(() => {
    if (restoredDraftsRef.current) return
    restoredDraftsRef.current = true
    const restoredScopes = restoredPanelDraftScopes()
    const scopes = storedNewChatDrafts().filter((scope) => !restoredScopes.has(scope))
    hasRestoredDraftsRef.current = scopes.length > 0 || restoredScopes.size > 0
    // 手机仍是单页，保留其他存档，避免一次挂出多个不可访问的页面。
    for (const scope of platform === 'mobile' ? scopes.slice(0, 1) : scopes) openNewConversationTab(scope)
  }, [platform])

  /** `app` 每次渲染都是新对象，异步清理时只读 ref 里的最新实例。 */
  const actionsRef = useRef({ app })
  actionsRef.current = { app }

  /**
   * 手机单标签壳没有标签条可点，零标签时仍补一张新对话内容标签。
   *
   * 桌面端不补：标签允许全部关闭，面板为空时就保持空面板（没有打开的标签）。
   * 真正要开始新对话由侧栏 / 命令面板等显式入口打开标签。
   */
  useLayoutEffect(() => {
    if (platform !== 'mobile') return
    if (openTabKeys().length > 0) return
    openNewConversationTab()
  }, [platform, tabsVersion])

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

  /** 主机清单到达后回收指向已删除主机的终端 / SFTP 标签（恢复快照里可能带着旧主机）。 */
  useEffect(() => {
    if (!app.hostsLoaded) return
    const known = new Set(app.sshHosts.map((host) => host.id))
    const stale: string[] = []
    for (const key of allTabKeys()) {
      const tool = getToolTab(key)
      if (!tool) continue
      if (tool.kind === 'host' && tool.sshHostId && !known.has(tool.sshHostId)) stale.push(key)
      else if (tool.kind === 'sftp' && tool.sftpHostId && !known.has(tool.sftpHostId)) stale.push(key)
    }
    if (stale.length > 0) closeTabs(stale)
  }, [app.hostsLoaded, app.sshHosts])

  /** 真实关光面板后，不让刷新重新恢复已关闭的会话。 */
  const hadTabsRef = useRef(false)
  const closedAllRef = useRef(false)
  useEffect(() => {
    const currentApp = actionsRef.current.app
    if (allTabKeys().length > 0) {
      hadTabsRef.current = true
      closedAllRef.current = false
      return
    }
    if (!hadTabsRef.current || closedAllRef.current) return
    closedAllRef.current = true
    // 即使当前会话本来就是 null，也要调一次把「明确空态」落盘，挡住启动兜底恢复
    currentApp.openConversation(null)
  }, [tabsVersion])

  return null
}
