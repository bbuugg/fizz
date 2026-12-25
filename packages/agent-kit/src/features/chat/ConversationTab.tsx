"use client";

/**
 * 一个对话标签的内容：对话面板（`ChatPanel`）+ 该会话自己的右侧多标签面板
 * （终端 / 工作区文件 / 源代码管理 / 浏览器 / 预览）。
 *
 * ## 会话名只显示一次
 *
 * 多标签端的**标签条**（`PanelGroupHeader`）本来就用会话名当标签标题，对话页顶栏
 * 再写一遍是同一行字出现两次 —— 所以多标签端不再渲染 `ViewHeader`。
 * 手机壳是单标签模式（没有标签条，见 `panel-store` 的 `hasPanelTabStrip`），
 * 名字由手机顶栏那个槽位显示（见下）。
 *
 * ## 操作入口在标签条右端（面板自己注册菜单）
 *
 * 快捷功能 / 终端 / 浏览器 / 预览 / 面板开关不再浮在消息列表右上角：本组件把它们
 * 整理成操作项，用 `useRegisterPanelActions` 登记到 `panel-actions`；壳层在标签条
 * 右端画**一颗**唯一的圆形入口（`PanelActionsMenu` → 液态拉出下拉菜单），手机壳则
 * 挂在 `MobileAppBar` 上。消息区顶部因此不再被浮层占着（`ChatPanel` 不用再让出
 * `pt-14`），切换标签时壳层按活动标签显示各自面板登记的菜单。
 *
 * 手机壳没有标签条，顶栏里也没有工具按钮：本组件把**标题** portal 进手机顶栏的具名
 * 槽位（紧挨菜单按钮），操作入口由 `MobileAppBar` 渲染。单标签但**不在手机壳里**
 * （没有槽位，例如单独渲染这个标签的测试）没有别处显示名字：退回把 `ViewHeader`
 * （标题 + 同一颗操作入口）留在正常流里。
 *
 * ⚠️ 窄容器下（`SidePanel` 的**覆盖**形态，容器 < 760px，见那边的文件头）面板是盖在内容
 * 列上的，于是手机顶栏那排按钮也会被盖住（打开终端后标题暂时看不见）—— 关面板走面板
 * 自己标签条上的收起按钮。别为了「按钮永远可见」把顶栏提到面板之上：标题会压到终端上。
 *
 * ## 与旧 `ChatView` 的关系
 *
 * 旧实现是「**一个**主区域视图」：右侧面板只有**一个**可见槽位，别的会话的面板要
 * `parked`（隐藏但不卸载）才能保住终端 / 文件树现场。主区域改成多标签后，每个对话标签
 * **自带**一份面板，槽位不再共享 —— 于是那套 `parkedPanels` 记账可以整块去掉：
 * 标签自己的面板永远属于自己，不需要「停放」。
 *
 * ## 数据来源
 *
 * 对话数据（消息 / 流式 / 队列）走 `useAgentAppView(conversationId)` —— 它只换「看哪个
 * 会话」，**不挂任何副作用**（WS 绑定 / 自动恢复那些只在 `useAgentApp` 里挂一次）。
 * 唯一的例外是 `useAttachRemoteRun`：它管的是「**这一个**会话在服务端跑着、而本连接
 * 没有它的流」（别的端发起的轮次），判据天然是按标签的，所以挂在标签上。
 *
 * 面板现场（挂了哪些标签、正看哪个）走稳定面板上下文的**按标签**订阅与动作
 * （`useConversationPanelSession` / `xxxOf(key, …)`）：分屏下读「当前会话那份」会串。
 *
 * ## 两个 key，各管各的
 *
 * - `tabKey`：这颗标签在主区域的**身份**（`panel-store` 的标签 key）。面板现场、关闭守卫、
 *   语音作用域、输入框 Provider 都按它存 / 比 —— 它终生不变，草稿发出第一条消息只换
 *   「指向」不换身份，所以这一整棵子树不重挂、右侧面板里的终端 PTY 不被 kill。
 * - `conversationId`：标签**指向**的会话（草稿为 `null`）。只用于会话数据
 *   （`useAgentAppView`）和按会话持久化的东西（输入草稿存档、面板宽度）。
 *
 * ## 已知边界
 *
 * 顶栏里**工作区级**的入口（快捷功能、终端 shell 选择）读的是「当前工作区」的全局状态。
 * 同一工作区开多个对话标签时完全准确；若两个分屏标签来自**不同**工作区，非焦点那个的
 * 这两处菜单可能显示的是焦点标签的工作区 —— 第一版接受这个边界（切换标签会同步工作区）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type {
  CliAgentCatalogEntry,
  TerminalAgentStatus,
  TerminalSessionSummary
} from '@fizz/contracts/agent-api'
import {
  Box,
  Bot,
  Check,
  Files,
  GitBranch,
  Globe,
  MonitorPlay,
  PanelRightClose,
  PanelRightOpen,
  Puzzle,
  Settings2,
  SquareTerminal,
  Terminal,
  Zap
} from 'lucide-react'
import { Skeleton } from '@fizz/ui/skeleton'
import { ChatPanel } from '@fizz/agent-kit/features/chat/ChatPanel'
import type { ComposerHandle } from '@fizz/agent-kit/features/chat/composer-editor'
import { useIsMobile } from '@fizz/agent-kit/shared/hooks/useIsMobile'
import { FilesPanel } from '@fizz/agent-kit/features/files/FilesPanel'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import { GitPanel } from '@fizz/agent-kit/features/git/GitPanel'
import {
  browserTabKey,
  closeAllBrowserTabs,
  closePanelTab,
  isBrowserTabKey,
  resetBrowserTabsForNewSession,
  syncBrowserTabs
} from '@fizz/agent-kit/shared/lib/panel-session'
import { SidePanel, useContainerWidth, type SidePanelTab } from '@fizz/agent-kit/features/chat/SidePanel'
import { TerminalPanel } from '@fizz/agent-kit/features/terminal/TerminalPanel'
import { BrowserPane } from '@fizz/agent-kit/features/chat/BrowserPane'
import { useBrowserSession } from '@fizz/agent-kit/features/chat/use-browser-session'
import { serviceUrls } from './browser-utils'
import { PreviewPane } from '@fizz/agent-kit/features/preview/PreviewPane'
import { ViewHeader } from '@fizz/agent-kit/shared/components/view-header'
import { conversationTitle } from '@fizz/agent-kit/shared/lib/conversation-title'
import { QUICK_ACTION_ICONS, runQuickAction } from '@fizz/agent-kit/shared/lib/quick-actions'
import { PanelActionsMenu } from '@fizz/agent-kit/shell/layout/panel-view/PanelActionsMenu'
import {
  useRegisterPanelActions,
  type PanelActionItem
} from '@fizz/agent-kit/shell/layout/panel-view/panel-actions'
import {
  isPluginSideTabKey,
  isTerminalTabKey,
  pluginSideTabKey,
  renamePluginSideTab,
  restoreTerminals,
  orderTabs,
  terminalTabKey
} from '@fizz/agent-kit/shared/lib/panel-session'
import { PluginClientSurface } from '@fizz/agent-kit/features/plugins/PluginClientSurface'
import { usePluginSurfaces } from '@fizz/agent-kit/shared/lib/plugin-surfaces'
import {
  useConversationPanelContext,
  useConversationPanelSession,
} from '@fizz/agent-kit/shared/hooks/use-app-context'
import { activeTabKey, hasPanelTabStrip } from '@fizz/agent-kit/shared/lib/panel-store'
import {
  findShortcutByEvent,
  isShortcutRecording,
  useShortcuts
} from '@fizz/agent-kit/shared/lib/shortcuts'
import { useAgentAppView, useAttachRemoteRun } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { useStateSnapshot } from '@fizz/agent-kit/shared/lib/state-ws'
import { setTerminalShell } from '@fizz/agent-kit/shared/lib/terminal-shell'
import { registerTabCloseGuard } from '@fizz/agent-kit/shared/lib/tab-close'
import { useChoose, useConfirm } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import { toast } from 'sonner'
import { openExternal } from '@fizz/agent-client/web-host'
import { useLanguage, useT } from '@fizz/agent-kit/shared/lib/language'
import { localizePluginText } from '@fizz/agent-kit/shared/lib/plugin-i18n'
import { useMobileConversationHeaderSlot } from '@fizz/agent-kit/shared/lib/mobile-conversation-header'
import { StreamdownCodeRunProvider } from '@fizz/agent-kit/shared/lib/streamdown-code-run'
import { AcpAgentIcon } from '@fizz/agent-kit/shared/components/AcpAgentIcon'

/** 终端识别出的 CLI agent id → AcpAgentIcon 预设图标 id */
const TERMINAL_AGENT_ICON_PRESETS: Record<string, string> = {
  claude: 'claude_code',
  codex: 'codex',
  codebuddy: 'code_buddy',
  gemini: 'gemini',
  opencode: 'open_code',
  'cursor-agent': 'cursor',
  pi: 'pi'
}

export function ConversationTab({
  tabKey,
  conversationId,
  active = true
}: {
  /** 这颗标签的 key（主区域标签身份，终生不变；见文件头「两个 key」） */
  tabKey: string
  /** 这颗标签指向的会话；`null` = 还是「新对话」草稿 */
  conversationId: string | null
  /**
   * 这个标签是不是它所在组**当前显示的那一个**（`PanelContentLayer` 的 `owner.active`）。
   *
   * 标签内容一律常挂载，非活动标签只是 `hidden` 藏在原地 —— 所以「是不是这个面板在屏幕上」
   * 不能只看侧栏停在哪个标签。缺省 `true`：单独渲染这个标签时
   * 按「正被看着」处理。
   */
  active?: boolean
}) {
  // 订阅语言：顶栏 / 侧栏标签 / 确认框的文案都在渲染期用 `t()` 现算
  const tr = useT()
  const language = useLanguage()
  const ctx = useConversationPanelContext()
  const {
    terminalShells,
    defaultTerminalShellId,
    handleTerminalReady,
    runQuickCommand,
    setQuickManageOpen,
    patchPanelOf,
    showSideTabOf,
    openPluginSideTabOf,
    openBrowserTabOf,
    toggleSideTabOf,
    closeSideTabOf,
    collapseSidePanelOf,
    toggleSidePanelOf,
    reorderSideTabOf,
    openTerminalTabOf,
    toggleTerminalPanelOf
  } = ctx

  /** 只看这一个会话的数据（不挂副作用，见文件头） */
  const app = useAgentAppView(conversationId, tabKey, active)
  // 直接连到本标签的输入框，不按全局焦点找会话；草稿 → 会话时手柄仍属于同一标签。
  const composerRef = useRef<ComposerHandle | null>(null)
  const [services, setServices] = useState<string[]>([])
  const isMobile = useIsMobile()
  const [sideTabReloads, setSideTabReloads] = useState<Record<string, number>>({})
  const reloadSideTab = (key: string): void => {
    setSideTabReloads((current) => ({ ...current, [key]: (current[key] ?? 0) + 1 }))
  }

  /**
   * 接上**别的端**（远程 web / 另一个窗口）在这个会话上发起的一轮。
   *
   * 这是本标签**自己的**副作用，不是全局副作用 —— 所以放在这里而不是 `useAgentApp`：
   * 判据是「**这一个**会话在服务端跑着、而本连接没有它的流」。消息正文与流式输出
   * 是按会话订阅的 SSE，只有发起那一轮的连接订着它，别的端不主动接就只看得到侧栏转圈。
   */
  useAttachRemoteRun(conversationId)

  /**
   * 这个标签的面板现场挂在哪颗标签下：就是它自己的 key（见文件头「两个 key」）。
   *
   * ⚠️ 别再从 `conversationId` / `ctx.sessionKey` 推：前者在草稿 → 会话那一刻会变
   * （右侧面板整块卸载、PTY 被 kill）；后者是「**当前**会话的」，多标签下不是这个标签的属性
   * （表现为「新对话的面板跟着其他会话走」）。
   */
  const key = tabKey

  /**
   * 守卫：关闭 / 刷新这个标签之前先问一句。
   *
   * - `beforeClose`：会话正在跑 → **三选一**（仅关闭标签 / 取消 / 停止并关闭），
   *   只有选「停止并关闭」才先停这一条会话。
   * - 会话终端刷新时只解绑，重挂后用原有终端 ID 接回。
   *
   * ⚠️ 「是否在跑」「停会话」「终端条数」都走 ref：登记只随标签变（标签常挂载，每次流式
   * 状态变化 / 面板变更都重登记没有意义，还会在弹窗 await 期间把守卫换掉）。判「在跑」用
   * `runningConversations`（**后台会话也算**），不是 `app.streaming`（那只反映当前标签这条）。
   */
  const confirm = useConfirm()
  /**
   * 关闭时是**三选一**（`useChoose`）：仅关闭标签 / 取消 / 停止并关闭。
   *
   * 「仅关闭标签」不停这一轮 —— run 在服务端，断连不等于取消，标签只是它的一个视图；
   * 关掉后侧栏那颗转圈还在（`runningConversations`），点开就接回直播
   * （`loadConversation` + `useAttachRemoteRun`）。硬塞进二选一的话，用户想「关掉标签
   * 但别停我跑了十分钟的活」时只能放弃关闭。
   */
  const choose = useChoose()
  const guardRef = useRef({ stop: app.stopConversation, terminals: 0 })
  guardRef.current.stop = app.stopConversation
  useEffect(() => {
    return registerTabCloseGuard(tabKey, {
      beforeClose: async () => {
        const id = conversationId
        if (!id || !useAgentStore.getState().runningConversations[id]) return 'close'
        const terminals = guardRef.current.terminals
        const decision = await choose({
          title: tr('这个对话正在生成回复'),
          description:
            terminals > 0
              ? tr(
                  '仅关闭标签后，这一轮和 {count} 条终端会在后台继续运行。',
                  { count: terminals }
                )
              : tr('「仅关闭标签」时这一轮会在后台继续，随时点左侧那条会话就能回来。'),
          cancelValue: 'cancel',
          actions: [
            { value: 'close', label: tr('仅关闭标签'), variant: 'outline' },
            { value: 'cancel', label: tr('取消'), variant: 'ghost' },
            { value: 'stop', label: tr('停止并关闭'), variant: 'destructive' }
          ]
        })
        if (decision === 'cancel') return 'cancel'
        if (decision === 'stop') {
          await guardRef.current.stop(id)
          return 'close'
        }
        // 仅关闭标签：给一句回执，否则用户会以为这一轮被一起停掉了
        toast(tr('标签已关闭，这一轮仍在后台继续：点左侧那条会话可以回来'))
        return 'close'
      },
      beforeReload: async () => {
        const terminals = guardRef.current.terminals
        if (conversationId || terminals === 0) return 'reload'
        const ok = await confirm({
          title: tr('刷新这个对话？'),
          description: tr('这个标签右侧面板里挂着的 {count} 条终端会一起重开，里面正在运行的进程会一起结束。', { count: terminals }),
          confirmLabel: tr('刷新标签'),
          destructive: true
        })
        return ok ? 'reload' : 'cancel'
      }
    })
  }, [tabKey, conversationId, confirm, choose, tr])

  /** 面板容器的实测宽度（算面板默认宽度与拖拽上限） */
  const [contentRef, contentWidth] = useContainerWidth()
  const panel = useConversationPanelSession(key)
  const sideTab = panel?.sideTab ?? null
  /**
   * 浏览器：一个会话共用一条浏览器连接（所有浏览器侧栏标签共用同一份 WS 状态）。
   * 只有存在浏览器标签时才连接 —— 没开浏览器面板的会话不订阅 WS、也不拉起浏览器。
   * `browserVisible` 决定连上时是否自动启动：浏览器面板正被看着才自动拉起，后台标签只订阅。
   */
  const browserTabs = panel?.browserTabs ?? []
  const browserSessionId = conversationId ?? key
  const browserVisible = active && sideTab !== null && isBrowserTabKey(sideTab)
  const browser = useBrowserSession(browserSessionId, browserTabs.length > 0, browserVisible)
  const pendingNewBrowserTabFocus = useRef(false)
  const pendingNewBrowserTabTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(
    () => () => {
      clearTimeout(pendingNewBrowserTabTimer.current)
    },
    []
  )
  /** 引擎页面清单是浏览器标签的真源：页面增减 / 标题变化时对账到侧栏标签 */
  const engineTabs = browser.state?.tabs
  const engineTabsKey =
    engineTabs?.map((tab) => `${tab.id}\u0000${tab.title}\u0000${tab.url}`).join('\u0001') ?? ''
  const engineActiveTab = browser.state?.activeTab
  const previousEngineActiveTab = useRef<{ session: string; tab: number | undefined }>({
    session: '',
    tab: undefined
  })
  useEffect(() => {
    if (!engineTabs) return
    const previous = previousEngineActiveTab.current
    const sessionChanged = previous.session !== browserSessionId
    const followActive =
      !sessionChanged && previous.tab !== undefined && previous.tab !== engineActiveTab
    previousEngineActiveTab.current = { session: browserSessionId, tab: engineActiveTab }
    patchPanelOf(key, (base) => {
      const before = new Set(base.browserTabs.map((tab) => tab.id))
      const next = syncBrowserTabs(base, engineTabs, {
        activeTab: engineActiveTab,
        focusNew: pendingNewBrowserTabFocus.current,
        followActive
      })
      if (next === base) return null
      if (
        pendingNewBrowserTabFocus.current &&
        next.browserTabs.some((tab) => !before.has(tab.id))
      ) {
        pendingNewBrowserTabFocus.current = false
        clearTimeout(pendingNewBrowserTabTimer.current)
      }
      return next
    })
    // 只在引擎页面清单 / 活动页变化时对账；state 里的 loading / busy 等高频变化不触发
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engineTabsKey, engineActiveTab, browserSessionId, key, patchPanelOf])
  /** 浏览器会话关闭 / 停止：清掉所有已绑定引擎页面的侧栏标签（占位标签留着显示原因） */
  const browserClosed = browser.closed
  useEffect(() => {
    if (!browserClosed) return
    patchPanelOf(key, (base) =>
      base.browserTabs.some((tab) => tab.engineTabId !== null) ? closeAllBrowserTabs(base) : null
    )
  }, [browserClosed, key, patchPanelOf])
  /** 草稿会话的临时浏览器数据：关闭最后一个浏览器标签 / 关闭标签 / 转正式会话时清掉 */
  const browserStarted = browser.started
  const draftStartedRef = useRef(false)
  const draftCleanupIdRef = useRef<string | null>(null)
  const wasDraftRef = useRef(false)
  useEffect(() => {
    if (!conversationId) {
      wasDraftRef.current = true
      draftCleanupIdRef.current = key
      if (browserStarted) draftStartedRef.current = true
      return
    }
    if (wasDraftRef.current && draftCleanupIdRef.current && draftStartedRef.current) {
      const api = useAgentStore.getState().getApi()
      void api?.clearConversationBrowserData(draftCleanupIdRef.current).catch(() => undefined)
      patchPanelOf(key, (base) => resetBrowserTabsForNewSession(base))
    }
    wasDraftRef.current = false
    draftStartedRef.current = false
    draftCleanupIdRef.current = null
  }, [conversationId, key, browserStarted, patchPanelOf])
  useEffect(
    () => () => {
      if (!wasDraftRef.current || !draftCleanupIdRef.current || !draftStartedRef.current) return
      const api = useAgentStore.getState().getApi()
      void api?.clearConversationBrowserData(draftCleanupIdRef.current).catch(() => undefined)
    },
    []
  )
  const previousBrowserTabCount = useRef(0)
  useEffect(() => {
    const count = browserTabs.length
    if (
      !conversationId &&
      wasDraftRef.current &&
      previousBrowserTabCount.current > 0 &&
      count === 0 &&
      draftStartedRef.current
    ) {
      const id = draftCleanupIdRef.current
      draftStartedRef.current = false
      if (id) {
        const api = useAgentStore.getState().getApi()
        void api?.clearConversationBrowserData(id).catch(() => undefined)
      }
    }
    previousBrowserTabCount.current = count
  }, [conversationId, browserTabs.length])
  /**
   * 「侧栏停在源代码管理这一页」**且**「这个会话标签正被看着」。
   *
   * ⚠️ 那个 `active` 不能省：标签内容一律常挂载，切走的会话只是被 `hidden` 藏起来，
   * 它的面板照样在渲染、照样挂 window 键盘监听。少了 `active`，切过别的会话之后按推送
   * 快捷键会同时打到后台那几个面板上（它们服务的是别的工作区，可能根本不是仓库），
   * 表现出来就是「当前仓库明明有远端，却弹出『管理远端』」。
   */
  /** 刷新守卫读的「面板里挂着几条终端」（见上面守卫的注释）—— 每次渲染刷一次 ref */
  guardRef.current.terminals = panel?.terminals.length ?? 0

  /**
   * 这个标签所属的工作区：按**会话自己的** `workspaceId` 取，而不是全局的
   * `activeWorkspaceId` —— 分屏下两个标签可能来自不同工作区。
   */
  const conversation = conversationId
    ? app.conversations.find((c) => c.id === conversationId)
    : undefined
  const workspaceId = conversation?.workspaceId ?? app.activeWorkspaceId ?? ''
  const quickSnapshot = ctx.quickSnapshots[workspaceId] ?? null
  const workspace = app.workspaces.find((w) => w.id === workspaceId)
  const canRestore = !!conversation && !!workspace && !!app.api
  const terminalSessions = useStateSnapshot<TerminalSessionSummary[]>('terminalSessions')
  const terminalAgents = useStateSnapshot<TerminalAgentStatus[]>('terminalAgents') ?? []
  const cliAgentsSnapshot = useStateSnapshot<CliAgentCatalogEntry[]>('cliAgents')
  const cliAgents = cliAgentsSnapshot ?? []
  const terminalIds = conversationId
    ? (terminalSessions ?? [])
        .filter((t) => t.kind === 'conversation' && t.ownerId === conversationId)
        .map((t) => t.id)
        .join(',')
    : ''
  /** 已经做过一次终端清单恢复的现场（`key:conversationId`）；之后新增的 CLI agent 终端才自动切过去 */
  const restoredTerminalScopeRef = useRef<string | null>(null)
  useEffect(() => {
    if (!conversationId || !canRestore || active === false) return
    let generation = 0
    const load = () => {
      const request = ++generation
      void useAgentStore.getState().getApi()?.listConversationTerminals(conversationId).then(tabs => {
        if (request !== generation) return
        const scope = `${key}:${conversationId}`
        const initialRestore = restoredTerminalScopeRef.current !== scope
        restoredTerminalScopeRef.current = scope
        // 首次恢复不抢焦点（刷新后侧栏该停在原处）；后续主 Agent 拉起 CLI Agent 新补进来的终端自动切过去
        patchPanelOf(key, base => restoreTerminals(base, tabs, { focusAgentTerminals: !initialRestore }))
      }).catch(error => {
        if (request === generation) console.warn('恢复会话终端失败', error)
      })
    }
    load()
    window.addEventListener('online', load)
    return () => { generation++; window.removeEventListener('online', load) }
  }, [conversationId, canRestore, active, key, patchPanelOf, terminalIds])
  /**
   * 工作区名；找不到 workspace 行只可能是清单还没拉回来，给个中性名字顶着。
   */
  const workspaceName = workspace?.name ?? tr('工作区')
  /**
   * 顶栏上的会话名：**只在单标签端显示**（多标签端见文件头 —— 标签条上已经有名字了）。
   *
   * 标题还没生成（新会话 / 草稿标签）或还没有会话时回退到工作区名，别留一条空标题。
   * 「开始新对话」页固定叫「新对话」：工作区归属由输入框下方那一行表达（还能直接改）。
   */
  const headerTitle = !conversationId
    ? tr('新对话')
    : conversation?.title?.trim()
      ? conversationTitle(conversation.title)
      : workspaceName

  /** 「任务」这类虚拟工作区（path 为空）没有目录概念：终端 / 文件 / 快捷功能全部隐藏 */
  const hasDirectory = !!workspace?.path
  /**
   * 远端工作区：文件面板走 SFTP（列 / 读写 / 上传 / 打包下载 / 媒体），终端走 SSH 通道，
   * 源码管理由服务端把 git 命令发到远端主机上跑（见 `gitExecFor`）—— 三者入口照常给。
   * 只剩**浏览器画面**仍按本机预览通道工作，远端下不露头。
   */
  const isRemote = !!workspace?.remote
  /**
   * 对话里命令类代码块的「运行」按钮：复用工作区快捷功能的执行通道（在工作区目录里
   * 新开一条终端跑命令，不占用已有终端）。远端工作区开的不是本地 PTY、写不进命令，
   * 与快捷功能一致地不提供入口。
   */
  const runCodeCommand = useCallback(
    (command: string) => runQuickCommand(command, key, workspaceId),
    [runQuickCommand, key, workspaceId]
  )
  /** 面板里已挂出的终端条数：顶栏终端按钮右上角挂个徽标（0 条不挂） */
  const terminalCount = panel?.terminals.length ?? 0

  /**
   * 是不是容器型项目：**只有这类项目才有预览按钮、才有「容器终端」菜单项**。
   *
   * 判据只看「工作区上有没有 `container` 配置」（有没有配预览端口由面板自己说，
   * 别让按钮在 `containerProjects` 快照到达前忽隐忽现）。
   */
  const containerPreview = workspace?.container !== undefined

  /** 面板里已挂出的浏览器标签条数 */
  const browserCount = browserTabs.length
  /** 终端 / 浏览器之外的已挂出面板数（文件 / Git / 预览） */
  const mountedPanelCount =
    (panel?.filesMounted ? 1 : 0) +
    (panel?.gitMounted ? 1 : 0) +
    (panel?.pluginTabs?.length ?? 0) +
    (panel?.previewMounted && containerPreview ? 1 : 0)
  const pluginSurfaces = usePluginSurfaces(app)
  const pluginSideSurfaces = useMemo(
    () => pluginSurfaces.filter((s) => s.placement === 'sidePanel'),
    [pluginSurfaces]
  )

  /**
   * 列表加载窗口（与 Sidebar / ChatPanel 同一判据）：刷新后工作区列表没落地之前，
   * 「未选择工作区」这个结论**不成立** —— 顶栏标题先上骨架屏，别闪占位文案。
   */
  const listsLoading = !app.conversationsLoaded && !app.error

  /**
   * 「选择终端」菜单里打勾的那一项：**上次用过并被记住的 shell**（`terminalShellId`）；
   * 它不在探测列表里（没装 / 卸了）就退回服务端给的 defaultId。
   * 工作区设置里那个显式的「默认终端」已移除 —— 现在点菜单里的某个 shell 就顺手记住，
   * 下次开终端直接用它。
   */
  const checkedShellId =
    terminalShells && defaultTerminalShellId && terminalShells.shells.some((s) => s.id === defaultTerminalShellId)
      ? defaultTerminalShellId
      : (terminalShells?.defaultId ?? null)

  /**
   * 正看着的侧栏标签是不是「容器终端」：菜单里给容器项打勾。
   * 与本地 shell 那组的勾语义不同 —— 那边勾的是「默认 shell」，容器项只有一个，
   * 勾表示「你正在看的就是它」。
   */
  const activeTerminalIsContainer =
    isTerminalTabKey(sideTab) &&
    !!panel?.terminals.find((t) => terminalTabKey(t.id) === sideTab)?.containerWorkspaceId

  /**
   * 面板里要挂的标签：**挂出来的才算**（顺序按打开先后，见 `orderTabs`）。
   * 终端的「挂出」以它在 `terminals` 里为准（一旦挂出，PTY 就常驻，收起面板不掐它）。
   */
  const tabKeys = useMemo(() => {
    const mounted = [
      ...(panel?.terminals ?? []).map((t) => terminalTabKey(t.id)),
      ...(panel?.filesMounted ? ['files'] : []),
      ...(panel?.gitMounted ? ['git'] : []),
      ...(panel?.browserTabs ?? []).map((t) => browserTabKey(t.id)),
      ...(panel?.pluginTabs ?? []).map((t) => pluginSideTabKey(t.id)),
      // 预览只在容器型项目下挂得出来：项目从容器改成普通 / 被删掉时，别把这条标签
      // 恢复成一个点开只有「这个项目已经不存在」的壳
      ...(panel?.previewMounted && containerPreview ? ['preview'] : [])
    ]
    return panel ? orderTabs(panel, mounted) : mounted
  }, [panel, containerPreview])

  const tabs: SidePanelTab[] = tabKeys.map((tabKey) => {
    if (isTerminalTabKey(tabKey) && panel) {
      // tabKey 就是从 panel.terminals 拼出来的，必然找得到
      const tab = panel.terminals.find((t) => terminalTabKey(t.id) === tabKey)!
      const isContainerTerminal = !!tab.containerWorkspaceId
      /**
       * 远端工作区：侧栏终端走 SSH 主机那条通道，`tab.cwd` 是远端 POSIX 目录。
       * 此时不再传 `workspaceId`（SSH 终端的命令历史是全局一份，不挂项目）。
       */
      const sshHostId = tab.sshHostId ?? workspace?.remote?.hostId
      const rawAgentStatus = terminalAgents.find((status) => status.terminalId === tab.id)
      // agent 退出回到 shell 后状态保留但 active=false：标签要回退成普通终端名，不能一直挂着 Codex CLI
      const agentStatus = rawAgentStatus && rawAgentStatus.active !== false ? rawAgentStatus : undefined
      /**
       * 状态快照可能比标签晚到（或服务端状态缺失）：终端标签创建时已经记了 `agentId`，
       * 这时直接按目录补出显示名，别在多终端场景退化成「终端 N」。
       * 已明确退出（active=false）的仍回退成普通终端名。
       */
      const agentName =
        agentStatus?.agentName ??
        (!rawAgentStatus && tab.agentId
          ? cliAgents.find((agent) => agent.id === tab.agentId)?.name ?? tab.agentId
          : undefined)
      const agentStateText = agentStatus
        ? agentStatus.state === 'working'
          ? tr('工作中')
          : agentStatus.state === 'waiting'
            ? tr('等待中')
            : agentStatus.state === 'done'
              ? tr('已完成')
              : agentStatus.state === 'error'
                ? tr('出错')
                : tr('空闲')
        : undefined
      const agentDotClass = agentStatus
        ? agentStatus.state === 'working'
          ? 'bg-amber-500'
          : agentStatus.state === 'waiting'
            ? 'bg-blue-500'
            : agentStatus.state === 'error'
              ? 'bg-red-500'
              : agentStatus.state === 'done'
                ? 'bg-green-500'
                : 'bg-muted-foreground'
        : ''
      const baseLabel =
        panel.terminals.length > 1
          ? tr('终端 {index}', { index: panel.terminals.indexOf(tab) + 1 })
          : tr('终端')
      const label = agentName
        ? `${agentName}${agentStateText ? ` · ${agentStateText}` : ''}`
        : baseLabel
      const baseTitle = agentName
        ? `${tr('终端 · {cwd}', { cwd: tab.cwd })} · ${agentName}${agentStateText ? ` · ${agentStateText}` : ''}`
        : isContainerTerminal ? tr('终端 · 容器内') : tr('终端 · {cwd}', { cwd: tab.cwd })
      // 已识别的 agent 显示自己的品牌图标（状态快照未到时先用标签自带的 agentId）；退出回 shell 后回退终端图标
      const agentIconId = agentStatus?.agentId ?? (!rawAgentStatus ? tab.agentId : undefined)
      return {
        key: tabKey,
        label,
        title: baseTitle,
        icon: agentIconId ? (
          <span className="relative inline-flex">
            <AcpAgentIcon
              presetId={TERMINAL_AGENT_ICON_PRESETS[agentIconId]}
              command={agentIconId}
              className="size-4"
            />
            {agentStatus && (
              <span
                className={`absolute -right-0.5 -top-0.5 size-1.5 rounded-full ${agentDotClass}`}
              />
            )}
          </span>
        ) : isContainerTerminal ? (
          <Box className="size-4" />
        ) : (
          <SquareTerminal className="size-4" />
        ),
        content: (
          <TerminalPanel
            key={tab.id}
            persistent={{
              terminalId: tab.id,
              conversationId,
              workspaceId,
              resume: tab.resume,
              ...(tab.agentId ? { agentId: tab.agentId } : {})
            }}
            cwd={tab.cwd}
            // 停用时不抢焦点（否则切回来会直接抢走输入焦点）
            visible={sideTab === tabKey}
            shellId={sshHostId ? undefined : tab.shellId}
            // 容器终端不带宿主项目的命令历史（与主区域容器工作台一致）
            workspaceId={isContainerTerminal || sshHostId ? undefined : workspaceId || undefined}
            sshHostId={sshHostId}
            containerWorkspaceId={sshHostId ? undefined : tab.containerWorkspaceId}
            containerShell={sshHostId ? undefined : tab.containerShell}
            onReady={(proc) => handleTerminalReady(tab.id, proc)}
            onOutput={sshHostId || isContainerTerminal ? undefined : output => {
              const urls = serviceUrls(output)
              if (urls.length) setServices(old => urls.every(url => old.includes(url)) ? old : [...new Set([...urls, ...old])].slice(0, 12))
            }}
          />
        ),
        onClose: async () => {
          if (conversationId && app.api) {
            try { await app.api.closeConversationTerminal(conversationId, tab.id, true) }
            catch (error) { toast.error(String(error)); return }
          }
          closeSideTabOf(key, tabKey)
        },
        onReload: () => reloadSideTab(tabKey),
        reloadMode: 'remount'
      }
    }
    if (isPluginSideTabKey(tabKey)) {
      const entry = panel?.pluginTabs?.find((t) => pluginSideTabKey(t.id) === tabKey)
      if (entry) {
        const surface = pluginSurfaces.find(
          (s) => s.pluginId === entry.pluginId && s.id === entry.surfaceId
        )
        const iconUrl = entry.icon || surface?.icon || surface?.pluginIcon
        return {
          key: tabKey,
          label: entry.label,
          title: entry.title ?? entry.label,
          icon: iconUrl ? (
            <img src={iconUrl} alt="" className="size-4 shrink-0 object-contain" />
          ) : (
            <Puzzle className="size-4" />
          ),
          content: (
            // 不传 tabKey：它是主区域标签的身份（主区域关闭守卫 / 移动端视图栈都认它）。
            // SidePanel 标签的销毁由 SidePanel 卸载驱动，标题经 onTitleChange 回写现场。
            <PluginClientSurface
              app={app}
              pluginId={entry.pluginId}
              kind="view"
              id={entry.surfaceId}
              hostPanelKey={key}
              onTitleChange={(label) =>
                patchPanelOf(key, (base) => renamePluginSideTab(base, tabKey, label))
              }
              {...(entry.params ? { params: entry.params } : {})}
              {...(surface?.clientRev ? { clientRev: surface.clientRev } : {})}
              className="min-h-0 flex-1"
            />
          ),
          onClose: () => closeSideTabOf(key, tabKey)
        }
      }
    }
    if (tabKey === 'files') {
      return {
        key: tabKey,
        label: tr('文件'),
        title: tr('工作区文件 · {name}', { name: workspaceName }),
        icon: <Files className="size-4" />,
        content: (
          <FilesPanel
            app={app}
            workspaceId={workspaceId}
            panelKey={key}
            visible={active && sideTab === 'files'}
            reloadNonce={sideTabReloads[tabKey] ?? 0}
            onInsertFile={(path, kind) => {
              if (isMobile) collapseSidePanelOf(key)
              requestAnimationFrame(() => composerRef.current?.insertMention(path, kind))
            }}
            onInsertSnippet={(snippet: EditorSnippet) => {
              if (isMobile) collapseSidePanelOf(key)
              requestAnimationFrame(() => composerRef.current?.insertSnippet(snippet))
            }}
            // 容器型项目暂不提供（容器内终端固定在 /workspace）；虚拟工作区没有目录也开不了
            onOpenInTerminal={
              workspace?.container || !workspace?.path
                ? undefined
                : (dir) => {
                    if (!openTerminalTabOf(key, undefined, undefined, undefined, { cwd: dir })) {
                      toast.error(tr('这个工作区没有可用的目录，打不开终端'))
                    }
                  }
            }
          />
        ),
        onClose: () => closeSideTabOf(key, tabKey),
        onReload: () => reloadSideTab(tabKey),
        reloadMode: 'signal'
      }
    }
    // git 侧栏始终可开：不是仓库时面板里有「初始化仓库」，刷新恢复时工作区也可能还没就绪。
    if (tabKey === 'git') {
      return {
        key: tabKey,
        label: tr('源码管理'),
        title: tr('源码管理 · {name}', { name: workspaceName }),
        icon: <GitBranch className="size-4" />,
        content: (
          <GitPanel
            app={app}
            workspaceId={workspaceId}
            visible={active && sideTab === 'git'}
            reloadNonce={sideTabReloads[tabKey] ?? 0}
            tabKey={key}
            onChanges={(info) =>
              patchPanelOf(key, (base) => ({
                ...base,
                gitChanges: info,
                gitBranch: info?.branch ?? null
              }))
            }
            onInsertSnippet={(snippet: EditorSnippet) => {
              if (isMobile) collapseSidePanelOf(key)
              requestAnimationFrame(() => composerRef.current?.insertSnippet(snippet))
            }}
          />
        ),
        onClose: () => closeSideTabOf(key, tabKey),
        onReload: () => reloadSideTab(tabKey),
        reloadMode: 'signal'
      }
    }
    if (isBrowserTabKey(tabKey) && panel) {
      const browserTab = panel.browserTabs.find((t) => browserTabKey(t.id) === tabKey)
      if (!browserTab) {
        return {
          key: tabKey,
          label: tr('未知标签'),
          title: tabKey,
          icon: null,
          content: null,
          onClose: () => closeSideTabOf(key, tabKey)
        }
      }
      const label =
        browserTab.title.trim() ||
        (!browserTab.url || browserTab.url === 'about:blank' ? tr('新标签页') : browserTab.url)
      return {
        key: tabKey,
        label,
        title: browserTab.url || tr('浏览器'),
        icon: <Globe className="size-4" />,
        content: (
          <BrowserPane
            key={browserTab.id}
            conversationId={conversationId ?? key}
            engineTabId={browserTab.engineTabId}
            browser={browser}
            visible={active && sideTab === tabKey}
            services={services}
            workspaceId={workspaceId}
            onInsert={() => { if (isMobile) collapseSidePanelOf(key) }}
            onNewTab={() => {
              pendingNewBrowserTabFocus.current = true
              clearTimeout(pendingNewBrowserTabTimer.current)
              pendingNewBrowserTabTimer.current = setTimeout(() => {
                pendingNewBrowserTabFocus.current = false
              }, 2500)
            }}
            sendToAI={conversationId ? (text, started) => app.send(text, undefined, started) : undefined}
            toolsEnabled={app.browserSettings.enabled && !workspace?.remote}
            enableTools={workspace?.remote ? undefined : () => app.saveBrowserSettings({ enabled: true })}
            composerRef={composerRef}
            reloadNonce={sideTabReloads[tabKey] ?? 0}
          />
        ),
        onClose: async () => {
          const last = (panel.browserTabs?.length ?? 0) <= 1
          const target = browserTab.engineTabId ?? browser.state?.tabs[0]?.id ?? null
          if (target !== null && browser.state) {
            if (last) await browser.request(target, { op: 'stop' })
            else if (browserTab.engineTabId !== null)
              await browser.request(browserTab.engineTabId, {
                op: 'tab',
                action: 'close',
                id: browserTab.engineTabId
              })
          }
          patchPanelOf(key, (base) => closePanelTab(base, tabKey))
        },
        onReload: () => reloadSideTab(tabKey),
        reloadMode: 'signal'
      }
    }
    if (tabKey === 'preview' && workspaceId) {
      return {
        key: tabKey,
        label: tr('预览'),
        title: tr('预览 · {name}', { name: workspaceName }),
        icon: <MonitorPlay className="size-4" />,
        // 桌面端是 `<webview>`（不受 X-Frame-Options 限制），其余宿主退回 iframe
        content: <PreviewPane workspaceId={workspaceId} />,
        onClose: () => closeSideTabOf(key, tabKey)
      }
    }
    return {
      key: tabKey,
      label: tr('未知标签'),
      title: tabKey,
      icon: null,
      content: null,
      onClose: () => closeSideTabOf(key, tabKey)
    }
  })

  for (const tab of tabs) {
    tab.reloadNonce = sideTabReloads[tab.key] ?? 0
    if (!tab.reloadMode) tab.reloadMode = 'remount'
    if (!tab.onReload) tab.onReload = () => reloadSideTab(tab.key)
  }

  const closeSideTabs = async (keys: string[]): Promise<void> => {
    for (const targetKey of keys) {
      const target = tabs.find((tab) => tab.key === targetKey)
      await target?.onClose?.()
    }
  }

  /**
   * 面板级快捷键「关闭侧栏标签」（默认 Ctrl / ⌘ + Alt + W，设置 → 快捷键里可改）。
   *
   * 关的就是**正看着的那一颗**，并且走的正是它自己的 `onClose` —— 与点标签行尾那颗 ×
   * 完全等价：终端会被 kill；文件面板内未保存的标签由面板自己的关闭守卫确认。
   *
   * 与 `PanelView` 的「关闭当前标签」同一套机制（`PANEL_SCOPED_SHORTCUT_ACTIONS`：全局
   * 分发器放行、由面板自己在可见时挂 window 监听），区别是要自己多判两件事：
   * - **只有焦点组里正显示的那颗对话标签响应**（`activeTabKey() === tabKey`）：分屏下别的
   *   标签也各自挂着面板，不判的话一次按键会把所有面板的标签一起关掉；
   * - 侧栏收起 / 没有标签时什么都不做，也**不吞按键**（面板没开就不该占用这组键）。
   */
  const activeSideTabCloseRef = useRef<(() => void) | null>(null)
  activeSideTabCloseRef.current = sideTab
    ? (tabs.find((tab) => tab.key === sideTab)?.onClose ?? null)
    : null
  const shortcuts = useShortcuts()
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.isComposing || e.repeat) return
      if (isShortcutRecording()) return
      const hit = findShortcutByEvent(shortcuts, e)
      if (!hit || hit.action !== 'close-side-tab') return
      if (activeTabKey() !== tabKey) return
      const close = activeSideTabCloseRef.current
      if (!close) return
      e.preventDefault()
      e.stopPropagation()
      close()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [shortcuts, tabKey])

  /**
   * 快捷功能的系统能力。`openExternal` 直接用 web-host 的实现；`openPath` 没有实现
   * （浏览器碰不到本机文件系统），保留一条明确的错误而不是删掉这个动作。
   */
  const openPath = useCallback(
    async (path: string): Promise<{ ok: boolean; error?: string }> => ({
      ok: false,
      error: tr('浏览器里打不开本机路径：{path}（这个动作需要在宿主机上执行）', { path })
    }),
    [tr]
  )

  /**
   * 多标签端 = 主区域有标签条（会话名在那儿）；手机壳是单标签模式，**没有标签条**，
   * 名字只能靠顶栏。渲染期现取（模块级开关由手机壳在启动时设好，不需要订阅）。
   */
  const tabStrip = hasPanelTabStrip()
  /**
   * 手机壳的顶栏槽位（见 `mobile-conversation-header` 的文件头）：
   * 有槽位、且这颗标签正显示时，把**标题** portal 进顶栏（紧挨菜单按钮右侧）。
   * 非活动标签（单标签模式下的隐藏标签）不能进槽位，否则顶栏会显示另一条会话的标题。
   */
  const mobileHeaderSlot = useMobileConversationHeaderSlot()
  const titleInHeaderBar = !tabStrip && active && mobileHeaderSlot !== null
  /** 标题与操作入口已经有别处显示（标签条 / 手机顶栏）：这里不用再渲染 ViewHeader */
  const headerElsewhere = tabStrip || titleInHeaderBar
  const titleNode = listsLoading ? <Skeleton className="h-5 w-36" /> : headerTitle
  const titleHint =
    conversationId && workspace ? `${workspaceName}（${workspace.path}）` : undefined

  /**
   * 面板操作菜单（快捷功能 / 终端 / 浏览器 / 预览 / 面板开关）：登记给壳层，由标签条右端
   * （手机壳是顶栏）那颗唯一的入口展开。数组必须引用稳定 —— 流式输出期间本组件每帧
   * 都会重渲染，每次换新数组会让标签条跟着每一帧重渲染（见 `panel-actions.ts`）。
   */
  const quickActions = useMemo(
    () => quickSnapshot?.config.quickActions ?? [],
    [quickSnapshot]
  )
  const panelActions = useMemo<PanelActionItem[]>(() => {
    const items: PanelActionItem[] = []
    if (!hasDirectory) return items

    // 快捷功能（二级菜单）：一级只占一行「快捷功能」；二级上方是已添加的快捷操作、
    // 底部是「管理快捷功能…」（0 条时也保留管理入口，它是这个功能唯一的入口）
    if (!isRemote) {
      const quickItems: PanelActionItem[] = quickActions.map((action) => {
        const Icon = QUICK_ACTION_ICONS[action.kind]
        return {
          id: `quick:${action.id}`,
          label: action.label,
          hint: action.description,
          icon: <Icon />,
          onSelect: () => {
            void runQuickAction(action, {
              workspacePath: workspace!.path,
              runCommand: (command) => runQuickCommand(command, key, workspaceId),
              openExternal,
              openPath
            }).then((error) => {
              if (error) toast.error(tr('「{name}」执行失败：{error}', { name: action.label, error }))
            })
          }
        }
      })
      if (quickItems.length === 0) {
        quickItems.push({
          id: 'quick:none',
          label: tr('还没有快捷功能'),
          disabled: true,
          onSelect: () => undefined
        })
      }
      quickItems.push({ kind: 'separator', id: 'sep:quick-manage' })
      quickItems.push({
        id: 'quick:manage',
        label: tr('管理快捷功能…'),
        icon: <Settings2 />,
        onSelect: () => setQuickManageOpen(true)
      })
      items.push({
        id: 'quick',
        label: tr('快捷功能'),
        icon: <Zap />,
        trailing:
          quickActions.length > 0 ? (
            <span className="text-xs tabular-nums">{quickActions.length}</span>
          ) : undefined,
        children: quickItems
      })
    }

    // 终端开关（右侧徽标 = 面板里已挂出的终端条数）
    // 文案始终以「终端」为主语：正看着终端时点它仍然是收起（`toggleTerminalPanelOf`），
    // 但不再跟着侧栏状态改叫「收起面板」——「收起面板」只留给最尾部那颗面板开关，
    // 否则菜单里会出现两颗同名项（用户以为终端条数丢了）。
    items.push({
      id: 'terminal:toggle',
      label:
        terminalCount > 0
          ? tr('终端（已开 {count} 条）', { count: terminalCount })
          : isRemote
            ? tr('远端终端')
            : tr('终端'),
      icon: <SquareTerminal />,
      badge: terminalCount,
      trailing:
        terminalCount > 0 ? (
          <span className="min-w-4 rounded-full bg-primary px-1 text-center text-[0.625rem] font-medium leading-4 text-primary-foreground tabular-nums">
            {terminalCount}
          </span>
        ) : undefined,
      disabled: !workspaceId,
      onSelect: () => toggleTerminalPanelOf(key)
    })

    // 选择终端（二级菜单，与 Git 分支选择器同款钻入）：紧跟终端开关下方；
    // 远端工作区只有一种终端（SSH 到那台主机），没有可选项
    if (!isRemote) {
      const shells: PanelActionItem[] = []
      if (containerPreview) {
        shells.push({
          id: 'terminal:container',
          label: tr('容器终端'),
          icon: <Box />,
          trailing: activeTerminalIsContainer ? <Check /> : undefined,
          disabled: !workspaceId,
          onSelect: () => {
            if (workspaceId) openTerminalTabOf(key, null, { workspaceId })
          }
        })
      }
      if (terminalShells && terminalShells.shells.length > 0) {
        for (const shell of terminalShells.shells) {
          shells.push({
            id: `terminal:shell:${shell.id}`,
            label: shell.name,
            trailing: shell.id === checkedShellId ? <Check /> : undefined,
            onSelect: () => {
              // 选谁就记住谁：下次（任何会话的）新终端都用它。
              setTerminalShell(shell.id)
              openTerminalTabOf(key, shell.id)
            }
          })
        }
      } else {
        shells.push({
          id: 'terminal:shells-empty',
          label: terminalShells ? tr('没有检测到可选的终端') : tr('正在检测终端…'),
          disabled: true,
          onSelect: () => undefined
        })
      }
      const currentShell = activeTerminalIsContainer
        ? tr('容器终端')
        : terminalShells?.shells.find((shell) => shell.id === checkedShellId)?.name
      // 选择终端紧跟终端开关下方（CLI Agent 排在它后面）
      items.push({
        id: 'terminal:shells',
        label: tr('选择终端'),
        icon: <Terminal />,
        trailing: currentShell ? (
          <span className="max-w-[88px] truncate text-xs">{currentShell}</span>
        ) : undefined,
        children: shells
      })
      if (cliAgentsSnapshot !== undefined) {
        const agentItems: PanelActionItem[] = cliAgents
          .filter((agent) => agent.enabled !== false && agent.installed !== false)
          .map((agent) => ({
            id: `terminal:agent:${agent.id}`,
            label: agent.name,
            hint: agent.description,
            disabled: !workspaceId,
            onSelect: () => {
              if (workspaceId) openTerminalTabOf(key, null, undefined, agent.id)
            }
          }))
        if (agentItems.length) agentItems.push({ kind: 'separator', id: 'sep:cli-manage' })
        agentItems.push({
          id: 'terminal:agents-settings',
          label: tr('管理 CLI 智能体…'),
          icon: <Settings2 />,
          onSelect: () => ctx.openSettingsTab('cli-agents')
        })
        items.push({
          id: 'terminal:agents',
          label: tr('运行 CLI Agent'),
          icon: <Bot />,
          disabled: !workspaceId,
          children: agentItems
        })
      }
    }

    // 文件 / Git 面板入口（与侧栏标签同款行为：正看着就收起，否则挂出并切过去）
    items.push({
      id: 'files',
      label: tr('文件'),
      icon: <Files />,
      disabled: !workspaceId,
      onSelect: () => toggleSideTabOf(key, 'files')
    })
    items.push({
      id: 'git',
      label: tr('源码管理'),
      icon: <GitBranch />,
      disabled: !workspaceId,
      onSelect: () => toggleSideTabOf(key, 'git')
    })
    if (pluginSideSurfaces.length > 0) {
      items.push({
        id: 'plugin-side-panels',
        label: tr('插件视图'),
        icon: <Puzzle />,
        children: pluginSideSurfaces.map((s) => {
          const title = localizePluginText(s.pluginI18n, language, `surface.${s.id}.title`, s.title)
          return {
            id: `plugin-side:${s.pluginId}:${s.id}`,
            label: title,
            ...(s.icon || s.pluginIcon
              ? { icon: <img src={s.icon || s.pluginIcon} alt="" className="size-4 object-contain" /> }
              : {}),
            onSelect: () => {
              openPluginSideTabOf(key, {
                pluginId: s.pluginId,
                surfaceId: s.id,
                label: title,
                ...(s.icon || s.pluginIcon ? { icon: (s.icon || s.pluginIcon) as string } : {})
              })
            }
          }
        })
      })
    }

    if (!isRemote) {
      items.push({
        id: 'browser',
        label: tr('浏览器'),
        icon: <Globe />,
        badge: browserCount,
        trailing:
          browserCount > 0 ? (
            <span className="min-w-4 rounded-full bg-primary px-1 text-center text-[0.625rem] font-medium leading-4 text-primary-foreground tabular-nums">
              {browserCount}
            </span>
          ) : undefined,
        disabled: !workspaceId,
        onSelect: () => openBrowserTabOf(key)
      })
    }
    if (containerPreview) {
      items.push({
        id: 'preview',
        label: sideTab === 'preview' ? tr('收起预览') : tr('预览（容器页面）'),
        icon: <MonitorPlay />,
        disabled: !workspaceId,
        onSelect: () => toggleSideTabOf(key, 'preview')
      })
    }
    // 展开 / 收起面板：固定放最尾部
    if (tabKeys.length > 0) {
      items.push({
        id: 'panel:toggle',
        label: sideTab !== null ? tr('收起面板') : tr('展开面板'),
        icon: sideTab !== null ? <PanelRightClose /> : <PanelRightOpen />,
        badge: mountedPanelCount,
        trailing:
          mountedPanelCount > 0 ? (
            <span className="min-w-4 rounded-full bg-primary px-1 text-center text-[0.625rem] font-medium leading-4 text-primary-foreground tabular-nums">
              {mountedPanelCount}
            </span>
          ) : undefined,
        onSelect: () => toggleSidePanelOf(key)
      })
    }
    return items
  }, [
    activeTerminalIsContainer,
    browserCount,
    checkedShellId,
    cliAgents,
    cliAgentsSnapshot,
    containerPreview,
    hasDirectory,
    isRemote,
    key,
    language,
    mountedPanelCount,
    openBrowserTabOf,
    openPluginSideTabOf,
    pluginSideSurfaces,
    openPath,
    openTerminalTabOf,
    quickActions,
    runQuickCommand,
    setQuickManageOpen,
    sideTab,
    tabKeys.length,
    terminalCount,
    terminalShells,
    toggleSidePanelOf,
    toggleSideTabOf,
    toggleTerminalPanelOf,
    tr,
    workspace?.path,
    workspaceId
  ])
  useRegisterPanelActions(key, panelActions)

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-transparent">
      {/* 仅手机槽位：只放会话标题，不显示项目图标与项目名；桌面与 web 的标题条不变。 */}
      {titleInHeaderBar && mobileHeaderSlot
        ? createPortal(
            <div className="flex min-w-0 flex-1 items-center justify-center px-2" title={titleHint}>
              <h1 className="truncate text-center text-base leading-5 font-medium text-foreground">{titleNode}</h1>
            </div>,
            mobileHeaderSlot
          )
        : null}
      {/* 内容区：左边对话、右边多标签面板 */}
      <div ref={contentRef} className="relative flex min-h-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
          {!headerElsewhere && (
            <ViewHeader
              title={titleNode}
              titleHint={titleHint}
              trailing={<PanelActionsMenu tabKey={key} />}
            />
          )}
          <StreamdownCodeRunProvider
            onRunCommand={hasDirectory && !isRemote ? runCodeCommand : null}
          >
            <ChatPanel app={app} panelKey={key} draftKey={app.chatDraftScope} composerRef={composerRef} active={active} />
          </StreamdownCodeRunProvider>
        </div>
        <SidePanel
          open={sideTab !== null && tabs.length > 0}
          tabs={tabs}
          onCloseKeys={closeSideTabs}
          // 「git」仍是面板现场里的模式选择；SidePanel 只装配一颗稳定的统一文件面板标签。
          activeKey={sideTab}
          // 标签条上点标签只是「切过去」；收起是点正看着的那个顶栏按钮 / 标签条右边的按钮
          onSelect={(k) => showSideTabOf(key, k)}
          onCollapse={() => collapseSidePanelOf(key)}
          // 顺序落在本标签的面板现场（`panel.tabOrder`），拖完只重排、不切焦点
          onReorder={(fromKey, targetKey, at) => reorderSideTabOf(key, fromKey, targetKey, at)}
          containerWidth={contentWidth}
          // 宽度与最大化状态都是**按会话**持久化的偏好（跨刷新要留着），所以作用域是会话 id；
          // 草稿按各自的存档地址隔离，不共用宽度 / 全屏状态。
           scope={app.chatDraftScope}
        />
      </div>
    </div>
  )
}
