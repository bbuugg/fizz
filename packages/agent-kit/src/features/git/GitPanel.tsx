/**
 * 「源代码管理」面板（git）：变更列表 / 暂存区 / 提交 / 检出 / 推送 / 历史 / 贮藏。
 *
 * 与「工作区文件」并列的一个右抽屉，**按会话常驻**（见 AgentApp 的 `PanelSession`）：
 * 切走只是隐藏，提交信息草稿、展开的 diff、拉过的历史都留着，切回来原样还在。
 *
 * 面板自己那一行头部**不写标题**（标签条上已有「源码管理」）：左边是分支下拉与
 * 分离头指针 / ↑↓ / 上游，右边是树状切换 / 更多（刷新统一在顶部栏）。拉取、推送（多远端时展开选择）、
 * 新建分支、管理远端（增 / 改地址 / 删）都在「更多」里 ——
 * 没有远端时点推送 / 拉取会直接开管理远端；**工作区还不是仓库时推送一律只回一句话**
 * （见 `push-policy.ts`：非仓库 / 状态还没到都不许把「管理远端」弹出来）。
 *
 * 快捷键：提交输入框里 Ctrl / ⌘ + Enter 提交（刻意排除了 shift，见提交输入框）；推送是
 * **面板级**快捷键（默认 Ctrl / ⌘ + Shift + Enter，可在「设置 → 快捷键」里改）—— 面板可见时
 * 挂在 window 上监听，不再要求先点提交框（见 push 之后那个 effect）。「可见」= 这个会话
 * 标签正被看着**且**侧栏停在这个面板上：后台标签的面板同样常挂载，只按侧栏判断会让
 * 别的会话的面板一起收到同一次按键（它们各自的状态还可能来自别的工作区）。
 *
 * 只做 git 允许的事：重置（reset）、删分支这类破坏性操作必须由用户在确认框里显式挑档位；
 * 推送统一先弹确认框，强制推送（`--force`）必须由用户在确认框里额外勾选才会带上；
 * 检出 / 提交失败时把 git 的原话（「本地改动会被覆盖」这类）直接讲出来，而不是替用户决定要不要覆盖。
 *
 * ## 什么时候会重新拉状态
 *
 * 除了「面板变可见」与「面板自己的写操作跑完」，还订阅了 4 类**外部**触发点
 * （见下面 `requestRefresh` 处的注释）：一轮对话跑完、页面重新可见 / 窗口重新聚焦、
 * 工作区文件面板改过文件（有轮次在跑时的低频轮询兜底）。所有触发点共用一个
 * `requestRefresh`：并发去重 + 最小间隔，避免它们撞在一起时把 `git status` 打成连发。
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import {
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  History,
  Loader2,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  X,
  Trash2
} from 'lucide-react'
import { toast } from 'sonner'
import { COMPACT_TOAST_OPTIONS } from '@fizz/agent-kit/shared/lib/compact-toast'
import type {
  GitChange,
  GitCommit,
  GitStashEntry,
  GitStatusResult,
  GitBranchesResult
} from '@fizz/workspace/git'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@fizz/ui/alert-dialog'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { Spinner } from '@fizz/ui/spinner'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { SpinnerButton } from '@fizz/ui/spinner-button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@fizz/ui/dropdown-menu'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@fizz/ui/context-menu'
import { Input } from '@fizz/ui/input'
import { VirtualChangeList } from '@fizz/agent-kit/features/git/GitChangeVirtualList'
import { activeTabKey } from '@fizz/agent-kit/shared/lib/panel-store'
import { NotARepoState } from '@fizz/agent-kit/features/git/NotARepoState'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { GitChevron, GitDisclosure, GitSection, GitSectionStack, type ReferenceSections } from './GitDisclosure'

import { requestOpenWorkspaceFile } from '@fizz/agent-kit/features/files/open-file'
import { useIsMobile } from '@fizz/agent-kit/shared/hooks/useIsMobile'
import { gitChangeOpenPath, repoPathOpenPath } from '@fizz/agent-kit/features/git/open-file-policy'
import { ChangeRow } from '@fizz/agent-kit/features/git/ChangeRow'
import { GitHistory, type CommitDiffOpenTarget } from '@fizz/agent-kit/features/git/GitHistory'
import { ShimmerLabel } from '@fizz/agent-kit/shared/ai-elements/shimmer-label'
import { GitWorkbench } from './GitWorkbench'
import type { GitPreviewTarget } from './git-workbench-state'
import {
  cancelCommitMessageJob,
  clearCommitMessageJob,
  commitMessageJobKey,
  getCommitMessageJob,
  startCommitMessageJob,
  subscribeCommitMessageJob
} from './commit-message-job'
import {
  dirRollbackWarning,
  rollbackDeleteCount,
  rollbackDeletes,
  rollbackDialogAction,
  rollbackDialogDescription,
  rollbackDialogTitle,
  rollbackWarning,
  type RollbackKind,
  type RollbackTarget
} from '@fizz/agent-kit/features/git/rollback-policy'
import {
  resetDialogAction,
  resetDialogDescription,
  resetDialogTitle,
  type CommitResetTarget
} from '@fizz/agent-kit/features/git/reset-policy'
import { pushBlockedMessage, pushGate } from '@fizz/agent-kit/features/git/push-policy'
import {
  allChangeTreeDirPaths,
  type ChangeTreeDir
} from '@fizz/agent-kit/shared/lib/git-change-tree'
import { useGitTreeView } from '@fizz/agent-kit/shared/lib/git-view-prefs'
import { subscribeWorkspaceFsChanged } from '@fizz/agent-kit/shared/lib/fs-changed'
import { subscribeServerEvent } from '@fizz/agent-kit/shared/lib/state-ws'
import { useActivities } from '@fizz/agent-kit/shared/lib/conversation-activity'
import { findShortcutByEvent, isShortcutRecording, useShortcuts } from '@fizz/agent-kit/shared/lib/shortcuts'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { useConversationPanelContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'

/** 外部触发点之间的最小间隔（ms）：一轮跑完 + 窗口重新聚焦可能连着来，1s 内的重复触发直接丢 */
const EXTERNAL_REFRESH_GAP_MS = 1000
/** 兜底轮询间隔（ms）：**仅**在「面板可见 + 这个工作区有轮次在跑」时才起定时器 */
const RUNNING_POLL_MS = 5000

/** 会用自己的按钮显示转圈的面板级操作（其余操作只禁用、不挂负载指示） */
type GitBusyAction =
  | 'commit'
  | 'push'
  | 'pull'
  | 'init'
  | 'stage-all'
  | 'unstage-all'
  | 'create-branch'
  | 'save-remote'

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** git 的进度类输出（push / checkout）有用的东西常在最后一行 */
function lastLine(text: string): string {
  const lines = text.split('\n').map((s) => s.trim()).filter(Boolean)
  return lines[lines.length - 1] ?? ''
}

/** git 提示用与会话状态同款的紧凑样式，2.6s 自动消失（高频本地操作，短促不挡视线） */
function gitToast(message: string): void {
  toast.success(message, { ...COMPACT_TOAST_OPTIONS, duration: 2600 })
}

function gitToastError(message: string): void {
  toast.error(message, { ...COMPACT_TOAST_OPTIONS, duration: 2600 })
}

/** 历史提交每页条数：点「加载更多」时按这个值用 `skip` 往后翻 */
const HISTORY_PAGE_SIZE = 30

type GitPanelProps = {
  embedded?: boolean
  selected?: GitPreviewTarget | null
  onRepositoryStatus?: (status: GitStatusResult | null) => void
  app: AgentApp
  /** 这个面板固定服务的工作区（按会话各挂一套，标签切换时不变） */
  workspaceId: string
  /**
   * 这个面板此刻是否**真露在外面**：侧栏停在这一页**且**它所属的会话标签正被看着。
   *
   * ⚠️ 两个条件都必要。面板与标签内容一律**常挂载**（收起只裁宽度 / `hidden`），后台标签
   * 的面板照样在渲染、照样挂 window 键盘监听 —— 只按侧栏判断的话，切过别的会话之后按
   * 推送快捷键会**同时**触发后台那几个面板（各自服务别的工作区，其中可能不是仓库）。
   *
   * 隐藏时不跑 git（不起轮询、不刷新），变可见时刷新一次。
   */
  visible: boolean
  /** SidePanel context-menu refresh request; preserves panel-local view state. */
  reloadNonce?: number
  /**
   * 本面板所属**标签的 key**（主区域的标签身份，不是会话 id）。
   *
   * 推送快捷键另外还要判一次「这个标签是不是**焦点组**正在显示的那个」
   * （`activeTabKey()`）：分屏时两栏可以同时 `visible`，不判就会一次推两个仓库。
   */
  tabKey?: string
  /** 每次刷新完状态回报改动数量（给入口图标的 badge 用）；null = 不是仓库。
   *  同时回报当前分支（切分支 / 检出后，让会话名下的分支显示跟着变）。 */
  onChanges?: (info: { count: number; truncated: boolean; branch: string | null } | null) => void
  /** 在 FilesPanel 共享预览区中，将选中的仓库 diff 作为独立标签打开。 */
  onOpenDiff?: (path: string, staged: boolean, deleted: boolean, openPath?: string, repo?: string) => void
  /** 历史提交里点一个文件 → 在右侧文件面板打开这次提交的 diff（只读，不随工作区刷新）。 */
  onOpenCommitDiff?: (target: CommitDiffOpenTarget) => void
  /** Git 状态刷新后，同步刷新已经打开的 diff 标签。 */
  onDiffsRefresh?: (changes?: readonly GitChange[]) => void
  /** 本地更改面板的写操作完成后通知外层刷新提交历史 / 分支 / 预览（拉取、提交、重置…）。 */
  onHistoryRefresh?: () => void
  /** diff 选区气泡「添加到会话」：把选中内容作为代码片段交给当前对话的输入框 */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  /** 冲突文件清单（GitWorkbench 的 gitWorkbench state 查询结果；随刷新更新） */
  conflicts?: readonly string[]
  /** 点开一个冲突文件 → 右侧打开冲突编辑器（由 GitWorkbench 接线） */
  onOpenConflict?: (path: string) => void
}

export function GitPanel(props: GitPanelProps) {
  return <RepositoryPicker key={props.workspaceId} {...props} />
}

function RepositoryPicker(props: GitPanelProps) {
  const { workspaceId, visible, reloadNonce, app: { api } } = props
  const t = useT()
  const [repos, setRepos] = useState<string[]>()
  const [selected, setSelected] = useState<string>()
  const [error, setError] = useState('')
  const [scan, setScan] = useState(0)
  const drafts = useRef(new Map<string, string>())
  /**
   * `app.api` 每次父组件渲染都是新对象（`agentAppFrom` 现取 `getApi()`）。
   * 直接进 effect 依赖会让「父组件每重渲一次就扫一遍工作区仓库」——
   * 多仓库目录下每次扫描都要逐个 `git rev-parse`，流式输出期间会被打爆。
   */
  const apiRef = useRef(api)
  apiRef.current = api
  const apiReady = Boolean(api)
  useEffect(() => {
    if (!visible || !apiReady) return
    let cancelled = false
    void apiRef.current!.gitRepositories(workspaceId).then(names => {
      if (cancelled) return
      setError('')
      setRepos(old => old && old.length === names.length && old.every((name, index) => name === names[index]) ? old : names)
      setSelected(old => old && names.includes(old) ? old : names[0] ?? '.')
    }).catch(err => { if (!cancelled) setError(errText(err)) })
    return () => { cancelled = true }
  }, [apiReady, workspaceId, visible, reloadNonce, scan])

  if (!repos || !selected) return error ? (
    <div className="p-3 text-sm text-muted-foreground">{error}
      <Button variant="ghost" onClick={() => setScan(n => n + 1)}>{t('重试')}</Button>
    </div>
  ) : (
    // 与 GitWorkbench 的「状态未落定」占位同一套居中容器：扫描仓库列表与随后拉仓库状态是
    // 前后两次请求，但视觉上是一颗连续的居中 loading（以前这里是左上角一颗 m-3 的小圈，
    // 扫完仓库再换成居中一颗，看起来像加载了两遍）
    <div className="@container/git flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex min-h-0 flex-1 items-center justify-center"><Spinner className="size-4" /></div>
    </div>
  )
  const repo = selected === '.' ? undefined : selected
  // 将所有写操作绑定到本次渲染的仓库。异步确认期间切换仓库也不会改变写入目标。
  const app: AgentApp = { ...props.app, gitAction: (id, input) => props.app.gitAction(id, input, repo) }
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1">
        <GitWorkbench app={app} workspaceId={workspaceId} repo={repo} repos={repos.some(name => name !== '.') ? repos : undefined} selectedRepo={selected} onSelectRepo={setSelected} onRescan={() => setScan(n => n + 1)} tabKey={props.tabKey} visible={visible} reloadNonce={reloadNonce} onInsertSnippet={props.onInsertSnippet}>
          {(slot, sections) => <RepositoryPanel {...props} {...slot} embedded app={app} repo={repo} drafts={drafts.current} rescan={() => setScan(n => n + 1)} sections={sections} />}
        </GitWorkbench>
      </div>
    </div>
  )
}

function RepositoryPanel({
  app, workspaceId, visible, reloadNonce = 0, tabKey, onChanges, onOpenDiff, onOpenConflict, conflicts,
  onOpenCommitDiff, onDiffsRefresh, onHistoryRefresh, onRefreshingChange, onBusyChange, registerTransfer, repo, drafts, rescan, embedded, sections, selected, onRepositoryStatus, onStatusSettled, onInsertSnippet
}: GitPanelProps & { repo?: string; drafts: Map<string, string>; rescan: () => void; sections?: ReferenceSections; onRefreshingChange?: (refreshing: boolean) => void; onBusyChange?: (busy: boolean, label?: string | null) => void; registerTransfer?: (handlers: { pull: (remote?: string) => void; push: (remote?: string) => void; pushBranch: (branch: string) => void; manageRemotes: () => void } | undefined) => void; onStatusSettled?: () => void }) {
  const t = useT()
  const isMobile = useIsMobile()
  const { showSideTabOf } = useConversationPanelContext()
  const repoKey = repo ?? '.'

  /**
   * 把变更文件送到本标签的文件面板打开。panelKey 必须是本标签的 key ——
   * 分屏 / 后台标签可能同时挂着多套面板，用全局会话 key 会开错地方（见 ChatPanel 同款逻辑）。
   */
  const openWorkspaceFile = useCallback(
    (rel: string) => {
      if (!tabKey || !workspaceId || !rel) return
      showSideTabOf(tabKey, 'files')
      requestOpenWorkspaceFile(tabKey, workspaceId, rel, { viewMode: 'edit' })
    },
    [tabKey, workspaceId, showSideTabOf]
  )

  const [status, setStatus] = useState<GitStatusResult | null>(null)
  const statusListener = useRef(onRepositoryStatus)
  statusListener.current = onRepositoryStatus
  /** 状态一落地就同步通知上层（不等 effect），否则上层会先以「未落定」渲染一拍正常界面再切成非仓库 */
  const applyStatus = useCallback((next: GitStatusResult | null) => {
    setStatus(next)
    statusListener.current?.(next)
  }, [])
  const [branches, setBranches] = useState<GitBranchesResult | null>(null)
  const [commits, setCommits] = useState<GitCommit[]>([])
  /** 当前列表长度（刷新时用来判断用户是否已经「加载更多」，避免自动刷新把尾部丢掉） */
  const commitsRef = useRef<GitCommit[]>([])
  commitsRef.current = commits
  /** 历史还有没有下一页（上一页恰好取满 `HISTORY_PAGE_SIZE` 就算有） */
  const [historyHasMore, setHistoryHasMore] = useState(false)
  const [historyLoadingMore, setHistoryLoadingMore] = useState(false)
  const [loading, setLoading] = useState(true)
  /** 当前界面上这份 `status` 属于哪个仓库：切仓库时保留旧界面静默刷新，新状态落定后整体替换 */
  const [loadedRepo, setLoadedRepo] = useState(repoKey)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [writing, setBusy] = useState(false)
  /** 已过期（暂存区 / 写操作变了）的那次生成任务 id：结果回来时据此丢弃 */
  const staleGeneration = useRef<string | null>(null)
  const consumedGeneration = useRef<string | null>(null)
  const [busyAction, setBusyAction] = useState<GitBusyAction | null>(null)
  const [pushing, setPushing] = useState(false)
  /** 待确认的推送目标（`remote` 为 undefined 表示按上游推；`branch` 给定时推指定本地分支，否则推当前分支）与确认框里是否勾了强制推送 */
  const [pushTarget, setPushTarget] = useState<{ remote?: string; branch?: string } | null>(null)
  const [forcePush, setForcePush] = useState(false)
  const busy = writing || pushing
  const transferLabel = pushing ? t('正在推送…') : busyAction === 'pull' ? t('正在拉取…') : null
  /**
   * 正在忙的那一行（按 `s?path` / `w?path` 记，避免两组串台）+ 在忙什么
   * （决定哪个按钮转圈、两个按钮都禁掉）
   */
  const [rowBusy, setRowBusy] = useState<{ key: string; kind: 'stage' | 'rollback' } | null>(null)
  /** 待确认的回退：破坏性操作，先弹 AlertDialog 说清后果再动手（文件行 / 目录行共用这一个确认框） */
  const [rollbackTarget, setRollbackTarget] = useState<RollbackTarget | null>(null)
  /**
   * 待确认的重置（历史提交右键菜单）：mixed 只是挪 HEAD 与清暂存区，hard 连工作区一起丢。
   * 两档都要过确认框 —— hard 的不可撤销性不用解释，mixed 也会让「分支上还有几个提交」变，
   * 不能作为一个点中即执行的菜单项。
   */
  const [resetTarget, setResetTarget] = useState<CommitResetTarget | null>(null)
  /**
   * 待确认的「批量回滚」（确认框是共用的一个）：
   * - `unstaged`：「更改」组标题上那个 —— 只这一组（未暂存 + 未跟踪）。
   */
  const [bulkRollback, setBulkRollback] = useState<'unstaged' | null>(null)
  /**
   * 提交信息草稿按仓库各存一份：`draft.key` 是这条文本所属的仓库。面板不再随切仓库重挂
   * （见下面切仓库的 effect），如果直接按 `repo` 读写 Map，切仓库那一拍会把旧仓库的文本
   * 写进新仓库的草稿；带上归属 key 后，切仓库瞬间就读到新仓库自己的草稿。
   */
  const [draft, setDraft] = useState(() => ({ key: repoKey, text: drafts.get(repoKey) ?? '' }))
  const message = draft.key === repoKey ? draft.text : (drafts.get(repoKey) ?? '')
  const setMessage = useCallback((text: string) => setDraft({ key: repoKey, text }), [repoKey])
  useEffect(() => { drafts.set(draft.key, draft.text) }, [drafts, draft])
  const [suggestion, setSuggestion] = useState('')
  const messageField = useRef<HTMLInputElement>(null)
  const edited = useRef(false)
  // 优先当前会话模型（内置或 ACP）；当前会话给不了时回落「会话标题生成模型」设置（该设置本身也可能是 ACP agent）
  let configId: string | undefined
  let modelId: string | undefined
  let acpAgentId: string | undefined
  let acpModelId: string | undefined
  const chatTarget = app.chatTarget
  const titleSetting = app.conversationTitleModel
  if (chatTarget?.backend === 'builtin' && chatTarget.configId && chatTarget.modelId) {
    configId = chatTarget.configId
    modelId = chatTarget.modelId
  } else if (chatTarget?.backend === 'acp' && chatTarget.configId) {
    acpAgentId = chatTarget.configId
    acpModelId = chatTarget.modelId
  } else if (titleSetting?.acpAgentId) {
    acpAgentId = titleSetting.acpAgentId
    acpModelId = titleSetting.acpModelId
  } else if (titleSetting?.configId && titleSetting?.modelId) {
    configId = titleSetting.configId
    modelId = titleSetting.modelId
  }
  const acpAgentName = acpAgentId ? (app.acpAgents.find(agent => agent.id === acpAgentId)?.name || acpAgentId) : undefined
  const generationTargetLabel = acpAgentName ?? modelId
  const hasGenerationTarget = !!acpAgentId || !!(configId && modelId)
  const conversationId = app.activeConversationId ?? undefined
  /**
   * 生成状态住在模块级（`commit-message-job.ts`）：面板卸载 / 重开后任务与结果都还在。
   * 订阅按「工作区 + 会话 + 仓库」隔离，切走再切回来能接上原来的任务。
   */
  const jobKey = commitMessageJobKey(workspaceId, conversationId, repoKey)
  const subscribeJob = useCallback(
    (listener: () => void) => subscribeCommitMessageJob(jobKey, listener),
    [jobKey]
  )
  const readJob = useCallback(() => getCommitMessageJob(jobKey), [jobKey])
  const generationJob = useSyncExternalStore(subscribeJob, readJob, readJob)
  const generating = generationJob?.status === 'running'
  /** 三组变更列表的展开状态（默认都展开；折叠后标题上的数量仍在） */
  const [stagedOpen, setStagedOpen] = useState(true)
  const [unstagedOpen, setUnstagedOpen] = useState(true)
  const [conflictsOpen, setConflictsOpen] = useState(true)
  /** 树状还是平铺（存在 localStorage，默认树状；面板头部的图标切） */
  const treeView = useGitTreeView()
  /**
   * 折叠中的目录：`${staged ? 's' : 'w'}:${目录路径}` → true。两组各折叠各的，
   * 放在组件 state 里是为了 git 刷新后展开态还在（面板按会话常驻，见文件头注释）。
   */
  const [collapsedDirs, setCollapsedDirs] = useState<Record<string, boolean>>({})
  /**
   * 「管理远端」弹窗：列出全部远端，可增 / 改地址 / 删。
   * 没有远端时点「推送」「拉取」会直接开到这儿 —— 省得用户去终端敲 remote add。
   *
   * `remoteDraft` 是弹窗顶部那个表单的现场：`editing` 说明正在改某个已有远端的地址
   * （名字锁死，只改 URL），否则是「新增一个」。
   */
  const [remoteOpen, setRemoteOpen] = useState(false)
  const [remoteDraft, setRemoteDraft] = useState<{ name: string; url: string; editing: boolean }>({
    name: '',
    url: '',
    editing: false
  })
  /** 待确认删除的远端名（删远端会连它的远端跟踪分支一起没，先问一句） */
  const [deletingRemote, setDeletingRemote] = useState<string | null>(null)
  /** 贮藏那一段的展开状态（与「历史提交」同一套） */
  const [stashesOpen, setStashesOpen] = useState(false)
  /** 待确认删除的贮藏（drop 掉之后只剩 reflog 能找） */
  const [dropStash, setDropStash] = useState<GitStashEntry | null>(null)

  // 回调放 ref：`onChanges` 每次渲染都是新函数，进依赖会让 refresh 每帧都变，进而把
  // 「变可见就刷新」的 effect 拖成死循环（与 refreshRef 同一个理由）
  const onChangesRef = useRef(onChanges)
  onChangesRef.current = onChanges
  const onDiffsRefreshRef = useRef(onDiffsRefresh)
  onDiffsRefreshRef.current = onDiffsRefresh
  const onHistoryRefreshRef = useRef(onHistoryRefresh)
  onHistoryRefreshRef.current = onHistoryRefresh
  const onRefreshingChangeRef = useRef(onRefreshingChange)
  onRefreshingChangeRef.current = onRefreshingChange
  const onBusyChangeRef = useRef(onBusyChange)
  onBusyChangeRef.current = onBusyChange
  const onStatusSettledRef = useRef(onStatusSettled)
  onStatusSettledRef.current = onStatusSettled
  /** 界面上已落定的 `status` 还不是当前仓库的（切仓库的静默刷新尚未落定） */
  const repoSwitching = loadedRepo !== repoKey
  useEffect(() => { onBusyChangeRef.current?.(busy || repoSwitching, transferLabel) }, [busy, transferLabel, repoSwitching])
  useEffect(() => () => { onBusyChangeRef.current?.(false, null) }, [])
  const refreshVersion = useRef(0)
  /** 界面上已落定的 `status` 属于哪个仓库（`loadedRepo` 的同步镜像，给 refresh 判「是否在切仓库」） */
  const loadedRepoRef = useRef(repoKey)
  /** 顶部刷新图标是否正被某次刷新点亮（版本被新请求顶掉时由最新那次负责熄灭） */
  const refreshingIndicator = useRef(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      refreshVersion.current++
    }
  }, [])
  const resetPending = useRef(false)

  /**
   * 拉状态 + 分支 + 历史。
   * `pruneRemote` 只由手动点刷新传 true：顺带 fetch --prune 掉远端已删的分支。
   * 平时（打开面板、写操作之后）不联网，纯本地 ref，快。
   * `resetPaging` 只在 reset 之后传：HEAD 被挪回去之后，「加载更多」拉过的尾部不再可信，
   * 得按第一页整体重建（否则被重置掉的提交会留在列表尾部）。
   */
  const refresh = useCallback(async (pruneRemote = false, resetPaging = false): Promise<void> => {
    if (!mounted.current) return
    const version = ++refreshVersion.current
    const requestRepo = repo ?? '.'
    const switchingRepo = loadedRepoRef.current !== requestRepo
    if (resetPaging) resetPending.current = true
    // 手动刷新（点顶部那颗 / 错误页重试）与切仓库时让刷新图标转圈；自动刷新是静默的
    const indicate = pruneRemote || switchingRepo
    if (indicate) {
      refreshingIndicator.current = true
      onRefreshingChangeRef.current?.(true)
    }
    let refreshedChanges: readonly GitChange[] | undefined
    try {
      const next = await app.gitStatus(workspaceId, repo)
      if (version !== refreshVersion.current) return
      refreshedChanges = next.isRepo ? next.changes : []
      applyStatus(next)
      loadedRepoRef.current = requestRepo
      setLoadedRepo(requestRepo)
      setLoadError(null)
      // 拿到状态就先把改动数 + 当前分支回报上去（后面拉分支 / 历史失败也不影响 badge 与会话名下的分支）
      onChangesRef.current?.(
        next.isRepo
          ? {
              count: next.changes.length,
              truncated: next.truncated,
              branch: next.branch ?? (next.detached ? t('HEAD（分离）') : null)
            }
          : null
      )
      if (next.isRepo) {
        const [nextBranches, nextCommits] = await Promise.all([
          app.gitBranches(workspaceId, pruneRemote, repo),
          // 首屏只要一页；「加载更多」按 skip 继续往后翻，不再一次性拉满
          app.gitLog(workspaceId, HISTORY_PAGE_SIZE, 0, repo)
        ])
        if (version !== refreshVersion.current) return
        setBranches(nextBranches)
        /*
         * 已经点过「加载更多」时别把尾部丢掉（自动刷新 / 轮询会频繁走到这里）：
         * 第一页整体替换，后面的记录按哈希去重保留 —— 历史是往顶部追加的，
         * 新提交只会出现在前面，旧尾部仍然有效。
         */
        if (!resetPending.current && commitsRef.current.length > HISTORY_PAGE_SIZE) {
          const fresh = new Set(nextCommits.map((c) => c.hash))
          setCommits([...nextCommits, ...commitsRef.current.filter((c) => !fresh.has(c.hash))])
        } else {
          setCommits(nextCommits)
          setHistoryHasMore(nextCommits.length === HISTORY_PAGE_SIZE)
        }
        resetPending.current = false
      }
    } catch (err) {
      if (version === refreshVersion.current) setLoadError(errText(err))
    } finally {
      if (version === refreshVersion.current) {
        if (refreshingIndicator.current) {
          refreshingIndicator.current = false
          onRefreshingChangeRef.current?.(false)
        }
        setLoading(false)
        onDiffsRefreshRef.current?.(refreshedChanges)
        onStatusSettledRef.current?.()
      }
    }
  }, [app, workspaceId, repo])

  /**
   * 历史提交「加载更多」：按当前已加载条数当 skip 取下一页，追加到列表末尾。
   *
   * 不去重：skip 是从 `commits.length` 算的，正常不会重叠；如果这期间刚好有人
   * 提交了新记录，列表前面的哈希会整体位移一次，最多出现一条重复 —— 下一次刷新
   * 就恢复了，不值得为此加一套合并逻辑。
   */
  const loadMoreHistory = useCallback(async (): Promise<void> => {
    if (historyLoadingMore) return
    setHistoryLoadingMore(true)
    try {
      const next = await app.gitLog(workspaceId, HISTORY_PAGE_SIZE, commits.length, repo)
      setCommits((prev) => [...prev, ...next])
      setHistoryHasMore(next.length === HISTORY_PAGE_SIZE)
    } catch (err) {
      gitToastError(errText(err))
    } finally {
      setHistoryLoadingMore(false)
    }
  }, [app, workspaceId, repo, commits.length, historyLoadingMore])

  // `app` 每次渲染都是新对象（useAgentApp 返回新对象），直接进依赖会
  // 「刷新 → setState → 重渲染 → 又刷新」死循环。用 ref 拿最新实现，只在**变可见**时拉一次。
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  useEffect(() => {
    if (!visible) return
    // 每次打开面板都把「更改」这组展开：收起它多半是临时腾地方，重新进来时最想看的还是这块
    setUnstagedOpen(true)
    void refreshRef.current()
  }, [visible])

  const previousReloadNonceRef = useRef(reloadNonce)
  useEffect(() => {
    if (previousReloadNonceRef.current === reloadNonce) return
    previousReloadNonceRef.current = reloadNonce
    void refreshRef.current(true)
  }, [reloadNonce])

  /**
   * 面板换了工作区 → 旧状态**立刻作废**。
   *
   * 挂载时这块面板服务的是哪个工作区不是恒定的：会话清单还没落地时调用方拿的是全局
   * `activeWorkspaceId`，等清单回来才换成会话自己的；草稿标签的工作区也会随用户切项目变。
   * 上面的「变可见才刷」只看 `visible` 的翻面，`workspaceId` 换了而面板一直开着就**不会**
   * 重拉 —— 于是 `status` 还是上一个工作区的（远端清单、`isRepo` 全是旧的），推送判据会
   * 按别人的仓库去推。这里清空，等下一次变可见 / 外部触发点重拉。
   */
  const visibleRef = useRef(visible)
  visibleRef.current = visible
  /**
   * 切仓库（工作区下的嵌套仓库，见顶部仓库选择器）：**不重挂面板、不回到整面板 loading**。
   *
   * 以前 `GitWorkbench` 按 `selected` 挂 key，切仓库整棵树重挂：`statusSettled` 归 false、
   * `loading` 归 true，中间会闪一次居中的整面板 loading。现在保留当前界面，只清掉属于旧仓库
   * 的弹窗 / 折叠态 / 分页状态，然后静默刷新，新仓库状态落定后原地替换；期间
   * `loadedRepo !== repoKey` 会把写操作挡掉（见渲染处的 `switching`），避免拿旧仓库的行去
   * 操作新仓库。
   */
  const previousRepoRef = useRef(repo)
  useEffect(() => {
    if (previousRepoRef.current === repo) return
    previousRepoRef.current = repo
    refreshVersion.current++
    resetPending.current = false
    setLoadError(null)
    setCommits([])
    setHistoryHasMore(false)
    setHistoryLoadingMore(false)
    setCollapsedDirs({})
    setRollbackTarget(null)
    setResetTarget(null)
    setBulkRollback(null)
    setDropStash(null)
    setRemoteOpen(false)
    setDeletingRemote(null)
    if (visibleRef.current) void refreshRef.current()
  }, [repo])

  /** 上一次渲染服务的工作区；**与初值相同 = 挂载那一拍**，跳过（免得开头多打一次 gitStatus） */
  const prevWorkspaceRef = useRef(workspaceId)
  useEffect(() => {
    if (prevWorkspaceRef.current === workspaceId) return
    prevWorkspaceRef.current = workspaceId
    refreshVersion.current++
    resetPending.current = false
    setMessage('')
    applyStatus(null)
    setBranches(null)
    setCommits([])
    setLoadError(null)
    setLoading(true)
    // 换工作区时面板一直是开着的话，「变可见」那条 effect 不会再跑，这里补一次
    if (visibleRef.current) void refreshRef.current()
    // 只在**工作区**变化时跑：`visible` 走上面的翻面 effect（进依赖会把刷新打两遍）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId])

  // -------------------------------------------------------------------------
  // 外部触发点
  //
  // 上面的「变可见才刷」只覆盖了「面板被重新打开」这一种情况。实际会改文件、而面板一直
  // 开着的场合有四类，逐个挂上去（改动列表不及时基本都出在这里）：
  //
  // 1. **一轮对话跑完**（`conversation:finished`）—— agent 跑一轮通常改一堆文件，
  //    这是最常见的一个。事件里只有 conversationId，用本工作区的会话 id 集合过滤。
  // 2. **页面重新可见 / 窗口重新聚焦**：切走再切回同一标签时 `visible` 没变过，
  //    只能靠这两个事件。切应用、切虚拟桌面、笔记本唤醒都走这里。
  // 3. **工作区文件面板改过文件**（`lib/fs-changed.ts`）：保存 / 复制 / 移动 / 删除 /
  //    新建，成功后都会喊一声。
  // 4. **兜底轮询**：上面三个都是「有人通知我」，剩下那些（终端里敲 git、外部编辑器、
  //    另一个 git 客户端改的）没人通知。只在「面板可见 + 本工作区有轮次在跑」时起
  //    定时器，两者任一不成立就停 —— 不可见时轮询纯属白跑 git 子进程。
  //
  // ⚠️ 四个触发点全走 `requestRefresh`：**并发去重 + 最小间隔**。一轮跑完时
  // 「finished 事件」和「最后一次轮询」很可能撞在一起，没有去重就会把 `git status`
  // 打成连发（每个 status 都是一次 git 子进程 + 一次分支/历史拉取）。
  // -------------------------------------------------------------------------

  const inFlightRef = useRef(false)
  const lastRefreshAtRef = useRef(0)
  /**
   * 刻意**不看 `visible`**：停放中的面板（`hidden` 但保持挂载）也要刷 ——
   * 改动数与分支是通过 `onChanges` 报到会话标题上的角标，不刷它就一直是旧值。
   * 开过 git 标签的会话数量有限，加上 `requestRefresh` 的去重与间隔，这条路的开销可控。
   */
  const requestRefresh = useCallback(async (): Promise<void> => {
    if (inFlightRef.current) return
    if (Date.now() - lastRefreshAtRef.current < EXTERNAL_REFRESH_GAP_MS) return
    inFlightRef.current = true
    lastRefreshAtRef.current = Date.now()
    try {
      await refreshRef.current()
    } finally {
      inFlightRef.current = false
    }
  }, [])

  /**
   * 本工作区下的会话 id 集合：用来把「某个会话跑完了」翻译成「这个工作区可能有改动」。
   *
   * 放 ref 而不是直接进 effect 依赖：`app` 每次渲染都是新对象（`useAgentApp` 的语义），
   * 进依赖会让上面几个订阅每帧退订重订。会话清单本身是 store 里的稳定数组，
   * 按它 + workspaceId 做 memo，变化时（新建 / 删除会话）才换新 Set。
   */
  const wsConversationIdsRef = useRef<Set<string>>(new Set())
  wsConversationIdsRef.current = useMemo(
    () =>
      new Set(
        app.conversations.filter((c) => c.workspaceId === workspaceId).map((c) => c.id)
      ),
    [app.conversations, workspaceId]
  )

  // 1. 一轮对话跑完 → 这个工作区的改动列表刷一次
  useEffect(() => {
    return subscribeServerEvent((event) => {
      if (event.type !== 'conversation:finished') return
      if (!wsConversationIdsRef.current.has(event.conversationId)) return
      void requestRefresh()
    })
  }, [requestRefresh])

  // 2. 页面重新可见 / 窗口重新聚焦
  useEffect(() => {
    const onWake = (): void => {
      if (document.visibilityState !== 'visible') return
      void requestRefresh()
    }
    document.addEventListener('visibilitychange', onWake)
    window.addEventListener('focus', onWake)
    return () => {
      document.removeEventListener('visibilitychange', onWake)
      window.removeEventListener('focus', onWake)
    }
  }, [requestRefresh])

  // 3. 工作区文件面板改过文件（保存 / 复制 / 移动 / 删除 / 新建）
  useEffect(() => {
    return subscribeWorkspaceFsChanged((change) => {
      // workspaceId 为 null = 来源未知（自定义 FilesSource，比如流程节点的容器目录），
      // 那里没有 git 面板，一律不理
      if (change.workspaceId !== workspaceId) return
      void requestRefresh()
    })
  }, [requestRefresh, workspaceId])

  // 4. 兜底轮询：只有「可见 + 本工作区有轮次在跑」才起
  const activities = useActivities()
  let workspaceRunning = false
  for (const [id, activity] of activities) {
    if (activity.running && wsConversationIdsRef.current.has(id)) {
      workspaceRunning = true
      break
    }
  }
  useEffect(() => {
    if (!visible || !workspaceRunning) return
    const timer = setInterval(() => {
      void requestRefresh()
    }, RUNNING_POLL_MS)
    return () => {
      clearInterval(timer)
    }
  }, [visible, workspaceRunning, requestRefresh])

  /** 跑一个写操作：成功 toast（给了 `done` 就用它，否则用 git 输出的最后一行），然后刷新状态 */
  async function run(
    fn: () => Promise<string>,
    done?: string,
    action?: GitBusyAction
  ): Promise<void> {
    if (action === 'push') setPushing(true)
    else {
      setBusy(true)
      setBusyAction(action ?? null)
    }
    try {
      const output = await fn()
      const text = done ?? lastLine(output)
      if (text) gitToast(text)
      await refreshRef.current()
      onHistoryRefreshRef.current?.()
    } catch (err) {
      gitToastError(errText(err))
    } finally {
      if (action === 'push') setPushing(false)
      else {
        setBusy(false)
        setBusyAction(null)
      }
    }
  }

  function toggleFile(change: GitChange, staged: boolean, deleted = false): void {
    const openPath = openTarget(change, staged ? change.index : change.worktree)?.rel
    onOpenDiff?.(change.path, staged, deleted, openPath, repo)
  }

  function openCommitDiff(target: CommitDiffOpenTarget): void {
    const workspaceRoot = app.workspaces.find((w) => w.id === workspaceId)?.path ?? ''
    onOpenCommitDiff?.({
      ...target,
      path: repo ? `${repo}/${target.path}` : target.path,
      openPath: repoPathOpenPath(target.path, workspaceRoot, status?.root) ?? undefined
    })
  }

  /** 暂存 / 取消暂存一批路径（单个文件、或树状视图里一个目录下的所有文件共用同一套） */
  async function stagePaths(paths: string[], key: string, staged: boolean): Promise<void> {
    if (!paths.length) return
    setRowBusy({ key, kind: 'stage' })
    try {
      await app.gitAction(workspaceId, staged
        ? { action: 'unstage', paths }
        : { action: 'stage', paths })
      await refreshRef.current()
    } catch (err) {
      gitToastError(errText(err))
    } finally {
      setRowBusy(null)
    }
  }

  /** 暂存 / 取消暂存单个文件 */
  function toggleStage(path: string, staged: boolean): void {
    void stagePaths([path], `${staged ? 's' : 'w'}:${path}`, staged)
  }

  /** 暂存 / 取消暂存一个目录（整棵子树里的所有改动文件） */
  function toggleStageDir(dir: ChangeTreeDir, staged: boolean): void {
    void stagePaths(dir.changes.map((c) => c.path), `${staged ? 's' : 'w'}:${dir.path}`, staged)
  }

  /** 回退（真正动手的那一步，确认框点过之后才会走到这里）：文件行与目录行都走它 */
  async function confirmRollback(): Promise<void> {
    const target = rollbackTarget
    if (!target) return
    setRollbackTarget(null)
    // 目录行按所在分组的语义走：已暂存组 = all（连索引一起回到 HEAD）、更改组 = worktree（已暂存的留着）
    const stagedScope = target.scope === 'dir' ? target.staged : target.kind === 'staged' || target.kind === 'added'
    if (!target.path) return
    const key = `${stagedScope ? 's' : 'w'}:${target.path}`
    setRowBusy({ key, kind: 'rollback' })
    try {
      const mode = stagedScope ? 'all' : 'worktree'
      // 未暂存的改动 → 只丢工作区那份；已暂存（含只存在于索引的新文件）→ 连索引一起回到 HEAD。
      // 目录级回滚只传**目录路径**（git pathspec 递归整棵子树，未跟踪的由服务端 clean 收掉），
      // 不枚举文件 —— 几千个文件时把每个路径塞进命令行会撞上系统命令长度上限（Windows ~32K 字符）
      const output = await app.gitAction(workspaceId, target.scope === 'dir'
        ? { action: 'rollback-dir', path: target.path, mode }
        : { action: 'rollback', path: target.path, mode })
      if (lastLine(output)) gitToast(lastLine(output))
      await refreshRef.current()
    } catch (err) {
      gitToastError(errText(err))
    } finally {
      setRowBusy(null)
    }
  }

  /**
   * 重置到某次提交（确认框点过之后才走到这里）。
   *
   * 不走 `run()`：它成功之后那次刷新不会清掉「加载更多」拉过的尾部，而被重置掉的提交
   * 正好会从第一页消失、却仍留在尾部。这里显式要一次「重建分页」的刷新。
   */
  async function confirmReset(): Promise<void> {
    const target = resetTarget
    setResetTarget(null)
    if (!target) return
    setBusy(true)
    try {
      const output = await app.gitAction(workspaceId, {
        action: 'reset',
        ref: target.hash,
        mode: target.mode
      })
      if (lastLine(output)) gitToast(lastLine(output))
      await refreshRef.current(false, true)
      onHistoryRefreshRef.current?.()
    } catch (err) {
      gitToastError(errText(err))
    } finally {
      setBusy(false)
    }
  }

  /** 批量回滚（确认框点过之后才走到这里）：只碰列出来的这些文件，仓库里别处不动 */
  async function rollbackListed(): Promise<void> {
    const paths = bulkPaths
    setBulkRollback(null)
    if (!paths.length) return
    await run(async () => {
      const output = await app.gitAction(workspaceId, { action: 'rollback-all', paths })
      return output
    })
  }

  /** 打开某个文件行的回退确认框（把「会发生什么」判出来，见 RollbackKind） */
  function openRollback(change: GitChange, staged: boolean): void {
    const kind: RollbackKind = staged
      ? change.index === 'A'
        ? 'added'
        : 'staged'
      : change.index === '?'
        ? 'untracked'
        : 'worktree'
    setRollbackTarget({ scope: 'file', path: change.path, kind })
  }

  /** 打开某个目录行的回退确认框（作用到整棵子树，见 dirRollbackWarning） */
  function openRollbackDir(dir: ChangeTreeDir, staged: boolean): void {
    if (!dir.changes.length) return
    setRollbackTarget({ scope: 'dir', path: dir.path, changes: dir.changes, staged })
  }

  const changes = status?.changes ?? []
  /**
   * 冲突文件（merge / rebase / cherry-pick / revert 留下的未合并路径，来自 gitWorkbench
   * state 查询）单独成组，排在「已暂存的更改」前面 —— 解决冲突是最要紧的事，而且
   * 以前冲突列表逐个铺在顶部横幅里，文件一多就把整个面板顶满。
   *
   * 以 conflicts 清单为准（`diff --name-only --diff-filter=U`，比 status 的 UU 字母更权威）：
   * 清单里偶尔有 status 还没跟上的路径（两次请求落地的时序差），就补一条最小占位。
   * 这些路径同时从「已暂存 / 更改」两组里剔除，不再各重复出现一次。
   */
  const conflictPaths = new Set(conflicts ?? [])
  const conflictChanges: GitChange[] = (conflicts ?? []).map(
    (path) => changes.find((c) => c.path === path) ?? { path, index: 'U', worktree: 'U' }
  )
  const stagedChanges = changes.filter((c) => c.index !== '.' && c.index !== '?' && !conflictPaths.has(c.path))
  const unstagedChanges = changes.filter((c) => c.worktree !== '.' && !conflictPaths.has(c.path))
  const changesOpen =
    (conflictChanges.length > 0 && conflictsOpen) ||
    (stagedChanges.length > 0 && stagedOpen) ||
    (unstagedChanges.length > 0 && unstagedOpen)
  /** 变更区一共有几个 sticky 标题行：GitSection 用它预留 flex-basis，少算会把标题挤出可视区 */
  const groupHeaderCount =
    (conflictChanges.length > 0 ? 1 : 0) + (stagedChanges.length > 0 ? 1 : 0) + (unstagedChanges.length > 0 ? 1 : 0) || 1

  /** 批量回滚要动的文件：「更改」组标题的入口 = 只回滚未暂存 + 未跟踪的那一组 */
  const bulkChanges = bulkRollback === 'unstaged' ? unstagedChanges : []
  const bulkPaths = bulkChanges.map((c) => c.path)
  /**
   * 其中会被**删掉文件**的那几个（未跟踪 `?` 与「只存在于暂存区的新文件」`A`）。
   * 确认框必须写明 —— 这两种没有「上次提交」可回，回滚就是删文件。
   */
  const bulkDeletes = bulkChanges.filter((c) => c.index === '?' || c.index === 'A').length

  const generateHint = generating ? t('取消生成提交信息')
    : !stagedChanges.length ? t('先在「已暂存的更改」里暂存改动')
      : !hasGenerationTarget ? t('请选择内置模型、配置会话标题模型或绑定 ACP agent')
        : t('用 {model} 根据已暂存的更改生成提交信息', { model: generationTargetLabel ?? '' })
  const canGenerate = !!(hasGenerationTarget && stagedChanges.length && !writing && !rowBusy && !generating)
  useEffect(() => {
    if (writing || rowBusy || !stagedChanges.length) {
      if (generationJob?.status === 'running') staleGeneration.current = generationJob.taskId
      setSuggestion('')
    }
  }, [writing, rowBusy, stagedChanges.length, generationJob?.status, generationJob?.taskId])

  /**
   * 任务到终态就消费一次：成功则回填草稿 / 候选；失败弹一次 toast；取消静默。
   * 面板关闭期间任务成功的话，条目留在模块级，重开挂载后在这里取回结果。
   */
  useEffect(() => {
    if (!generationJob || generationJob.status === 'running') return
    if (consumedGeneration.current === generationJob.taskId) return
    consumedGeneration.current = generationJob.taskId
    clearCommitMessageJob(jobKey, generationJob.taskId)
    if (generationJob.status === 'failed') {
      if (staleGeneration.current !== generationJob.taskId) {
        gitToastError(t(generationJob.error || '生成提交信息失败，请检查模型配置后重试'))
      }
      return
    }
    if (generationJob.status !== 'done' || !generationJob.message) return
    if (staleGeneration.current === generationJob.taskId) return
    // 手写草稿和等待期间的新输入都保留，候选只在用户点「采用」时替换。
    if (message.trim() || edited.current) setSuggestion(generationJob.message)
    else {
      setMessage(generationJob.message)
      if (visibleRef.current && (!tabKey || activeTabKey() === tabKey)) messageField.current?.focus()
    }
  }, [generationJob, jobKey, message, setMessage, t, tabKey])

  function generateMessage(): void {
    const api = app.api
    if (!api) return gitToastError(t('未连接服务端'))
    if (generating && generationJob) {
      const pending = cancelCommitMessageJob(jobKey, api)
      if (pending) void pending.catch((error) => gitToastError(t(errText(error))))
      return
    }
    if (!canGenerate) return
    edited.current = false
    staleGeneration.current = null
    setSuggestion('')
    startCommitMessageJob(jobKey, api, {
      workspaceId,
      conversationId,
      ...(configId && modelId ? { configId, modelId } : {}),
      ...(acpAgentId ? { acpAgentId, ...(acpModelId ? { acpModelId } : {}) } : {}),
      repo
    })
  }

  async function commit(): Promise<void> {
    const text = message.trim()
    if (!text) return
    await run(async () => {
      const output = await app.gitAction(workspaceId, { action: 'commit', message: text })
      setMessage('')
      return output
    }, undefined, 'commit')
  }

  /** 贮藏栈（最近一次在前）；不是仓库 / 还没加载完时是空数组 */
  const stashes = status?.stashes ?? []
  const canCommit = !!message.trim() && stagedChanges.length > 0 && !busy

  /** 「管理远端」弹窗里那个表单能不能提交（改地址时名字是锁死的，不用再校验） */
  const canSaveRemote =
    remoteDraft.url.trim().length > 0 && (remoteDraft.editing || remoteDraft.name.trim().length > 0) && !busy

  /** 打开「管理远端」：表单复位成「新增」（没有远端时点推送 / 拉取会直接开到这儿） */
  function openRemoteDialog(): void {
    setRemoteDraft({ name: '', url: '', editing: false })
    setRemoteOpen(true)
  }

  /** 把某一行的地址填进表单，进入「改地址」态（名字不给改：改名是 git remote rename，另说） */
  function editRemote(name: string, url: string): void {
    setRemoteDraft({ name, url, editing: true })
  }

  /**
   * 保存表单：新增一个远端，或改某个已有远端的地址（两者都是 `set-remote` 这一个动作）。
   *
   * 成功后**不关弹窗**，只把表单复位回「新增」—— 用户多半还要接着加 / 删；
   * 弹窗里的列表靠 `run()` 之后的刷新重拿（状态里带着 remotes）。
   */
  async function saveRemote(): Promise<void> {
    const name = remoteDraft.editing ? remoteDraft.name : remoteDraft.name.trim()
    const url = remoteDraft.url.trim()
    if (!name || !url) return
    await run(async () => {
      const output = await app.gitAction(workspaceId, { action: 'set-remote', name, url })
      setRemoteDraft({ name: '', url: '', editing: false })
      return output
    }, undefined, 'save-remote')
  }

  /** 删远端（确认框点过之后才走到这里）。删掉的正好是表单里在编辑的那个就把表单复位 */
  async function removeRemote(name: string): Promise<void> {
    setDeletingRemote(null)
    await run(async () => {
      const output = await app.gitAction(workspaceId, { action: 'remove-remote', name })
      setRemoteDraft((d) => (d.editing && d.name === name ? { name: '', url: '', editing: false } : d))
      return output
    })
  }

  /**
   * 推送当前分支。
   *
   * `remote` 给定时推到那个远端（「推送」子菜单挑的）；不给就按上游走 —— 没有上游时
   * 服务端会 `--set-upstream <远端>`（首选 `origin`，没有就退到现有那个远端）。
   * 两种入口共用这一份，**快捷键也是**。
   *
   * ⚠️ 判据全在 `push-policy.ts`（纯函数、有单测），这里只把它翻译成界面动作：
   * 只有「是仓库、但不是没配远端」这种才开「管理远端」；**不是仓库 / 状态还没到**一律
   * 只回一句话 —— 以前这里只判 `remotes.length === 0`，非仓库的 `remotes` 也是空数组，
   * 于是快捷键会弹出一个填了地址也 set 不上的「管理远端」。
   */
  async function openPushConfirm(remote?: string, branch?: string): Promise<void> {
    if (repoSwitching) return
    let gate = pushGate(status, remote)
    // 指定分支推送不依赖当前 HEAD：分离头指针时仍然可以推某个本地分支
    if (branch && gate === 'detached') gate = 'ok'
    if (gate === 'no-remote') {
      openRemoteDialog()
      return
    }
    const blocked = pushBlockedMessage(gate)
    if (blocked) {
      gitToastError(blocked)
      return
    }
    setForcePush(false)
    setPushTarget({ remote, branch })
  }

  async function push(remote?: string): Promise<void> {
    await openPushConfirm(remote)
  }

  /** 分支选择器里的「推送此分支」：与面板推送共用同一个确认框与强制推送勾选 */
  async function pushBranch(branch: string): Promise<void> {
    await openPushConfirm(undefined, branch)
  }

  /** 确认框点「推送 / 强制推送」后才真正发起请求 */
  async function confirmPush(): Promise<void> {
    const target = pushTarget
    if (!target) return
    const force = forcePush
    setPushTarget(null)
    await run(
      () => app.gitAction(workspaceId, {
        action: 'push',
        ...(target.remote ? { remote: target.remote } : {}),
        ...(target.branch ? { branch: target.branch } : {}),
        force
      }),
      undefined,
      'push'
    )
  }

  /**
   * 拉取当前分支：与「更多」菜单、顶部栏共用同一份。
   * `remote` 给定时从那个远端拉取当前同名分支（「拉取」子菜单挑的）—— 不要求已有上游，
   * 也不改上游配置；不给就按上游走。
   * 没配远端时直接开「管理远端」；没有上游且未指定远端、或分离头指针时不动。
   */
  function pull(remote?: string): void {
    if (!status) return
    if (status.remotes.length === 0) {
      openRemoteDialog()
      return
    }
    if (status.detached || (!remote && !status.upstream)) return
    void run(
      () => app.gitAction(workspaceId, { action: 'pull', ...(remote ? { remote } : {}) }),
      t('已拉取'),
      'pull'
    )
  }

  /**
   * 推送快捷键（默认 Ctrl / ⌘ + Shift + Enter，可在「设置 → 快捷键」里改）。
   *
   * 挂在 `window` 上、且**只在面板可见时挂**：不再要求提交框先聚焦（原先挂在面板根节点上，
   * 只有焦点落在面板子树里才收得到）；面板没显示时这条监听根本不存在，这组按键完全不被应用占用。
   *
   * ⚠️ 全局分发器（app-shell）对 `git-push` 这类「面板级」动作会直接放行、不拦截
   * （见 shortcuts.ts 的 PANEL_SCOPED_SHORTCUT_ACTIONS）—— 否则它会在捕获阶段先把
   * 按键吃掉，这里永远收不到。
   */
  const shortcuts = useShortcuts()
  const pushRef = useRef(push)
  pushRef.current = push
  const busyRef = useRef(busy || repoSwitching)
  busyRef.current = busy || repoSwitching
  useEffect(() => {
    if (!visible) return
    const onKey = (e: KeyboardEvent): void => {
      // 输入法组合中 / 长按重复都不触发（与 app-shell 的全局分发同一套判断）
      if (e.isComposing || e.repeat) return
      // 设置页正在录制快捷键：这一下是要被录下来的，顺手把 push 也跑了就乱套了
      if (isShortcutRecording()) return
      const hit = findShortcutByEvent(shortcuts, e)
      if (!hit || hit.action !== 'git-push') return
      // 分屏：两栏的 Git 面板可能同时 visible；只让**焦点组**正在显示的那个标签响应，
      // 否则一次按键会推两个仓库（非焦点栏那个也不该动）。
      if (tabKey && activeTabKey() !== tabKey) return
      e.preventDefault()
      e.stopPropagation()
      // 正在跑别的 git 操作时不吃这一下（与「更多」菜单里那条禁用同义）
      if (busyRef.current) return
      void pushRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visible, shortcuts])

  /**
   * 弹出（pop，应用并从栈里删掉）/ 应用（apply，留着）一次贮藏。
   *
   * 刻意不用 `run()`：它只在成功时刷新，而 `stash pop` 撞上冲突是**失败但也真的改了工作区**
   * （文件里留下冲突标记）—— 那种情况必须照样刷新，用户才能立刻看到冲突文件。
   */
  async function applyStash(target: GitStashEntry, pop: boolean): Promise<void> {
    setBusy(true)
    try {
      const output = await app.gitAction(workspaceId, {
        action: pop ? 'stash-pop' : 'stash-apply',
        ref: target.ref
      })
      const text = lastLine(output)
      if (text) gitToast(text)
    } catch (err) {
      gitToastError(errText(err))
    } finally {
      await refreshRef.current()
      setBusy(false)
    }
  }

  /** 删除一次贮藏（确认框点过之后才走到这里） */
  async function dropStashEntry(): Promise<void> {
    // 先取出来再清：`setDropStash(null)` 之后 state 就不属于这次操作了
    const target = dropStash
    setDropStash(null)
    if (!target) return
    await run(() => app.gitAction(workspaceId, { action: 'stash-drop', ref: target.ref }))
  }

  /** 目录折叠态：三组的 key 带前缀（`s:` / `w:` / `c:`），取出来时只留目录路径 */
  function collapsedOf(prefix: string): ReadonlySet<string> {
    const out = new Set<string>()
    for (const [key, collapsed] of Object.entries(collapsedDirs)) {
      if (collapsed && key.startsWith(prefix)) out.add(key.slice(prefix.length))
    }
    return out
  }

  function toggleDir(prefix: string, dirPath: string): void {
    const key = `${prefix}${dirPath}`
    setCollapsedDirs((prev) => ({ ...prev, [key]: !prev[key] }))
  }

  /** 一次性折叠 / 展开这一组里的所有目录（`dirs` 由 `collapseAllButton` 现算） */
  function setAllDirsCollapsed(staged: boolean, dirs: string[], collapse: boolean): void {
    const prefix = staged ? 's:' : 'w:'
    setCollapsedDirs((prev) => {
      const next = { ...prev }
      for (const dir of dirs) next[`${prefix}${dir}`] = collapse
      return next
    })
  }

  /**
   * 组标题行上的「全部折叠 / 全部展开」：一键把这一组的目录收起来或摊开。
   *
   * 只在树状视图、且这一组里真有目录时出现（平铺视图没有目录可言）。图标随当前状态变 ——
   * 全都折着时点它是展开，否则是折叠（按钮本身就是那一个动作，不需要两个）。
   */
  function collapseAllButton(staged: boolean): ReactNode {
    if (!treeView) return null
    const dirs = allChangeTreeDirPaths(staged ? stagedChanges : unstagedChanges)
    if (!dirs.length) return null
    const prefix = staged ? 's:' : 'w:'
    const allCollapsed = dirs.every((dir) => collapsedDirs[`${prefix}${dir}`])
    const label = allCollapsed ? t('展开这一组里的所有目录') : t('折叠这一组里的所有目录')
    return (
      <IconTip label={label}>
        <Button
          variant="ghost"
          className="size-5! shrink-0 p-0! text-muted-foreground"
          aria-label={label}
          onClick={() => setAllDirsCollapsed(staged, dirs, !allCollapsed)}
        >
          {allCollapsed ? (
            <ChevronsUpDown className="size-3.5" />
          ) : (
            <ChevronsDownUp className="size-3.5" />
          )}
        </Button>
      </IconTip>
    )
  }

  /** 树状下只显示文件名（目录名已在父目录行里），完整路径进 title；重命名的旧名由 `ChangeRow` 自己取 */
  function shortLabel(change: GitChange): string {
    return change.path.split('/').pop() ?? change.path
  }

  /**
   * 变更文件 → 文件面板可打开的工作区相对路径。
   *
   * `change.path` 相对**仓库根**，而文件面板吃**工作区相对**路径（工作区可能是仓库子目录）。
   * 先拼成绝对路径再削掉工作区前缀，两种布局通吃。删除态 / 虚拟工作区（无 path）/
   * 落在工作区之外的文件一律不给图标。重命名 / 复制取新路径（`change.path`），不用旧名。
   */
  function openTarget(change: GitChange, letter: string): { rel: string; label: string } | null {
    const workspaceRoot = app.workspaces.find((w) => w.id === workspaceId)?.path ?? ''
    const rel = gitChangeOpenPath(change, letter, workspaceRoot, status?.root)
    if (!rel) return null
    return { rel, label: t('在文件面板中打开') }
  }

  /**
   * 目录行操作的公共状态：行尾浮层按钮与长按 / 右键菜单共用同一套文案、禁用与 busy 判定，
   * 免得「手机上走菜单、桌面走浮层」两边各写一份后漂开。
   */
  function dirActionState(dir: ChangeTreeDir, staged: boolean) {
    const key = `${staged ? 's' : 'w'}:${dir.path}`
    const busyKind = rowBusy?.key === key ? rowBusy.kind : null
    return {
      busyKind,
      stageLabel: staged ? t('取消暂存这个目录') : t('暂存这个目录'),
      rollbackLabel: staged
        ? t('放弃这个目录的全部改动（含已暂存的），回到上次提交')
        : t('丢弃这个目录里未暂存的改动'),
      stageDisabled: writing || busyKind !== null || status?.truncated === true,
      rollbackDisabled: writing || busyKind !== null,
      onStage: () => toggleStageDir(dir, staged),
      onRollback: () => openRollbackDir(dir, staged)
    }
  }

  /**
   * 树状视图里目录行右侧的两个按钮：暂存 / 取消暂存整棵子树、回滚整棵子树。
   *
   * 沿用文件行同一套按钮样式与 busy 逻辑（key 是 `s:` / `w:` + **目录**路径，
   * 与文件行的 key 不冲突）。改动过多被截断时不给暂存 —— 路径不全，暂存会漏。
   */
  function dirActions(dir: ChangeTreeDir, staged: boolean): ReactNode {
    const action = dirActionState(dir, staged)
    return (
      <>
        <IconTip label={action.stageLabel}>
          <Button
            variant="ghost"
            className="size-6! shrink-0 p-0!"
            aria-label={action.stageLabel}
            disabled={action.stageDisabled}
            onClick={action.onStage}
          >
            {action.busyKind === 'stage' ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : staged ? (
              <Minus className="size-3.5" />
            ) : (
              <Plus className="size-3.5" />
            )}
          </Button>
        </IconTip>
        <IconTip label={action.rollbackLabel}>
          <Button
            variant="ghost"
            className="size-6! shrink-0 p-0! text-muted-foreground hover:text-destructive"
            aria-label={action.rollbackLabel}
            disabled={action.rollbackDisabled}
            onClick={action.onRollback}
          >
            {action.busyKind === 'rollback' ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <RotateCcw className="size-3.5" />
            )}
          </Button>
        </IconTip>
      </>
    )
  }

  /** 目录行的长按 / 右键菜单：与 `dirActions` 同一批操作（手机上浮层被隐藏后走这里） */
  function dirMenu(dir: ChangeTreeDir, staged: boolean): ReactNode {
    const action = dirActionState(dir, staged)
    return (
      <>
        <ContextMenuItem disabled={action.stageDisabled} onClick={action.onStage}>
          {action.busyKind === 'stage' ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : staged ? (
            <Minus className="size-3.5" />
          ) : (
            <Plus className="size-3.5" />
          )}
          {action.stageLabel}
        </ContextMenuItem>
        <ContextMenuItem
          variant="destructive"
          disabled={action.rollbackDisabled}
          onClick={action.onRollback}
        >
          {action.busyKind === 'rollback' ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <RotateCcw className="size-3.5" />
          )}
          {action.rollbackLabel}
        </ContextMenuItem>
      </>
    )
  }

  /** 「已暂存的更改」组的一行（树状与平铺共用，`depth` 决定缩进） */
  function stagedRow(change: GitChange, depth: number): ReactNode {
    const target = openTarget(change, change.index)
    return (
      <ChangeRow
        key={`s:${change.path}`}
        change={change}
        letter={change.index}
        open={selected?.kind === 'local' && selected.staged && selected.path === change.path}
         onToggle={() => toggleFile(change, true, change.index === 'D')}
        onToggleStage={() => void toggleStage(change.path, true)}
        onRollback={() => openRollback(change, true)}
        onOpenFile={target ? () => openWorkspaceFile(target.rel) : undefined}
        openFileLabel={target?.label}
        staged
        stageLabel={t('取消暂存')}
        rollbackLabel={t('放弃这个文件的全部改动（含已暂存的），回到上次提交')}
        busy={rowBusy?.key === `s:${change.path}` ? rowBusy.kind : null}
        depth={treeView ? depth : 0}
        shortLabel={treeView ? shortLabel(change) : undefined}
        hideActions={isMobile}
      />
    )
  }

  /** 「更改」组的一行（未暂存 + 未跟踪） */
  function unstagedRow(change: GitChange, depth: number): ReactNode {
    const letter = change.index === '?' ? '?' : change.worktree
    const target = openTarget(change, letter)
    return (
      <ChangeRow
        key={`w:${change.path}`}
        change={change}
        letter={letter}
        open={selected?.kind === 'local' && !selected.staged && selected.path === change.path}
         onToggle={() => toggleFile(change, false, letter === 'D')}
        onToggleStage={() => void toggleStage(change.path, false)}
        onRollback={() => openRollback(change, false)}
        onOpenFile={target ? () => openWorkspaceFile(target.rel) : undefined}
        openFileLabel={target?.label}
        staged={false}
        stageLabel={t('暂存这个文件')}
        rollbackLabel={change.index === '?' ? t('删除这个未跟踪文件') : t('丢弃这个文件未暂存的改动')}
        busy={rowBusy?.key === `w:${change.path}` ? rowBusy.kind : null}
        depth={treeView ? depth : 0}
        shortLabel={treeView ? shortLabel(change) : undefined}
        hideActions={isMobile}
      />
    )
  }

  /**
   * 「冲突」组的一行：点行打开右侧冲突编辑器（ours / theirs / 手改都在那里做），
   * 行尾的加号在这里的语义是「标记为已解决」（git add 把未合并路径清出冲突清单）。
   * 回退不提供 —— git restore 会拒绝未合并路径，「取哪一边」的取舍交给冲突编辑器。
   */
  function conflictRow(change: GitChange, depth: number): ReactNode {
    const target = openTarget(change, change.worktree)
    return (
      <ChangeRow
        key={`c:${change.path}`}
        change={change}
        letter="U"
        open={selected?.kind === 'conflict' && selected.path === change.path}
        onToggle={() => onOpenConflict?.(change.path)}
        onToggleStage={() => void toggleStage(change.path, false)}
        onOpenFile={target ? () => openWorkspaceFile(target.rel) : undefined}
        openFileLabel={target?.label}
        staged={false}
        stageLabel={t('标记为已解决（暂存）')}
        rollbackLabel={t('丢弃这个文件未暂存的改动')}
        busy={rowBusy?.key === `w:${change.path}` ? rowBusy.kind : null}
        depth={treeView ? depth : 0}
        shortLabel={treeView ? shortLabel(change) : undefined}
        hideActions={isMobile}
      />
    )
  }

  // 顶部栏的拉取 / 推送直接复用这里的实现，避免两个入口的判据、提示与忙碌态各自一套
  registerTransfer?.({ pull, push: remote => void push(remote), pushBranch: branch => void pushBranch(branch), manageRemotes: openRemoteDialog })

  /**
   * 界面上这份 `status` 还不是当前仓库的（切仓库的静默刷新还没落定）：保留旧界面不让它
   * 闪成 loading，但把整块内容的交互挡掉 —— 否则点旧仓库的行会拿新仓库的 `app` 去执行。
   * 落到错误页时不挡（重试按钮要能点）。
   */
  const switching = repoSwitching && !loadError

  return (
    <div
      aria-busy={switching || undefined}
      className={cn('flex h-full min-h-0 flex-col', switching && 'pointer-events-none')}
    >
      {loading ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" /> {t('读取仓库状态…')}
        </div>
      ) : loadError ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center text-sm text-muted-foreground">
          <span>{loadError}</span>
          <Button variant="outline" className="h-7!" onClick={() => { rescan(); void refresh(true) }}>
            {t('重试')}
          </Button>
        </div>
      ) : !status?.isRepo ? (
        <NotARepoState
          className="flex-1"
          busy={busy}
          initializing={busyAction === 'init'}
          onInit={() =>
            void run(() => app.gitAction(workspaceId, { action: 'init' }), t('已初始化 git 仓库'), 'init')
          }
        />
      ) : (
        <>
          {/* 原来这里有一行状态条（分支下拉 / 分离头指针 / ↑↓ / 上游）—— 已整体并入头部，
              见文件顶部头部那段的注释 */}

          {/* 提交区：一行贴在变更列表上方 —— 输入提交信息，点提交（或 Ctrl / ⌘ + Enter）；只提交已暂存的改动 */}
          <div className="flex shrink-0 items-center gap-1.5 p-2">
            <div className="relative min-w-0 flex-1">
              <Input
                ref={messageField}
                variant="muted"
                aria-label={t('提交信息')}
                value={message}
                onChange={(e) => {
                  edited.current = true
                  setMessage(e.target.value)
                }}
                onKeyDown={(e) => {
                  // Ctrl / ⌘ + Shift + Enter 留给面板级的「推送」。
                  if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === 'Enter' && canCommit) {
                    e.preventDefault()
                    void commit()
                  }
                }}
                // 生成中不画原生 placeholder：下面用扫光文字叠在同一位置，与「正在思考…」同一套效果
                placeholder={generating ? '' : isMobile ? t('提交信息') : t('提交信息（Ctrl / ⌘ + Enter 提交）')}
                className="h-7! pr-8 text-sm"
              />
              {generating && !message && (
                <span className="pointer-events-none absolute inset-y-0 left-2.5 right-8 flex min-w-0 items-center text-sm">
                  <ShimmerLabel className="min-w-0 truncate">{t('正在生成提交信息…')}</ShimmerLabel>
                </span>
              )}
              <IconTip label={generateHint}>
                <span className="absolute top-0 right-0 inline-flex">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className={
                      generating
                        ? 'size-7! text-muted-foreground hover:bg-primary-soft hover:text-foreground'
                        : 'size-7! text-muted-foreground hover:text-foreground'
                    }
                    aria-label={generating ? t('取消生成提交信息') : t('AI 生成提交信息')}
                    disabled={!generating && !canGenerate}
                    onClick={() => void generateMessage()}
                  >
                    {generating ? (
                      <Square aria-hidden="true" className="size-3.5 fill-current" />
                    ) : (
                      <Sparkles aria-hidden="true" className="size-4" />
                    )}
                  </Button>
                </span>
              </IconTip>
            </div>
            <SpinnerButton
              className="h-7! shrink-0 text-sm"
              disabled={!canCommit}
              loading={busyAction === 'commit'}
              spinnerClassName="size-3.5"
              title={stagedChanges.length === 0 ? t('先在「已暂存的更改」里暂存改动') : t('提交已暂存的改动')}
              onClick={() => void commit()}
            >
              {t('提交')}
            </SpinnerButton>
          </div>

          {suggestion && (
            <div className="flex shrink-0 items-center gap-1 px-2 pb-2 text-sm">
              <span role="status" className="min-w-0 flex-1 break-words text-foreground">{suggestion}</span>
              <Button size="xs" variant="outline" onClick={() => {
                setMessage(suggestion)
                setSuggestion('')
                messageField.current?.focus()
              }}>{t('采用')}</Button>
              <Button variant="ghost" size="icon-xs" aria-label={t('关闭')} onClick={() => setSuggestion('')}>
                <X aria-hidden="true" className="size-4" />
              </Button>
            </div>
          )}

          {/* 只有展开的分区分配剩余高度；全部折叠时标题自然靠上。 */}
          <GitSectionStack changes={changesOpen} sections={sections}>
            {status.truncated && changes.length > 0 && (
              <div className="mx-2 shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-xs text-amber-600">
                {t('改动太多，只列出前 {count} 项（多半是没配', { count: changes.length })}{' '}
                <code>.gitignore</code>{' '}
                {t('的依赖 / 产物目录）。为避免漏提交，批量暂存已停用，建议先把这些目录加进')}{' '}
                <code>.gitignore</code>{t('。')}
              </div>
            )}
            {(!sections || changes.length > 0) && (
              <GitSection open={!sections || changesOpen} headers={groupHeaderCount}>
                {conflictChanges.length > 0 && (
                  <div>
                    {/* 标题行 sticky：与「已暂存的更改 / 更改」同一套；数量用琥珀色与状态码 U 呼应 */}
                    <div className="group/header relative sticky top-0 z-10 flex items-center gap-1.5 bg-background pr-1.5 text-sm font-medium text-muted-foreground">
                      <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-foreground/10 opacity-0 transition-opacity group-hover/header:opacity-100" />
                      <button
                        type="button"
                        onClick={() => setConflictsOpen((v) => !v)}
                        aria-expanded={conflictsOpen}
                        title={conflictsOpen ? t('收起这一组') : t('展开这一组')}
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-1 text-left text-sm font-medium text-muted-foreground"
                      >
                        <GitChevron open={conflictsOpen} />
                        <span className="shrink-0">{t('冲突')}</span>
                        <span className="shrink-0 text-amber-500">
                          {conflictChanges.length}
                        </span>
                      </button>
                    </div>
                    <GitDisclosure open={conflictsOpen}>
                      <VirtualChangeList
                        changes={conflictChanges}
                        treeView={treeView}
                        collapsed={collapsedOf('c:')}
                        onToggleDir={(dir) => toggleDir('c:', dir)}
                        renderFile={conflictRow}
                        hideActions={isMobile}
                      />
                    </GitDisclosure>
                  </div>
                )}
                {stagedChanges.length > 0 && (
                  <div>
                    {/* 标题行 sticky：滚动时这一组（或下一组）的标题总有一个钉在顶部，随时知道自己在看哪一段 */}
                    <div className="group/header relative sticky top-0 z-10 flex items-center gap-1.5 bg-background pr-1.5 text-sm font-medium text-muted-foreground">
                      {/* hover 底色铺满整行（含右侧那几颗按钮的位置）：底色只挂在标题按钮上时，
                          行尾图标那一块 hover 后仍是面板底色 */}
                      <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-foreground/10 opacity-0 transition-opacity group-hover/header:opacity-100" />
                      {/* 标题即开关：折叠后「全部」按钮仍在 —— 收起只是为了腾地方，不该顺带把批量操作也藏了 */}
                      <button
                        type="button"
                        onClick={() => setStagedOpen((v) => !v)}
                        aria-expanded={stagedOpen}
                        title={stagedOpen ? t('收起这一组') : t('展开这一组')}
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-1 text-left text-sm font-medium text-muted-foreground"
                      >
                        <GitChevron open={stagedOpen} />
                        <span className="shrink-0">{t('已暂存的更改')}</span>
                        <span className="shrink-0 text-muted-foreground">
                          {stagedChanges.length}
                        </span>
                      </button>
                      {collapseAllButton(true)}
                      <IconTip
                        label={
                          status.truncated
                            ? t('改动过多、列表已截断，批量操作已停用')
                            : t('全部取消暂存')
                        }
                      >
                        <SpinnerButton
                          variant="ghost"
                          className="size-5! shrink-0 p-0! text-muted-foreground"
                          spinnerClassName="size-3.5"
                          loading={busyAction === 'unstage-all'}
                          aria-label={t('全部取消暂存')}
                          disabled={writing || status.truncated}
                          onClick={() => void run(
                            () => app.gitAction(workspaceId, {
                              action: 'unstage',
                              paths: stagedChanges.map((c) => c.path)
                            }),
                            t('已全部取消暂存'),
                            'unstage-all'
                          )}
                        >
                          {busyAction !== 'unstage-all' && <Minus className="size-4" />}
                        </SpinnerButton>
                      </IconTip>
                    </div>
                    <GitDisclosure open={stagedOpen}>
                      <VirtualChangeList
                        changes={stagedChanges}
                        treeView={treeView}
                        collapsed={collapsedOf('s:')}
                        onToggleDir={(dir) => toggleDir('s:', dir)}
                        renderFile={stagedRow}
                        renderDirActions={(dir) => dirActions(dir, true)}
                        renderDirMenu={(dir) => dirMenu(dir, true)}
                        hideActions={isMobile}
                      />
                    </GitDisclosure>
                  </div>
                )}

                {unstagedChanges.length > 0 && (
                  <div>
                    {/* 标题行 sticky：滚动时这一组（或下一组）的标题总有一个钉在顶部，随时知道自己在看哪一段 */}
                    <div className="group/header relative sticky top-0 z-10 flex items-center gap-1.5 bg-background pr-1.5 text-sm font-medium text-muted-foreground">
                      {/* hover 底色铺满整行（含右侧那几颗按钮的位置）：底色只挂在标题按钮上时，
                          行尾图标那一块 hover 后仍是面板底色 */}
                      <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-foreground/10 opacity-0 transition-opacity group-hover/header:opacity-100" />
                      {/* 标题即开关：折叠后「全部」按钮仍在 —— 收起只是为了腾地方，不该顺带把批量操作也藏了 */}
                      <button
                        type="button"
                        onClick={() => setUnstagedOpen((v) => !v)}
                        aria-expanded={unstagedOpen}
                        title={unstagedOpen ? t('收起这一组') : t('展开这一组')}
                        className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-1 text-left text-sm font-medium text-muted-foreground"
                      >
                        <GitChevron open={unstagedOpen} />
                        <span className="shrink-0">{t('更改')}</span>
                        <span className="shrink-0 text-muted-foreground">
                          {unstagedChanges.length}
                        </span>
                      </button>
                      {collapseAllButton(false)}
                      <IconTip
                        label={
                          status.truncated
                            ? t('改动过多、列表已截断，批量操作已停用')
                            : t('全部暂存')
                        }
                      >
                        <SpinnerButton
                          variant="ghost"
                          className="size-5! shrink-0 p-0! text-muted-foreground"
                          spinnerClassName="size-3.5"
                          loading={busyAction === 'stage-all'}
                          aria-label={t('全部暂存')}
                          disabled={writing || status.truncated}
                          onClick={() => void run(
                            () => app.gitAction(workspaceId, {
                              action: 'stage',
                              paths: unstagedChanges.map((c) => c.path)
                            }),
                            t('已全部暂存'),
                            'stage-all'
                          )}
                        >
                          {busyAction !== 'stage-all' && <Plus className="size-4" />}
                        </SpinnerButton>
                      </IconTip>
                      {/* 回滚只作用于这一组（未暂存 + 未跟踪）的改动，破坏性操作用红色单独露出 */}
                      <IconTip label={t('回滚「更改」里列出的这些文件（未暂存 + 未跟踪）')}>
                        <Button
                          variant="ghost"
                          className="size-5! shrink-0 p-0! text-destructive hover:bg-destructive/10 hover:text-destructive"
                          aria-label={t('回滚全部')}
                          disabled={writing}
                          onClick={() => setBulkRollback('unstaged')}
                        >
                          <RotateCcw className="size-4" />
                        </Button>
                      </IconTip>
                    </div>
                    <GitDisclosure open={unstagedOpen}>
                      <VirtualChangeList
                        changes={unstagedChanges}
                        treeView={treeView}
                        collapsed={collapsedOf('w:')}
                        onToggleDir={(dir) => toggleDir('w:', dir)}
                        renderFile={unstagedRow}
                        renderDirActions={(dir) => dirActions(dir, false)}
                        renderDirMenu={(dir) => dirMenu(dir, false)}
                        hideActions={isMobile}
                      />
                    </GitDisclosure>
                  </div>
                )}
            {/* 历史：点某次提交就地展开文件清单（树状 / 平铺随头部偏好），点文件在右侧打开 diff；
                「检出」切到那次提交（分离头指针），用分支下拉切回去。展开态的异步与缓存都在 GitHistory 里 */}
            {!embedded && <GitHistory
              app={app}
              workspaceId={workspaceId}
              repo={repo}
              commits={commits}
              busy={busy}
              hasMore={historyHasMore}
              loadingMore={historyLoadingMore}
              onLoadMore={() => void loadMoreHistory()}
              onCheckout={(hash) => void run(() => app.gitAction(workspaceId, { action: 'checkout', ref: hash }))}
              onReset={setResetTarget}
              treeView={treeView}
              onInsertSnippet={onInsertSnippet}
              onOpenCommitDiff={openCommitDiff}
            />}

            {/* 独立工作台提供贮藏页；旧调用方仍保留兼容入口。 */}
            {!embedded && <div>
              {/* 标题行 sticky：滚动时整行钉顶，免得只剩标题。
                  不再用 `-mx-1 + px-1` 把底色铺满：整列已经没有左右 padding，负外边距只会
                  让标题比内容宽 8px —— 滚动容器上就会出现一条横向滚动条 */}
              <div className="sticky top-0 z-10 flex items-center gap-1 bg-background">
                <button
                  type="button"
                  onClick={() => setStashesOpen((v) => !v)}
                  className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-1 text-sm font-medium text-muted-foreground hover:bg-foreground/10"
                >
                  {stashesOpen ? (
                    <ChevronDown className="size-3.5 shrink-0" />
                  ) : (
                    <ChevronRight className="size-3.5 shrink-0" />
                  )}
                  {t('贮藏')}
                </button>
              </div>
              {/* 不给整列 `pl-*`：hover 底色要贴到面板左缘，内边距留给行内第一颗元素 */}
              {stashesOpen && (
                <div>
                  {stashes.length > 0 && (
                    stashes.map((s) => (
                      <ContextMenu key={s.ref}>
                        <ContextMenuTrigger asChild>
                          <div className="flex items-center gap-1.5 py-1 pr-2 text-sm hover:bg-foreground/10">
                            <span className="shrink-0 pl-5 font-mono text-muted-foreground">{s.ref}</span>
                            <span className="min-w-0 flex-1 truncate" title={s.message}>
                              {s.message}
                            </span>
                          </div>
                        </ContextMenuTrigger>
                        <ContextMenuContent className="w-56">
                          <ContextMenuItem
                            disabled={busy}
                            onSelect={() => void applyStash(s, true)}
                          >
                            <ArchiveRestore className="size-3.5" />
                            {t('弹出（应用并从栈里删除）')}
                          </ContextMenuItem>
                          <ContextMenuItem
                            disabled={busy}
                            onSelect={() => void applyStash(s, false)}
                          >
                            {t('应用（保留在栈里）')}
                          </ContextMenuItem>
                          <ContextMenuSeparator />
                          <ContextMenuItem
                            className="text-destructive"
                            disabled={busy}
                            onSelect={() => setDropStash(s)}
                          >
                            <Trash2 className="size-3.5" />
                            {t('删除这次贮藏…')}
                          </ContextMenuItem>
                        </ContextMenuContent>
                      </ContextMenu>
                    )))}
                </div>
              )}
            </div>}
              </GitSection>
            )}
          </GitSectionStack>
        </>
      )}

      {/* 删贮藏确认：drop 掉之后只剩 reflog 能找回，所以先问一句 */}
      <AlertDialog
        open={dropStash !== null}
        onOpenChange={(open) => {
          if (!open) setDropStash(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('删除这次贮藏？')}</AlertDialogTitle>
            <AlertDialogDescription>
              <code className="font-mono">{dropStash?.ref}</code>
              {t('（{message}）会从贮藏栈里删掉。里面的改动没有别处保存，删完之后只剩 reflog（默认保留约 90 天）里还能找到 —— 想留着就先「应用」或「弹出」。', { message: dropStash?.message ?? '' })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void dropStashEntry()}>
              {t('删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/*
        回退确认：丢掉未提交的内容是不可恢复的，所以**必须**由用户点过确认才动手。
        文案按三种情况分开写 —— 「未跟踪」是删文件、「已暂存」连索引一起丢，
        含糊地说「确定吗」用户根本不知道会失去什么。
      */}
      <AlertDialog
        open={rollbackTarget !== null}
        onOpenChange={(open) => {
          if (!open) setRollbackTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{rollbackDialogTitle(rollbackTarget)}</AlertDialogTitle>
            <AlertDialogDescription>
              {rollbackDialogDescription(rollbackTarget)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void confirmRollback()}>
              {rollbackDialogAction(rollbackTarget)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/*
        批量回滚确认：不说清「只会碰列出来的这些」与「有几个文件会被直接删掉」，
        用户没法判断这一下会失去什么。
      */}
      <AlertDialog
        open={bulkRollback !== null}
        onOpenChange={(open) => {
          if (!open) setBulkRollback(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t('回滚「更改」里列出的文件？')}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t('这 {count} 个文件会回到上次提交，已暂存的那份也会一起丢掉', { count: bulkPaths.length })}
              {bulkDeletes > 0
                ? t('；其中 {count} 个未跟踪 / 只存在于暂存区的新文件会被从磁盘上删除', { count: bulkDeletes })
                : ''}
              {t('。未提交的内容无法恢复。')}
              <span className="mt-1 block">
                {t('只影响工作区内、列表里列出的这些文件 —— 仓库里别处的改动不会被碰。')}
              </span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void rollbackListed()}>
              {t('回滚 {count} 个文件', { count: bulkPaths.length })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/*
        重置到某次提交：来自历史提交的右键菜单。mixed / hard 的后果写在
        `reset-policy.ts`（纯函数、可单测）—— hard 会连未提交的改动一起丢，必须讲清。
      */}
      <AlertDialog
        open={resetTarget !== null}
        onOpenChange={(open) => {
          if (!open) setResetTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{resetDialogTitle(resetTarget)}</AlertDialogTitle>
            <AlertDialogDescription>
              {resetDialogDescription(resetTarget)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction
              variant={resetTarget?.mode === 'hard' ? 'destructive' : 'default'}
              onClick={() => void confirmReset()}
            >
              {resetDialogAction(resetTarget)}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/*
        管理远端（增 / 改地址 / 删）：从头部「更多」进；没有远端时点「推送」「拉取」也会直接开到这儿。
        上半是表单（新增，或改某个已有远端的地址），下半是已有远端的列表 —— 列表数据来自
        `status.remotes`，每次写操作后 `run()` 里的刷新会把它重拿一遍，不用自己维护一份。
      */}
      <Dialog open={remoteOpen} onOpenChange={setRemoteOpen}>
        <DialogContent className="sm:max-w-[520px]">
          <DialogHeader>
            <DialogTitle>{t('管理远端')}</DialogTitle>
            <DialogDescription>
              {remoteDraft.editing
                ? t('修改远端「{name}」的地址。', { name: remoteDraft.name })
                : t('支持 https 与 git@host:path 写法。')}
            </DialogDescription>
          </DialogHeader>

          {/* 表单：远端名 + 地址。改地址时名字锁死 —— git 改地址是 set-url，改名是另一回事 */}
          <div className="flex items-center gap-2">
            <Input
              variant="muted"
              value={remoteDraft.name}
              onChange={(e) => setRemoteDraft((d) => ({ ...d, name: e.target.value }))}
              disabled={remoteDraft.editing}
              placeholder="origin"
              title={t('远端名（一般就是 origin）')}
              className="w-28 shrink-0"
            />
            <Input
              variant="muted"
              value={remoteDraft.url}
              onChange={(e) => setRemoteDraft((d) => ({ ...d, url: e.target.value }))}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && canSaveRemote) {
                  e.preventDefault()
                  void saveRemote()
                }
              }}
              placeholder="git@github.com:you/repo.git"
              autoFocus
            />
            {/* 不要给这两颗写 `h-9!`：左边输入框是 `h-8`，按钮默认档也是 `h-8`，
                多出来的那 4px 会让整行看着错位（`!important` 还会盖掉以后的统一调整） */}
            <SpinnerButton
              className="shrink-0"
              disabled={!canSaveRemote}
              loading={busyAction === 'save-remote'}
              onClick={() => void saveRemote()}
            >
              {remoteDraft.editing ? t('保存') : t('添加')}
            </SpinnerButton>
            {remoteDraft.editing && (
              <Button
                variant="outline"
                className="shrink-0"
                onClick={() => setRemoteDraft({ name: '', url: '', editing: false })}
              >
                {t('取消')}
              </Button>
            )}
          </div>

          {/* 已有远端：一行一个，行尾可「改地址」/「删除」 */}
          <div className="max-h-64 overflow-y-auto rounded-md border border-border/70">
            {status?.remotes.length ? (
              status.remotes.map((r) => {
                const editing = remoteDraft.editing && remoteDraft.name === r.name
                return (
                  <div
                    key={r.name}
                    className="flex items-center gap-2 border-b border-border/60 px-2 py-1.5 text-xs last:border-b-0"
                  >
                    <span className="w-24 shrink-0 truncate font-medium" title={r.name}>
                      {r.name}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-muted-foreground" title={r.url}>
                      {r.url}
                    </span>
                    <IconTip label={t('改「{name}」的地址', { name: r.name })}>
                      <Button
                        variant="ghost"
                        className={cn('size-6! shrink-0 p-0!', editing && 'text-primary')}
                        aria-label={t('修改远端 {name} 的地址', { name: r.name })}
                        disabled={busyAction === 'save-remote'}
                        onClick={() => editRemote(r.name, r.url)}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                    </IconTip>
                    <IconTip label={t('删除远端 {name}…', { name: r.name })}>
                      <Button
                        variant="ghost"
                        className="size-6! shrink-0 p-0! text-muted-foreground hover:text-destructive"
                        aria-label={t('删除远端 {name}', { name: r.name })}
                        disabled={busy}
                        onClick={() => setDeletingRemote(r.name)}
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    </IconTip>
                  </div>
                )
              })
            ) : (
              <p className="px-2 py-3 text-xs text-muted-foreground">
                {t('还没有配置远端')}
              </p>
            )}
          </div>

          <DialogFooter>
            <Button data-dialog-dismiss="" variant="ghost" className="h-8!" onClick={() => setRemoteOpen(false)}>
              {t('关闭')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 删远端确认：不动本地提交，但它的远端跟踪分支与当前分支的上游会一起消失 */}
      <AlertDialog
        open={deletingRemote !== null}
        onOpenChange={(open) => {
          if (!open) setDeletingRemote(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('删除远端「{name}」？', { name: deletingRemote ?? '' })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('只会删掉「这个远端配在哪」，本地分支与提交不受影响，远端仓库本身也不会变。但它的远端跟踪分支（')}
              <code className="font-mono">{`${deletingRemote}/*`}</code>
              {t('）和当前分支对它的上游设置会一起消失，之后要推送得重新配置。')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('取消')}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void removeRemote(deletingRemote!)}>
              {t('删除')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 推送确认：普通推送与强制推送走同一个框，强制推送必须显式勾选并承担覆盖远端历史的后果 */}
      <Dialog
        open={pushTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPushTarget(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {forcePush
                ? t('强制推送？')
                : pushTarget?.branch
                  ? t('推送分支「{branch}」？', { branch: pushTarget.branch })
                  : t('推送当前分支？')}
            </DialogTitle>
            <DialogDescription>
              {pushTarget?.branch
                ? t('将分支「{branch}」推送到它的上游（没有上游时推送到默认远端）。', { branch: pushTarget.branch })
                : pushTarget?.remote
                  ? t('将当前分支推送到远端「{remote}」。', { remote: pushTarget.remote })
                  : status?.upstream
                    ? t('将当前分支推送到上游「{upstream}」。', { upstream: status.upstream })
                    : t('将当前分支推送到默认远端。')}
              {forcePush && t(' 强制推送会覆盖远端分支历史，请确认不会影响他人。')}
            </DialogDescription>
          </DialogHeader>
          <label className="flex cursor-pointer items-start gap-2 rounded-md border border-border/70 px-3 py-2 text-sm">
            <Checkbox
              checked={forcePush}
              onCheckedChange={(value) => setForcePush(value === true)}
              className="mt-0.5"
            />
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{t('强制推送')}</span>
              <span className="block text-xs text-muted-foreground">
                {t('使用 git push --force 覆盖远端分支历史')}
              </span>
            </span>
          </label>
          <DialogFooter className="pt-1">
            <Button
              data-dialog-dismiss=""
              variant="ghost"
              size="sm"
              onClick={() => setPushTarget(null)}
            >
              {t('取消')}
            </Button>
            <Button
              size="sm"
              variant={forcePush ? 'destructive' : 'default'}
              onClick={() => void confirmPush()}
            >
              {forcePush ? t('强制推送') : t('推送')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
