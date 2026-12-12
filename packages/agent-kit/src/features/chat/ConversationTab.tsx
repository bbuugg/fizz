"use client";

/**
 * 一个对话标签的内容：工作区工具条（`ViewHeader`）+ 对话面板（`ChatPanel`）+
 * 该会话自己的右侧多标签面板（终端 / 工作区文件 / 源代码管理 / 浏览器）。
 *
 * ## 会话名只显示一次；工具条浮在内容上方
 *
 * 多标签端的**标签条**（`PanelGroupView` 的 `h-9`）本来就用会话名当标签标题，对话页顶栏
 * 再写一遍是同一行字出现两次 —— 所以多标签端把 `ViewHeader` 的 `title` 置空，只留右侧
 * 操作区。手机壳是单标签模式（没有标签条，见 `panel-store` 的 `hasPanelTabStrip`），
 * 名字由手机顶栏那个槽位显示（见下）。
 *
 * 工具条也从「横跨整个内容区」改成**只待在对话列里**：原先它在对话列与右侧面板上方各
 * 占一截，展开面板时面板的标签条被顶下去一截，等于给面板挖掉一条。多标签端把它
 * `absolute` 浮在对话列上方（`ViewHeader` 的 `overlay`：空白区不吃指针，滚轮 / 选中
 * 照常落到下面的消息区），面板因此吃满整个高度；`ChatPanel` 给消息流留了顶部避让。
 * 会话内查找 `ChatFind` 是同一角上的另一层浮层（`z-30`），打开时盖住这排按钮，属于预期。
 *
 * 手机壳没有标签条，顶栏里也没有工具按钮：本组件把**标题**portal 进手机顶栏的具名
 * 槽位（紧挨菜单按钮），工具按钮仍留在正文里、`absolute` 浮在消息面板上方 —— 与 PC
 * 多标签端的浮层是同一套。单标签但**不在手机壳里**（扩展侧栏）没有槽位，标题与按钮
 * 一起留在正常流里的工具条中。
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
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Box,
  Check,
  ChevronDown,
  FileDiff,
  FileText,
  Files,
  GitBranch,
  Globe,
  MonitorPlay,
  PanelRightClose,
  PanelRightOpen,
  SquareTerminal
} from 'lucide-react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@fizz/ui/tooltip'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@fizz/ui/dropdown-menu'
import { Button } from '@fizz/ui/button'
import { Skeleton } from '@fizz/ui/skeleton'
import { ChatPanel } from '@fizz/agent-kit/features/chat/ChatPanel'
import type { ComposerHandle } from '@fizz/agent-kit/features/chat/composer-editor'
import { useIsMobile } from '@fizz/agent-kit/shared/hooks/useIsMobile'
import { MobilePanelMenu } from '@fizz/agent-kit/features/chat/MobilePanelMenu'
import { FilesPanel } from '@fizz/agent-kit/features/files/FilesPanel'
import { FileDocumentTab } from '@fizz/agent-kit/features/files/FileDocumentTab'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import { GitPanel } from '@fizz/agent-kit/features/git/GitPanel'
import {
  diffTabKey,
  fileTabKey,
  isDiffTabKey,
  isFileTabKey
} from '@fizz/agent-kit/shared/lib/panel-session'
import { refreshDiffsChannel } from '@fizz/agent-kit/features/files/file-preview-bridge'
import { SidePanel, useContainerWidth, type SidePanelTab } from '@fizz/agent-kit/features/chat/SidePanel'
import { TerminalPanel } from '@fizz/agent-kit/features/terminal/TerminalPanel'
import { BrowserPane } from '@fizz/agent-kit/features/chat/BrowserPane'
import { PreviewPane } from '@fizz/agent-kit/features/preview/PreviewPane'
import { ViewHeader } from '@fizz/agent-kit/shared/components/view-header'
import { conversationTitle } from '@fizz/agent-kit/shared/lib/conversation-title'
import { WorkspaceQuickActions } from '@fizz/agent-kit/features/projects/WorkspaceQuickActions'
import {
  isTerminalTabKey,
  orderTabs,
  terminalTabKey
} from '@fizz/agent-kit/shared/lib/panel-session'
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
import { setTerminalShell } from '@fizz/agent-kit/shared/lib/terminal-shell'
import { askTabCloseGuards, registerTabCloseGuard } from '@fizz/agent-kit/shared/lib/tab-close'
import { useChoose, useConfirm } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import { toast } from 'sonner'
import { openExternal } from '@fizz/agent-client/web-host'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { useMobileConversationHeaderSlot } from '@fizz/agent-kit/shared/lib/mobile-conversation-header'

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
  const ctx = useConversationPanelContext()
  const {
    terminalShells,
    defaultTerminalShellId,
    handleTerminalReady,
    runQuickCommand,
    setQuickManageOpen,
    patchPanelOf,
    showSideTabOf,
    toggleSideTabOf,
    closeSideTabOf,
    collapseSidePanelOf,
    toggleSidePanelOf,
    reorderSideTabOf,
    openTerminalTabOf,
    toggleTerminalPanelOf,
    openFileTabOf,
    openDiffTabOf,
    openCommitDiffTabOf,
    patchFileTabOf,
    requestCloseFileTabOf,
    closeFileTabOf
  } = ctx

  /** 只看这一个会话的数据（不挂副作用，见文件头） */
  const app = useAgentAppView(conversationId, tabKey, active)
  // 直接连到本标签的输入框，不按全局焦点找会话；草稿 → 会话时手柄仍属于同一标签。
  const composerRef = useRef<ComposerHandle | null>(null)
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
   * - `beforeReload`：**只拦「面板里挂着终端」**。重挂会卸载 `ConversationTab`，连带右侧
   *   面板里的 `TerminalPanel` 一起卸载 —— 它们的 cleanup 会 kill 掉 PTY。会话本身
   *   （消息、正在跑的回合、后台会话）都在 store 里，重挂只是换一份视图，所以**不**因为
   *   「正在生成」而拦（那会是一个没有后果的确认框）。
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
                  '「仅关闭标签」时这一轮会在后台继续，随时点左侧那条会话就能回来；但标签右侧面板里挂着的 {count} 条终端会一起结束。',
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
        if (terminals === 0) return 'reload'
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
  /** 面板里已挂出的终端条数：顶栏终端按钮右上角挂个徽标（0 条不挂） */
  const terminalCount = panel?.terminals.length ?? 0

  /**
   * 是不是容器型项目：**只有这类项目才有预览按钮、才有「容器终端」菜单项**。
   *
   * 判据只看「工作区上有没有 `container` 配置」（有没有配预览端口由面板自己说，
   * 别让按钮在 `containerProjects` 快照到达前忽隐忽现）。
   */
  const containerPreview = workspace?.container !== undefined

  /**
   * 列表加载窗口（与 Sidebar / ChatPanel 同一判据）：刷新后工作区列表没落地之前，
   * 「未选择工作区」这个结论**不成立** —— 顶栏标题先上骨架屏，别闪占位文案。
   */
  const listsLoading = !app.conversationsLoaded && !app.error

  /** ACP 会话：浏览器面板等能力要按后端隐藏（名字徽标已去掉，见 `afterTitle`） */
  const isAcpConversation = conversation?.backend === 'acp'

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
      ...(panel?.fileTabs ?? []).map((t) => (t.diff ? diffTabKey(t.id) : fileTabKey(t.id))),
      ...(panel?.browserMounted ? ['browser'] : []),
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
      const sshHostId = workspace?.remote?.hostId
      const label =
        panel.terminals.length > 1
          ? tr('终端 {index}', { index: panel.terminals.indexOf(tab) + 1 })
          : tr('终端')
      return {
        key: tabKey,
        label,
        title: isContainerTerminal ? tr('终端 · 容器内') : tr('终端 · {cwd}', { cwd: tab.cwd }),
        icon: isContainerTerminal ? <Box className="size-4" /> : <SquareTerminal className="size-4" />,
        content: (
          <TerminalPanel
            key={tab.id}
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
          />
        ),
        onClose: () => closeSideTabOf(key, tabKey),
        onReload: async () => {
          const ok = await confirm({
            title: tr('刷新终端标签？'),
            description: tr('刷新会关闭并重开这条终端，正在运行的进程也会结束。'),
            confirmLabel: tr('刷新'),
            destructive: true
          })
          if (ok) reloadSideTab(tabKey)
        },
        reloadMode: 'remount'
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
            onInsertFile={(path) => {
              if (isMobile) collapseSidePanelOf(key)
              requestAnimationFrame(() => composerRef.current?.insertMention(path))
            }}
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
            onOpenDiff={(path, staged, deleted, openPath) => {
              if (key) openDiffTabOf(key, path, staged, deleted, openPath)
            }}
            onOpenCommitDiff={(target) => {
              if (key) openCommitDiffTabOf(key, target.path, { hash: target.hash, short: target.short, label: target.label }, target.hunks, target.openPath)
            }}
            onDiffsRefresh={(changes) => {
              if (key) refreshDiffsChannel.request(key, changes ?? null)
            }}
          />
        ),
        onClose: () => closeSideTabOf(key, tabKey),
        onReload: () => reloadSideTab(tabKey),
        reloadMode: 'signal'
      }
    }
    if ((isFileTabKey(tabKey) || isDiffTabKey(tabKey)) && panel) {
      // 标签 key 是身份（不透明 id），path 从登记表取 —— 重命名改 path 不改 key，组件不重挂
      const docTab = panel.fileTabs.find((t) =>
        isDiffTabKey(tabKey) ? diffTabKey(t.id) === tabKey : fileTabKey(t.id) === tabKey
      )
      if (!docTab) return { key: tabKey, label: tabKey, title: tabKey, icon: null, content: null }
      const name = docTab.path.split('/').pop() ?? docTab.path
      const scope = docTab.diff?.commit
        ? tr('提交 {short}', { short: docTab.diff.commit.short })
        : docTab.diff?.staged
          ? tr('已暂存')
          : docTab.diff
            ? tr('未暂存')
            : null
      const dirty = !docTab.diff && docTab.content !== docTab.savedContent
      return {
        key: tabKey,
        label: scope ? `${name} · ${scope}` : name,
        title: docTab.diff?.commit?.label ?? docTab.path,
        dirty,
        icon: docTab.diff ? <FileDiff className="size-4" /> : <FileText className="size-4" />,
        content: (
          <FileDocumentTab
            panelKey={key}
            tabKey={tabKey}
            tab={docTab}
            patch={(patch) => patchFileTabOf(key, tabKey, patch)}
            visible={active && sideTab === tabKey}
            app={app}
            workspaceId={workspaceId}
            reloadNonce={sideTabReloads[tabKey] ?? 0}
            onInsertSnippet={(snippet: EditorSnippet) => {
              if (isMobile) collapseSidePanelOf(key)
              requestAnimationFrame(() => composerRef.current?.insertSnippet(snippet))
            }}
            onOpenInFiles={docTab.diff && !docTab.diff.deleted && key
              ? () => openFileTabOf(key, docTab.diff?.openPath ?? docTab.path, { viewMode: 'edit' })
              : undefined}
          />
        ),
        onClose: () => requestCloseFileTabOf(key, tabKey),
        onReload: () => reloadSideTab(tabKey),
        reloadMode: 'signal'
      }
    }
    if (tabKey === 'browser') {
      return {
        key: tabKey,
        label: tr('浏览器'),
        title: tr('浏览器画面'),
        icon: <Globe className="size-4" />,
        /*
         * 不传「正被看着」这类信号、也不给面板内关闭按钮：浏览器**不自动启动**了，面板里
         * 给一颗「启动浏览器」按钮由用户点（见 `BrowserPane` 文件头）；收起面板就是关标签
         * （标签条上的 X 一步到位），顶栏再放一颗只是重复。
         */
        content: <BrowserPane conversationId={conversationId ?? key} reloadNonce={sideTabReloads[tabKey] ?? 0} />,
        onClose: () => closeSideTabOf(key, tabKey),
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
    // Resolve all document guards before mutating tabs; each canceled document remains open.
    const documentKeys = keys.filter((targetKey) => isFileTabKey(targetKey) || isDiffTabKey(targetKey))
    const approvedDocuments = new Set(await askTabCloseGuards(documentKeys))
    for (const targetKey of keys) {
      const target = tabs.find((tab) => tab.key === targetKey)
      if (documentKeys.includes(targetKey)) {
        if (approvedDocuments.has(targetKey)) closeFileTabOf(key, targetKey)
        continue
      }
      await target?.onClose?.()
    }
  }

  /**
   * 面板级快捷键「关闭侧栏标签」（默认 Ctrl / ⌘ + Alt + W，设置 → 快捷键里可改）。
   *
   * 关的就是**正看着的那一颗**，并且走的正是它自己的 `onClose` —— 与点标签行尾那颗 ×
   * 完全等价：终端会被 kill、脏文件要先过 `requestCloseFileTabOf` 的确认守卫。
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
  const openPath = async (path: string): Promise<{ ok: boolean; error?: string }> => ({
    ok: false,
    error: tr('浏览器里打不开本机路径：{path}（这个动作需要在宿主机上执行）', { path })
  })

  /**
   * 多标签端 = 主区域有标签条（会话名在那儿）；手机壳是单标签模式，**没有标签条**，
   * 名字只能靠顶栏。渲染期现取（模块级开关由手机壳在启动时设好，不需要订阅）。
   */
  const tabStrip = hasPanelTabStrip()
  /**
   * 手机壳的顶栏槽位（见 `mobile-conversation-header` 的文件头）：
   * 有槽位、且这颗标签正显示时，把**标题** portal 进顶栏（紧挨菜单按钮右侧）；
   * 工具按钮仍留在正文里、浮在消息面板上（与 PC 的 `ViewHeader` 浮层同一套）。
   * 非活动标签（单标签模式下的隐藏标签）不能进槽位，否则顶栏会显示另一条会话的标题。
   */
  const mobileHeaderSlot = useMobileConversationHeaderSlot()
  const titleInHeaderBar = !tabStrip && active && mobileHeaderSlot !== null
  /** 工具条浮在消息面板上的两种情形：PC 多标签端、手机壳（标题已挪进顶栏） */
  const floatingTools = tabStrip || titleInHeaderBar
  const titleNode = listsLoading ? <Skeleton className="h-5 w-36" /> : headerTitle
  const titleHint =
    conversationId && workspace ? `${workspaceName}（${workspace.path}）` : undefined

  return (
    <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-transparent">
      {/* 标题进顶栏：这里只送一段文字，`ViewHeader` 的工具按钮不跟着走 */}
      {titleInHeaderBar && mobileHeaderSlot
        ? createPortal(
            <div className="min-w-0 truncate text-sm font-medium" title={titleHint}>
              {titleNode}
            </div>,
            mobileHeaderSlot
          )
        : null}
      {/* 内容区：左边对话、右边多标签面板；工具条在对话列里（见文件头） */}
      <div ref={contentRef} className="relative flex min-h-0 flex-1">
        <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <ViewHeader
              overlay={floatingTools}
              className={floatingTools ? 'absolute inset-x-0 top-0 z-20' : undefined}
            /* 会话名在标签条上 / 手机顶栏槽位里；只有「不在手机壳的单标签端」（扩展侧栏）
               才把名字留在这条工具条里。 */
            title={floatingTools ? null : titleNode}
            titleHint={floatingTools ? undefined : titleHint}
            /* 分支与文件入口集中在 composer 下方状态条，顶栏只留工具。 */
            trailing={
              <>
                {hasDirectory && !isRemote && (
                  /* ⚡ 快捷功能：**始终渲染**（0 条时也是唯一入口），增删改在它下拉的最底部 */
                  <WorkspaceQuickActions
                    workspaceId={workspaceId}
                    workspacePath={workspace!.path}
                    actions={quickSnapshot?.config.quickActions ?? []}
                    onRunCommand={(command) => runQuickCommand(command, key, workspaceId)}
                    onOpenExternal={openExternal}
                    onOpenPath={openPath}
                    onManage={() => setQuickManageOpen(true)}
                  />
                )}
                {hasDirectory && (
                  /* 分裂按钮：左半开/收终端，右半箭头弹 shell 菜单 —— 选一项就新开一条终端。
                     徽章挂在整组右上角（不是左半按钮上）：挂左半会被紧挨着的下拉按钮盖住一半。 */
                  <div className="relative flex items-center">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="outline"
                          className={cn(
                            'relative h-7! w-8! p-0!',
                            // 远端工作区只有一种终端（SSH 到那台主机），没有 shell 可选，
                            // 右侧箭头下拉不渲染 —— 这一颗就按整颗按钮的圆角收口
                            isRemote ? undefined : 'rounded-r-none border-r-0',
                            isTerminalTabKey(sideTab) ? 'text-primary' : undefined
                          )}
                          aria-label={isRemote ? tr('远端终端') : tr('终端')}
                          disabled={!workspaceId}
                          onClick={() => toggleTerminalPanelOf(key)}
                        >
                          <SquareTerminal className="size-4" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {isTerminalTabKey(sideTab)
                          ? tr('收起面板')
                          : terminalCount > 0
                            ? tr('终端（已开 {count} 条）', { count: terminalCount })
                            : isRemote
                              ? tr('远端终端')
                              : tr('终端')}
                      </TooltipContent>
                    </Tooltip>
                    {/*
                      远端工作区下拉整块不渲染：能选的只有「本机 shell」和「容器终端」，
                      两者都连不到远端主机；那颗主按钮已经开的是 SSH 终端。
                    */}
                    {!isRemote && (
                      <DropdownMenu>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <DropdownMenuTrigger asChild>
                              <Button
                                variant="outline"
                                className="h-7! w-5! rounded-l-none p-0! data-popup-open:bg-accent"
                                aria-label={tr('选择终端')}
                                disabled={!workspaceId}
                              >
                                <ChevronDown className="size-3.5" />
                              </Button>
                            </DropdownMenuTrigger>
                          </TooltipTrigger>
                          <TooltipContent side="top">{tr('选择终端')}</TooltipContent>
                        </Tooltip>
                        <DropdownMenuContent
                          align="end"
                          className="w-48"
                          /* 选完 shell 焦点别弹回工具栏按钮：终端面板打开时会自己 focus */
                          finalFocus={false}
                        >
                          <DropdownMenuLabel className="text-xs text-muted-foreground">{tr('选择终端')}</DropdownMenuLabel>
                          {/*
                            容器型项目才有这一项：开的是容器内的终端（服务端 `docker exec`），
                            不是宿主 shell。放最上面 —— 这类项目里它是常用项，宿主 shell 是例外。
                          */}
                          {containerPreview && (
                            <>
                              <DropdownMenuItem
                                onSelect={() =>
                                  workspaceId && openTerminalTabOf(key, null, { workspaceId })
                                }
                              >
                                <Box className="size-3.5" />
                                <span className="truncate">{tr('容器终端')}</span>
                                {activeTerminalIsContainer && <Check className="ml-auto size-3.5" />}
                              </DropdownMenuItem>
                              <DropdownMenuSeparator />
                            </>
                          )}
                          {terminalShells && terminalShells.shells.length > 0 ? (
                            terminalShells.shells.map((shell) => (
                              <DropdownMenuItem
                                key={shell.id}
                                onSelect={() => {
                                  // 选谁就记住谁：下次（任何会话的）新终端都用它。
                                  // 显式默认终端设置已去掉，偏好就靠这一次选择累积。
                                  setTerminalShell(shell.id)
                                  openTerminalTabOf(key, shell.id)
                                }}
                              >
                                <span className="truncate">{shell.name}</span>
                                {shell.id === checkedShellId && <Check className="ml-auto size-3.5" />}
                              </DropdownMenuItem>
                            ))
                          ) : (
                            <DropdownMenuItem disabled className="text-xs text-muted-foreground">
                              {terminalShells ? tr('没有检测到可选的终端') : tr('正在检测终端…')}
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                    {/* 面板里开着几条终端：收起面板时才知道「回去」有几条。挂在整组右上角，
                        `z-10` 保证不被紧挨着的下拉按钮压住。 */}
                    {terminalCount > 0 && (
                      <span className="pointer-events-none absolute -top-1.5 -right-1.5 z-10 min-w-4 rounded-full bg-primary px-1 text-center text-[0.625rem] font-medium leading-4 text-primary-foreground tabular-nums">
                        {terminalCount}
                      </span>
                    )}
                  </div>
                )}
                {/*
                  浏览器画面：Agent 调 `browser_*` 时会自动挂出来（见 `app-shell` 的
                  `browser-active`），这颗按钮是「收起来之后想再看一眼」的**手动入口** ——
                  与 Agent 共用同一个浏览器，面板里能自己点、自己输地址（见 `BrowserPane`）。

                  ⚠️ 只在真实会话里给：草稿标签没有会话，面板会连到一个不存在的
                  `agent-browser:` 会话（只显示「浏览器未启动」）。发出第一条消息后标签指向
                  真实会话，按钮自然出现。

                  ⚠️ ACP 会话不给：运行的是外部 Agent，`browser_*` 那套工具它根本用不上，
                  这颗入口点开只会是个永远「未启动」的空面板。
                */}
                {conversationId && !isAcpConversation && !isRemote && (
                  <div className="hidden sm:flex">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="outline"
                          className={cn('h-7! w-8! p-0!', sideTab === 'browser' && 'text-primary')}
                          aria-label={tr('浏览器')}
                          disabled={!workspaceId}
                          onClick={() => toggleSideTabOf(key, 'browser')}
                        >
                          <Globe className="size-4" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {sideTab === 'browser' ? tr('收起面板') : tr('浏览器画面')}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                )}
                {/* 容器型项目才有「预览」：在会话面板里直接看容器跑起来的页面。
                    桌面端是 `<webview>`（不受 X-Frame-Options 限制），web / 手机端退回 iframe。 */}
                {containerPreview && (
                  <div className="hidden sm:flex">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="outline"
                          className={cn('h-7! w-8! p-0!', sideTab === 'preview' && 'text-primary')}
                          aria-label={tr('预览')}
                          disabled={!workspaceId}
                          onClick={() => toggleSideTabOf(key, 'preview')}
                        >
                          <MonitorPlay className="size-4" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {sideTab === 'preview' ? tr('收起面板') : tr('预览（容器页面）')}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                )}
                {/* 「门」按钮：不挂新标签，只开关面板 */}
                {hasDirectory && tabKeys.length > 0 && (
                  <div className="hidden sm:flex">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <Button
                          variant="outline"
                          className={cn('h-7! w-8! p-0!', sideTab !== null && 'text-primary')}
                          aria-label={tr('展开/收起面板')}
                          aria-pressed={sideTab !== null}
                          onClick={() => toggleSidePanelOf(key)}
                        >
                          {sideTab !== null ? (
                            <PanelRightClose className="size-4" />
                          ) : (
                            <PanelRightOpen className="size-4" />
                          )}
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">
                        {sideTab !== null ? tr('收起面板') : tr('展开面板')}
                      </TooltipContent>
                    </Tooltip>
                  </div>
                )}
                {/* 手机顶栏的溢出菜单：预览 / 浏览器 / 面板开关。
                    文件与 Git 统一从 composer 下方状态条进入。 */}
                {hasDirectory && (
                  <MobilePanelMenu
                    sideTab={sideTab}
                    /* 一个标签都没挂出来时没有「展开面板」可展开 —— 桌面那颗按钮是这么判的，
                       菜单里的这一项也得跟着判，否则手机上会出现一颗点开没反应的开关。 */
                    canExpandPanel={tabKeys.length > 0}
                    showPreview={containerPreview}
                    showBrowser={!isRemote && !!conversationId && !isAcpConversation}
                    onTogglePreview={() => toggleSideTabOf(key, 'preview')}
                    onToggleBrowser={() => toggleSideTabOf(key, 'browser')}
                    onTogglePanel={() => toggleSidePanelOf(key)}
                  />
                )}
              </>
            }
            />
          <ChatPanel app={app} panelKey={key} draftKey={app.chatDraftScope} composerRef={composerRef} />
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
          // 宽度是**按会话**持久化的偏好（跨刷新要留着），所以作用域是会话 id；
           // 草稿按各自的存档地址隔离，不共用宽度。
           scope={app.chatDraftScope}
        />
      </div>
    </div>
  )
}
