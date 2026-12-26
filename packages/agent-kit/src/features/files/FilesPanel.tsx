/**
 * 工作区文件面板（web 版）：左侧文件树（懒加载）+ 右侧预览 / 编辑区。
 *
 * 桌面端 Agent 的 AgentFilesPanel 在 web 上的对等能力。聊到一半想直接看 / 改工作区
 * 里的某个文件时，点顶栏的文件图标打开它。媒体（图 / 视频 / 音频）就地预览，
 * markdown / html 也有预览态（沙箱 iframe / Streamdown），纯文本 / 代码可在右侧编辑后保存
 * （Ctrl+S 或保存按钮）。
 *
 * **下载 / 定位按平台分岔**（同一个槽位二选一）：web = 下载到浏览器下载目录；
 * desktop = 在系统文件管理器里选中这个文件（后端就跑在这台机器上，够得着）。
 * 容器工作台（流程节点）两种都没有「本机路径」可依，只有下载。
 *
 * 文件树支持右键菜单（桌面）/ 长按菜单（手机）：复制 / 粘贴 / 删除 / 下载 / 定位 /
 * 复制路径 / 复制绝对路径 / 新建文件 / 新建文件夹。
 * 树内还支持键盘：Delete 删除、Ctrl(Cmd)+C 复制、Ctrl(Cmd)+X 剪切、Ctrl(Cmd)+V 粘贴、
 * Ctrl(Cmd)+A 全选；删除与粘贴都会先弹确认。
 *
 * 多选：Ctrl(Cmd)+点击加减单项、Shift+点击按可见顺序选一段（资源管理器那一套）。
 * 选中的条目是**批量操作的作用对象** —— 右键菜单、快捷键、头部按钮全都认它；
 * 顶部那颗「粘贴到根目录」按钮解决的是「根目录本身没有条目可右键」的死角。
 *
 * 右侧打开的文件标签也支持右键菜单（浏览器标签那一套）：关闭 / 关闭其他 / 关闭右侧 /
 * 关闭左侧 / 关闭全部。其中只要有关不掉的脏标签，就整批走「先确认再关」。
 *
 * ## 窄容器 = 一次一屏（上下钻）
 *
 * 容器宽度窄于 `FILES_SINGLE_PANE_BELOW_WIDTH`（见 `lib/files-pane-width`）时不再并排两栏，
 * 而是「文件树整屏 ↔ 内容整屏」二选一：点文件翻到内容页，内容页左上角的「←」退回树。
 * 判据是**面板自己的宽度**（`useContainerWidth` 实测），因此手机与「宽屏上被拖窄的侧栏 /
 * 流程节点面板」走同一条路 —— 挤不挤取决于这块地方有多宽，与屏幕多大无关。
 *
 * ⚠️ 输入方式（右键菜单 / 长按 / 行尾「更多操作」）**另按 `isMobile` 判**：窄容器桌面端
 * 不该因为「窄」而丢掉右键。布局看宽度、交互看输入方式，两者别混成一个开关。
 */
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { t } from '@fizz/i18n'
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type TouchEvent as ReactTouchEvent
} from 'react'
import {
  AtSign,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  Download,
  FilePenLine,
  FilePlus2,
  FileSymlink,
  Files,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  GitBranch,
  History,
  ListX,
  Loader2,
  LocateFixed,
  PanelLeftClose,
  PanelRightClose,
  Pencil,
  RefreshCw,
  Scissors,
  Search,
  Eye,
  EyeOff,
  SquareTerminal,
  SquareX,
  Trash2,
  Upload,
  X
} from 'lucide-react'
import { toast } from 'sonner'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@fizz/ui/dropdown-menu'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { ResizeHandle } from '@fizz/agent-kit/shared/components/ResizeHandle'
import { SegmentedToggle } from '@fizz/agent-kit/shared/components/SegmentedToggle'
import {
  MobileEntryMoreButton,
  MobileFilesHeaderActions,
} from '@fizz/agent-kit/features/files/MobileFilesControls'
import { PanelTab } from '@fizz/agent-kit/shared/components/PanelTab'
import { RowActionButton } from '@fizz/agent-kit/shared/components/RowAction'
import { useChoose, useConfirm } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import { askTabCloseGuards, registerTabCloseGuard } from '@fizz/agent-kit/shared/lib/tab-close'
import { useContainerWidth } from '@fizz/agent-kit/features/chat/SidePanel'
import { treeIndent } from '@fizz/agent-kit/shared/lib/tree-indent'
import { collectUploadDrop, isUploadFileDrag, uploadDropDirectory } from '@fizz/agent-kit/features/files/file-upload-drop'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import {
  FILES_PANE_DEFAULT_WIDTH_CSS,
  FILES_PANE_MAX_WIDTH_CSS,
  FILES_PANE_MIN_WIDTH,
  FILES_SINGLE_PANE_BELOW_WIDTH,
  defaultFilesPaneWidth,
  maxFilesPaneWidth,
  setFilesPaneWidth,
  useFilesPaneWidth
} from '@fizz/agent-kit/shared/lib/files-pane-width'
import { setWordWrap, useLineNumbers, useWordWrap } from '@fizz/agent-kit/shared/lib/editor-view-prefs'
import { setFilesPaneCollapsed, useFilesPaneCollapsed } from '@fizz/agent-kit/shared/lib/files-pane-collapsed'
import { FileTextActions } from '@fizz/agent-kit/features/files/FileTextActions'
import type { PluginFileOpenerView } from '@fizz/contracts/agent-api'
import { OpenWithDialog } from '@fizz/agent-kit/features/files/OpenWithDialog'
import { findFileOpener, findFilePreview, getFileOpeners, matchingFileOpeners, useFileOpeners } from '@fizz/agent-kit/shared/lib/file-openers'
import { previewKindOf, isEditable, isMediaKind, hasDualView, canOpenInPreview } from '@fizz/agent-kit/shared/lib/preview'
import {
  type FilesSource,
  workspaceSource
} from '@fizz/agent-kit/features/files/files-source'
import { notifyWorkspaceFsChanged } from '@fizz/agent-kit/shared/lib/fs-changed'
import { FilesPanelBodies } from '@fizz/agent-kit/features/files/FilesPanelBodies'
import { planFileReload, preloadImage } from '@fizz/agent-kit/features/files/file-refresh'
import { defaultFileViewMode } from '@fizz/agent-kit/shared/lib/preview'
import { FilesPanelOverlays } from '@fizz/agent-kit/features/files/FilesPanelOverlays'
import type { Clipboard, DiffTab, MenuAction, NameDialogText, OpenTab } from '@fizz/agent-kit/features/files/files-panel-types'
import type { FileRevealTarget } from '@fizz/agent-kit/features/files/file-reveal-channel'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import {
  SaveFileDialog,
  type SaveFileDirSource,
  type SaveFileResult
} from '@fizz/agent-kit/features/file-manager/SaveFileDialog'
import { diffRefreshIsNoop, showsDiffPlaceholder } from '@fizz/agent-kit/features/files/git-diff-tab'
import type { CommitDiffOpenTarget } from '@fizz/agent-kit/features/git/GitHistory'
import { parseUnifiedDiff } from '@fizz/agent-kit/shared/lib/diff'
import { isImageDiffPath } from '@fizz/agent-kit/features/git/image-diff-state'
import {
  consumeOpenFileRequest,
  matchesOpenFileRequest,
  openWorkspaceFileWithPlugin,
  useOpenFileRequest
} from '@fizz/agent-kit/features/files/open-file'
import {
  consumeFilesContentSearch,
  useFilesContentSearchRequest
} from '@fizz/agent-kit/features/files/content-search-request'
import { scheduleContentSearch } from '@fizz/agent-kit/features/files/content-search-run'
import { useShowIgnored, setShowIgnored } from '@fizz/agent-kit/shared/lib/fs-tree-prefs'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { AgentFsEntry, FsContentSearchFile, FsContentSearchHit, FsContentSearchResult, FsListResult, FsSearchHit, FsSearchResult } from '@fizz/contracts/agent-api'
import type { GitChange } from '@fizz/git'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@fizz/ui/context-menu'
import { useIsMobile } from '@fizz/agent-kit/shared/hooks/useIsMobile'
import { useTabScroll } from '@fizz/agent-kit/shared/hooks/use-tab-scroll'
import { getAgentHostOrNull } from '@fizz/agent-client/host'
// 只有要区分「409 = 同名冲突」这一种错误，才需要摸到 api 层的错误类型
import { ApiError } from '@fizz/agent-client/api'
import { actionLabels, LinkDialog, runLinkAction, type LinkAction } from '../file-browser/LinkIcon'
import { linkKind, repeatsAncestor } from '../file-browser/file-link'
import { FileTypeIcon, TreeRow, type TouchHandlers } from '@fizz/agent-kit/features/files/FileTreeRow'
import { ContentSearchResults } from '@fizz/agent-kit/features/files/ContentSearchResults'
import { FileNameSearchResults } from '@fizz/agent-kit/features/files/FileNameSearchResults'
import { MIN_FILE_NAME_SEARCH_LENGTH, filterFileNameHitsByScope } from '@fizz/agent-kit/features/files/file-name-search'
import { AutoHideScrollbar } from '@fizz/agent-kit/shared/components/AutoHideScrollbar'
import { normalizeSearchPath } from '@fizz/agent-kit/features/files/content-search-path'
import { PaneShell, SplitFrame } from '@fizz/agent-kit/features/files/FilesPanelLayout'

interface DirState {
  open: boolean
  loading: boolean
  entries: AgentFsEntry[] | null
  /** 服务端因条目过多没列全（树里在末尾给一行提示，别让用户以为目录就这么点东西） */
  truncated?: boolean
}

/**
 * 右侧打开的一个文件标签页。每个标签**各自持有一份**内容、脏基线（`savedContent`）
 * 与视图状态，所以「改一半切去看别的文件，回来改动还在」是天然成立的。
 *
 * 用文件路径当 id：同一路径只会有一个标签，再次点开是切过去而不是重读 —— 重读会把
 * 未保存的改动冲掉。媒体标签只存可播放 URL，不存正文。
 */
/**
 * 文件标签在**关闭守卫注册表**里的 key（`file:<path>`）。
 *
 * `FilesPanel` 自己那一排文件标签不是主区域的 `panel-store` 标签（它整套多标签是组件内部
 * state），所以不复用主区域的标签 key。但关闭守卫与命令式确认弹窗是**通用机制**，这里用
 * 一个 `file:` 前缀把文件标签登记进去，`requestCloseTabs` 自己驱动 `askTabCloseGuards`
 * —— 于是「脏文件关标签先确认」与别的标签用的是同一套（`useConfirm`），不必再维护一份
 * 手写 Dialog。
 */
const fileTabKey = (path: string): string => `file:${path}`
const pathOfFileTabKey = (key: string): string => key.slice('file:'.length)

/**
 * 复制一段文本进系统剪贴板，并把结果告诉用户（右键菜单的「复制路径 / 复制绝对路径」用）。
 *
 * 走 promise 而不是 `void` 一把梭：clipboard 在非安全上下文 / 文档失去焦点时会**拒**，
 * 静默失败会让用户以为已经复制好了。
 */
function copyText(text: string, label: string): void {
  if (!text) {
    toast.error(t('没有可复制的内容'))
    return
  }
  writeClipboard(text).then(
    () => toast.success(label),
    (err: unknown) => toast.error(t('复制失败：{error}', { error: err instanceof Error ? err.message : String(err) }))
  )
}

/**
 * 树里「空白区域」的判定：滚动容器本身，以及列表末尾那块留白（标了 `data-fs-blank`）。
 *
 * 行首的缩进区**不算**空白 —— 它是行元素自己的一部分，右键那里弹的是那一行的菜单。
 */
function isBlankAreaTarget(target: EventTarget | null, container: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.dataset === 'undefined') return false
  return el === container || el.dataset.fsBlank !== undefined
}


export function FilesPanel({
  app,
  workspaceId,
  panelKey,
  source,
  visible = true,
  reloadNonce = 0,
  onOpenFile,
  onInsertFile,
  onInsertSnippet,
  onOpenInTerminal
}: {
  app?: AgentApp
  /** 这个面板固定服务的工作区（按会话各挂一套：面板常驻，工作区不会中途变化） */
  workspaceId?: string
  /**
   * 这个面板所属标签的面板 key（`ConversationTab` 传它自己那个）。
   * 外部「打开这个文件」的请求按它认领；不传 = 这个面板不接收外部打开请求。
   */
  panelKey?: string
  /**
   * 自定义数据来源；不传则用 `app` + `workspaceId`（工作区场景）。
   * 流程节点容器改传自己的 `FilesSource`，面板其余部分完全共用。
   */
  source?: FilesSource
  /**
   * 这个面板当下是否**真露在外面**（面板收起 / 切到别的标签时为 `false`）。
   *
   * 标签内容一律**常挂载**（收起只是把宽度裁到 0 / `hidden`，见 `SidePanel` 文件头），
   * 所以「又露出来」是唯一的「用户重新打开了一次」信号 —— 不复位就永远看不到挂出之后
   * 别人写进来的文件（树停在挂出那一刻的快照上，得手动点刷新）。与 `GitPanel` 的
   * 同名 prop 一个语义。默认 `true`：不声明可见性的调用方（流程节点容器）保持原行为。
   */
  visible?: boolean
  /** SidePanel context-menu refresh request; refreshes loaded tree nodes without resetting open documents. */
  reloadNonce?: number
  /** 窄容器里点开文件后通知宿主收起侧栏（手机端用） */
  onOpenFile?: () => void
  /** 将工作区相对路径作为文件 / 文件夹点名插入本面板所属标签的输入框。 */
  onInsertFile?: (path: string, kind: 'file' | 'dir') => void
  /** 把编辑器 / diff 选区作为代码片段插入会话输入框。 */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  /**
   * 在终端中打开某个目录（文件夹右键 / 文件树空白处 = 根目录）。
   * 传的是该目录的绝对路径；不传 = 这个宿主不支持（容器型项目 / 流程节点面板不传）。
   */
  onOpenInTerminal?: (absoluteDir: string) => void
}) {
  const reduceMotion = useReducedMotion()
  const [dirs, setDirs] = useState<Record<string, DirState>>({})
  const pendingMentionRef = useRef<{ path: string; kind: 'file' | 'dir' } | null>(null)
  // 等菜单释放焦点后再移交给输入框，键盘选菜单也不能被默认回焦抢回文件树。
  const finishMenuFocus = (restore: boolean): boolean => {
    const mention = pendingMentionRef.current
    if (mention === null) return restore
    pendingMentionRef.current = null
    onInsertFile?.(mention.path, mention.kind)
    return false
  }

  /**
   * 「折叠所有目录」按钮的状态：`null` = 现在没被按钮折叠过（按钮显示「折叠所有」）；
   * 非 `null` = 上次折叠**前**正展开着的那些目录路径，按钮改成「展开」，点一下原样还原。
   *
   * 记快照而不是「展开全部」：用户往往只展开自己关心的几条分支，折叠一下再点回来，
   * 期望的是回到他摆的那个样子，而不是整棵树全炸开（那样反而更难找回刚才的位置）。
   *
   * 还原是**纯视图操作**（不重拉）：折叠本身也没清条目，展开回来内容是折叠前那份；
   * 要拿磁盘上的最新内容点「刷新」（与行首箭头展开会重拉不同，这里刻意选了「零闪烁」）。
   */
  const [collapsedFrom, setCollapsedFrom] = useState<string[] | null>(null)

  /**
   * 左侧文件列表面板的宽度（可拖）。
   *
   * `storedPaneWidth` 为 `null` = 用户没拖过 → 按**容器**宽度现场算（原来写死的
   * `md:w-60` 断的是视口宽度，侧栏被拖窄时会把编辑区挤没，见 `lib/files-pane-width`）。
   *
   * ⚠️ 这个数值只给拖拽条当起点 / 上下限用；左栏实际宽度的 `style` 用
   * `FILES_PANE_DEFAULT_WIDTH_CSS` / `FILES_PANE_MAX_WIDTH_CSS` 让浏览器按当前容器同帧
   * 解析 —— 拿这里晚一帧的 `containerWidth` 去算像素，拖侧栏时右栏会先变宽再回弹。
   */
  const storedPaneWidth = useFilesPaneWidth()
  const [containerRef, containerWidth] = useContainerWidth()
  const paneMaxWidth = maxFilesPaneWidth(containerWidth)
  const treePaneWidth = Math.min(storedPaneWidth ?? defaultFilesPaneWidth(containerWidth), paneMaxWidth)

  /** 编辑器视图偏好（自动换行 / 行号）：开关在本面板标签条右侧，偏好落盘 */
  const wordWrap = useWordWrap()
  const lineNumbers = useLineNumbers()

  /** 文件文档继续按路径保存状态，并保留未保存关闭确认。 */
  const [tabs, setTabs] = useState<OpenTab[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  /** Diff 是虚拟文档，按路径与暂存状态分别标识。 */
  const [diffTabs, setDiffTabs] = useState<DiffTab[]>([])
  const [activeDiffKey, setActiveDiffKey] = useState<string | null>(null)
  const [tabOrder, setTabOrder] = useState<string[]>([])

  /** 目录（树）加载失败的错误 —— 与某个文件标签自己的读写错误是两码事 */
  const [loadError, setLoadError] = useState<string | null>(null)
  /** 搜索：模式（文件名 / 内容）+ 输入 / 结果；`resultQuery` 是**产出当前结果**的查询（高亮与定位都读它） */
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchMode, setSearchMode] = useState<'filename' | 'content'>('filename')
  const [searchQuery, setSearchQuery] = useState('')
  /** 搜索范围（相对工作区根的目录；空 = 整个工作区）。目录右键「在此目录中搜索」会填它。 */
  const [searchPath, setSearchPath] = useState('')
  const [searching, setSearching] = useState(false)
  const [searchResult, setSearchResult] = useState<FsContentSearchResult | null>(null)
  const [resultQuery, setResultQuery] = useState('')
  const [nameResult, setNameResult] = useState<FsSearchResult | null>(null)
  const [nameResultQuery, setNameResultQuery] = useState('')
  const searchRunRef = useRef<ReturnType<typeof scheduleContentSearch> | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  /** 待确认刷新的脏标签：刷新要用磁盘上的最新内容覆盖本地未保存的改动，先问一句 */
  const [pendingReload, setPendingReload] = useState<string | null>(null)
  /** 图片放大预览的源（null = 关着）；点预览区里的图片时设成它的 URL */
  const [imageZoomSrc, setImageZoomSrc] = useState<string | null>(null)
  /** 正在另存的草稿标签 path（null = 另存弹窗关着） */
  const [saveDialogPath, setSaveDialogPath] = useState<string | null>(null)
  const savingDraftContentRef = useRef('')
  const draftSeqRef = useRef(0)
  const revealSeqRef = useRef(0)
  const [revealRequest, setRevealRequest] = useState<
    (FileRevealTarget & { path: string }) | null
  >(null)

  /** 当前激活的标签（没打开任何文件时为 null） */
  const activeTab = tabs.find((t) => t.path === activeId) ?? null
  /** 读盘回来时拿最新标签状态（判断读盘期间用户有没有又编辑 / 标签是否已关） */
  const tabsRef = useRef(tabs)
  tabsRef.current = tabs
  /** 每个标签的刷新请求序号：连点多次时只让最后一次响应写回 */
  const reloadSeqRef = useRef(new Map<string, number>())
  const activeDiff = diffTabs.find((tab) => tab.key === activeDiffKey) ?? null
  /** 右下角「定位当前文件」要定位的树内路径：草稿没有磁盘位置，不参与 */
  const activeTreePath = activeTab && !activeTab.draft ? activeTab.path : activeDiff?.path ?? null

  const rightFileTabKey = (path: string): string => JSON.stringify(['file', path])
  const gitDiffTabKey = (path: string, staged: boolean): string =>
    JSON.stringify(['git-diff', staged ? 'staged' : 'worktree', path])
  /** 历史提交里的文件 diff：同一个文件在不同提交里是**不同**标签（diff 内容不同） */
  const commitDiffTabKey = (hash: string, path: string): string =>
    JSON.stringify(['commit-diff', hash, path])
  const activateFile = (path: string | null): void => {
    setActiveDiffKey(null)
    setActiveId(path)
  }
  const activateDiff = (key: string): void => {
    setActiveId(null)
    setActiveDiffKey(key)
  }

  /**
   * 外部「打开这个文件」的请求（消息下方的文档入口发来的，见 `features/files/open-file.ts`）。
   * 只认**自己这个工作区**的那一条 —— 各会话各挂一套面板，同时活着的可能不止一套。
   */
  const openRequest = useOpenFileRequest()
  const fileOpeners = useFileOpeners()
  const [openWithEntry, setOpenWithEntry] = useState<AgentFsEntry | null>(null)

  /** 文件树滚动容器：定位当前文件时用来找行并滚进视口 */
  const treeListRef = useRef<HTMLDivElement | null>(null)
  const activeStripKey = activeId ? rightFileTabKey(activeId) : activeDiffKey
  /**
   * 文件标签条的溢出检测 / 左右滚动箭头 / 激活标签滚回可视区 —— 与主区域
   * `PanelGroupHeader` 共用同一份实现（`useTabScroll`），两边行为保持一致。
   */
  const tabScroll = useTabScroll(activeStripKey)

  const activateTabKey = (
    key: string | null,
    fileTabs: OpenTab[] = tabs,
    gitTabs: DiffTab[] = diffTabs
  ): void => {
    if (!key) {
      activateFile(null)
      return
    }
    const file = fileTabs.find((tab) => rightFileTabKey(tab.path) === key)
    if (file) {
      activateFile(file.path)
      return
    }
    if (gitTabs.some((tab) => tab.key === key)) activateDiff(key)
  }

  /** 就地改一个标签（找不到就忽略）；读文件 / 保存 / 切视图的异步收尾都走它 */
  const patchTab = (path: string, patch: Partial<OpenTab>): void =>
    setTabs((prev) => prev.map((t) => (t.path === path ? { ...t, ...patch } : t)))

  /**
   * 关掉一批标签。当前标签若在其中，激活被关位置右侧的第一个（没有则取最后一个）；
   * 全关完了就回到「未打开文件」空态。
   */
  const closePanelTabsNow = (paths: string[], diffKeys: string[]): void => {
    const killFiles = new Set(paths)
    const killDiffs = new Set(diffKeys)
    const nextFiles = tabs.filter((tab) => !killFiles.has(tab.path))
    const nextDiffs = diffTabs.filter((tab) => !killDiffs.has(tab.key))
    const removedKeys = new Set([...paths.map(rightFileTabKey), ...diffKeys])
    const remainingOrder = tabOrder.filter((key) => !removedKeys.has(key))
    setTabs(nextFiles)
    setDiffTabs(nextDiffs)
    setTabOrder(remainingOrder)
    if (activeStripKey && removedKeys.has(activeStripKey)) {
      const index = tabOrder.indexOf(activeStripKey)
      const fallbackKey = remainingOrder[Math.min(Math.max(index, 0), remainingOrder.length - 1)] ?? null
      activateTabKey(fallbackKey, nextFiles, nextDiffs)
    }
  }

  const closeTabs = (paths: string[]): void => closePanelTabsNow(paths, [])
  const closeDiffTab = (key: string): void => closePanelTabsNow([], [key])

  /**
   * 请求关闭一批标签（关闭按钮 / 标签右键菜单 / 中键共用）：先**逐个**问这批文件标签的
   * 关闭守卫（脏标签会弹「丢弃并关闭」确认），再关掉放行的那些。取消的那个留着，继续问下一个。
   *
   * 传入的路径里不存在的直接忽略。守卫与命令式确认都是通用机制（见 `tab-close.ts` /
   * `ConfirmProvider`），本文件只负责驱动。
   */
  const requestCloseTabs = async (paths: string[]): Promise<void> => {
    const targets = paths.filter((p) => tabs.some((t) => t.path === p))
    if (targets.length === 0) return
    const approved = await askTabCloseGuards(targets.map(fileTabKey))
    if (approved.length === 0) return
    closeTabs(approved.map(pathOfFileTabKey))
  }

  /** 混合关闭文件与 diff 时，只询问脏文件，再一并关闭获准的标签。 */
  const requestClosePanelTabs = async (keys: string[]): Promise<void> => {
    const filePaths = keys.flatMap((key) => {
      const tab = tabs.find((item) => rightFileTabKey(item.path) === key)
      return tab ? [tab.path] : []
    })
    const diffKeys = keys.filter((key) => diffTabs.some((tab) => tab.key === key))
    const approved = filePaths.length
      ? await askTabCloseGuards(filePaths.map(fileTabKey))
      : []
    closePanelTabsNow(approved.map(pathOfFileTabKey), diffKeys)
  }

  /** 关闭单个标签 */
  const requestCloseTab = (path: string): void => {
    void requestCloseTabs([path])
  }

  /**
   * 为每个打开的文件标签登记关闭守卫：未落盘的草稿和有改动的文件都要先确认。
   * 草稿用显示名提示用户，不能把内部的临时路径显示在确认框里。
   * 守卫读的是最新脏状态（走 ref），所以只随「打开了哪些路径」变化
   * 重登记，编辑内容本身不触发重登记。
   */
  const t = useT()
  const confirm = useConfirm()
  const choose = useChoose()
  const unsavedNamesRef = useRef<Map<string, string>>(new Map())
  const unsavedNames = new Map<string, string>()
  for (const tab of tabs) {
    if (tab.draft || tab.content !== tab.savedContent) {
      unsavedNames.set(tab.path, tab.draft?.name ?? tab.path.split('/').pop() ?? tab.path)
    }
  }
  unsavedNamesRef.current = unsavedNames
  const tabPathsKey = tabs.map((t) => t.path).join('\n')
  useEffect(() => {
    const paths = tabPathsKey ? tabPathsKey.split('\n') : []
    const disposers = paths.map((path) =>
      registerTabCloseGuard(fileTabKey(path), {
        beforeClose: async () => {
          const name = unsavedNamesRef.current.get(path)
          if (name === undefined) return 'close'
          const ok = await confirm({
            title: t('关闭未保存的文件？'),
            description: t('「{name}」有未保存的改动，关闭标签会丢弃它们。', { name }),
            confirmLabel: t('丢弃并关闭'),
            destructive: true
          })
          return ok ? 'close' : 'cancel'
        }
      })
    )
    return () => disposers.forEach((d) => d())
  }, [tabPathsKey, confirm, t])

  /**
   * 重新从磁盘拉取一个已打开标签的内容（标签条上的刷新按钮）：文件与磁盘不一致时用它拉最新的
   * （Agent 改过文件之后最常见）。拉回来的内容同时写进 `savedContent`，标签回到「干净」。
   *
   * **无感刷新**：不置 `loading` / `mediaLoading`，也不清空正在显示的内容 —— 旧内容一直留在
   * 屏幕上，新内容到手才原地替换（内容没变时一个字段都不动）；读盘失败也只 toast 报错，
   * 不拿整页错误把用户正在看的东西顶掉。以前先置 `loading: true` 会把编辑器 value 清空 /
   * 预览换成转圈，读完再换回来，看着就是「闪一下」。
   */
  const reloadTab = async (path: string, confirmedContent?: string): Promise<void> => {
    if (!fsSource) return
    const tab = tabs.find((t) => t.path === path)
    if (!tab || tab.draft) return
    const startedClean = tab.content === tab.savedContent
    const seq = (reloadSeqRef.current.get(path) ?? 0) + 1
    reloadSeqRef.current.set(path, seq)
    const isLatest = (): boolean => reloadSeqRef.current.get(path) === seq
    const name = path.split('/').pop() ?? path
    const fail = (err: unknown): void => {
      toast.error(t('刷新失败：{error}', { error: err instanceof Error ? err.message : String(err) }))
    }
    if (isMediaKind(tab.kind) || findFilePreview(path, getFileOpeners(), tab.selectedOpener)) {
      try {
        // 媒体标签没有正文，只有可播放 URL；重新取一次即可（二进制箱里也可能被改动）
        const url = await fsSource.mediaUrl(path)
        if (!isLatest()) return
        if (!url) {
          fail(new Error(t('预览加载失败')))
          return
        }
        // 图片先把新 URL 解码好再换，避免 src 一换先闪一帧空白；视频 / 音频保持旧源到新 URL 就绪
        if (tab.kind === 'image') await preloadImage(url)
        if (!isLatest()) return
        patchTab(path, { mediaUrl: url, mediaLoading: false, error: null })
      } catch (err) {
        if (!isLatest()) return
        fail(err)
      }
      return
    }
    try {
      const file = await fsSource.read(path)
      if (!isLatest()) return
      const latest = tabsRef.current.find((t) => t.path === path)
      if (!latest || latest.draft) return
      const overwriteDirty = confirmedContent !== undefined && !startedClean
      const outcome = planFileReload(latest, file?.content ?? null, {
        overwriteDirty,
        ...(confirmedContent !== undefined ? { confirmedContent } : {})
      })
      if (outcome.kind === 'read-error') return fail(new Error(t('文件读取失败，已保留原内容')))
      if (outcome.kind === 'keep-edits') return
      if (outcome.kind === 'apply') patchTab(path, outcome.patch)
      toast.success(t('已刷新 {name}', { name }))
    } catch (err) {
      if (!isLatest()) return
      fail(err)
    }
  }

  /** 点刷新按钮：脏标签先弹确认（刷新会丢掉未保存的改动），干净的直接拉 */
  const requestReload = (path: string): void => {
    const tab = tabs.find((t) => t.path === path)
    if (!tab || tab.draft) return
    if (tab.content !== tab.savedContent) setPendingReload(path)
    else void reloadTab(path)
  }

  /**
   * 按「路径映射」就地改写**所有已打开标签**与激活项（移动 / 重命名完成后调用）。
   * 只改路径：内容与脏基线不动 —— 搬家 / 改名不改变内容，未保存的改动照旧留着；
   * 命中的路径若开在「被移动 / 被改名的目录」里（前缀匹配），一并跟到新位置。
   */
  const remapPaths = (remap: (p: string) => string): void => {
    setTabs((prev) => prev.map((t) => (t.path === remap(t.path) ? t : { ...t, path: remap(t.path) })))
    setActiveId((cur) => (cur ? remap(cur) : cur))
    setTabOrder((current) => current.map((key) => {
      const tab = tabs.find((item) => rightFileTabKey(item.path) === key)
      return tab ? rightFileTabKey(remap(tab.path)) : key
    }))
  }

  // ---- 剪贴板（复制 / 粘贴）----
  const [clipboard, setClipboard] = useState<Clipboard | null>(null)

  /**
   * 选中的条目（单选 / Ctrl 点选 / Shift 范围选）—— 所有批量的键鼠操作都作用于它：
   * Delete 删除、Ctrl+C/X 复制剪切、Ctrl+V 以它为落点、右键菜单也认它。
   *
   * 与 `activeId`（右侧正打开的标签）是两回事：点目录只选中 / 展开，不会打开它。
   * 顺序与加入顺序一致，`shift` 范围选的锚点单独记在 `anchorPathRef` 里。
   */
  const [selection, setSelection] = useState<AgentFsEntry[]>([])
  /** Shift 范围选的锚点（上一次非 shift 点击的条目路径） */
  const anchorPathRef = useRef<string | null>(null)

  // ---- 手机菜单（底部动作抽屉）----
  const [mobileMenuEntry, setMobileMenuEntry] = useState<AgentFsEntry | null>(null)

  // ---- 删除确认弹窗（支持多选，空数组 = 关着）----
  const [linkEntry, setLinkEntry] = useState<AgentFsEntry | null>(null)
  const [deletingEntries, setDeletingEntries] = useState<AgentFsEntry[]>([])

  // ---- 粘贴确认弹窗----
  const [pastingDir, setPastingDir] = useState<string | null>(null)

  // ---- 命名弹窗：新建（文件 / 文件夹）与重命名共用一套 UI，靠 mode 区分 ----
  const [nameDialog, setNameDialog] = useState<
    | { mode: 'create'; kind: 'file' | 'folder'; dir: string }
    | { mode: 'rename'; path: string }
    | null
  >(null)
  const [nameInput, setNameInput] = useState('')
  const [nameBusy, setNameBusy] = useState(false)

  // ---- 上传文件（由数据源 upload 能力决定，Web / desktop 共用）----
  /** 隐藏的「选文件」input：`openUploadPicker` 先记目标目录，再由它的 onChange 收文件 */
  const uploadInputRef = useRef<HTMLInputElement>(null)
  /** 本次选文件要落到哪个目录（'' = 根目录）；`null` = 没有在等选择 */
  const [uploadTarget, setUploadTarget] = useState<string | null>(null)
  /** 还没上传的文件（正在传 / 等待重试）；空数组 = 空转 */
  const [uploading, setUploading] = useState<File[]>([])
  /** 同一帧连放两次也不能启动两批上传；状态更新之前先用 ref 上闸。 */
  const uploadBusyRef = useRef(false)
  /** null = 没在拖；空串 = 上传到根目录。 */
  const [uploadDropDir, setUploadDropDir] = useState<string | null>(null)
  /** 同名冲突待确认：目标目录 + 与磁盘上同名的那些文件（用户点「覆盖」才真传） */
  const [uploadConflict, setUploadConflict] = useState<{ dir: string; files: File[] } | null>(null)

  /**
   * `isMobile`（视口 <768px）**只表示「手指 + 没有右键」**：行尾那颗「更多操作」按钮、
   * 长按菜单、行上的触摸手势，以及不给条目裹右键菜单 —— 那些是**输入方式**的判据。
   *
   * ⚠️ 别拿它当布局判据（曾经如此，见 `singlePane`）：窄屏上并排两栏确实挤，但「挤」的
   * 成因是**面板自己的宽度**，不是屏幕宽度 —— 宽屏上把面板 / 侧栏拖窄到 400px，一样挤。
   */
  const isMobile = useIsMobile()

  /**
   * 是否用「一次一屏」的单栏形态（上下钻）。
   *
   * 判据是**容器宽度**（`containerWidth`，面板自身实测），阈值 `FILES_SINGLE_PANE_BELOW_WIDTH`：
   * 窄到这个程度时并排两栏两边都在省略号里挣扎，不如让文件树 / 内容各占一整屏、点开文件翻页。
   *
   * 覆盖两种窄法，正是上一版只认视口漏掉的那种：
   * - **手机**：面板整屏也就 ~390px（视口窄 → 容器必然更窄）；
   * - **宽屏上的窄容器**：流程节点工作台 380px 的节点面板、被拖窄的侧栏 —— 屏幕宽不宽与
   *   这块地方放不放得下两栏毫无关系（旧注释以「手边有鼠标键盘」为由刻意放过它们，
   *   但鼠标键盘并不能把 380px 变宽）。
   *
   * ⚠️ `containerWidth > 0`：宽度没量到之前（首帧）不能判成单栏。`useContainerWidth` 在 ref
   * 挂载时就同步量一次（提交阶段，早于绘制），所以不会有「先并排闪一下再收起」。
   */
  const singlePane = containerWidth > 0 && containerWidth < FILES_SINGLE_PANE_BELOW_WIDTH

  /**
   * 两栏形态就是普通 flex：左栏固定像素宽（`treePaneWidth`）、右栏 `flex-1` 吃剩余。
   * 不再用 `ResizablePanelGroup` —— 它按百分比分配宽度，容器拖宽时右栏会先跟着变宽、
   * 下一帧才被纠回（看起来就是拖侧栏时右侧内容闪一下回弹，见 `FilesPanelLayout`）。
   */
  const split = containerWidth > 0 && !singlePane

  /**
   * 左侧文件列表面板默认展开（状态落盘，记住用户上次的选择）。
   * 只作用于并排两栏形态：单栏形态本来就是一页整屏，不存在「左侧栏」。
   */
  const paneCollapsed = useFilesPaneCollapsed()
  const treePaneHidden = !singlePane && paneCollapsed
  const treeWidthCss = storedPaneWidth === null ? FILES_PANE_DEFAULT_WIDTH_CSS : `${storedPaneWidth}px`
  const toggleTreeLabel = paneCollapsed ? t('展开文件列表') : t('收起文件列表')

  /** 双击拖拽条：清掉记忆值，回到「按容器算的默认宽」 */
  const resetTreePaneWidth = (): void => {
    setFilesPaneWidth(0)
  }

  /**
   * 单栏形态下停在哪一页：`'tree'` 文件树整屏（默认，也是「返回」回到的那页）、
   * `'file'` 文件内容整屏。
   *
   * 与 `MobileSettingsPanel` 的 `menuOpen` 同一套做法：**选中项不跟着重置** —— 从文件退回来再点
   * 进去，还停在原来那个文件上，不会一路退回根目录（`tabs` / `activeId` 本来就留着）。
   *
   * 名字里不带 `mobile`：形态判据是容器宽度（见 `singlePane`），窄容器桌面端同样走这条路。
   */
  const [pane, setPane] = useState<'tree' | 'file'>('tree')

  const diffTabsRef = useRef(diffTabs)
  diffTabsRef.current = diffTabs
  const diffRequestsRef = useRef(new Map<string, number>())

  /**
   * 将 Git diff 读入预览标签；用序号丢弃快速切换后过期的响应。
   *
   * **已有内容时是静默刷新**：面板会周期性地（`GitPanel` 的轮询 / fs 变更回调）把打开的
   * diff 全部重拉一遍。以前每次都先置 `loading: true`，右侧于是每几秒换成「读取 diff…」
   * 占位再换回来 —— 整块 diff 被卸载重挂，看着就是闪一下、滚动位置也回顶。现在只有
   * **首次打开**（还没有 hunks）才显示占位；原文没变时连 state 都不动。
   */
  const loadGitDiff = async (tab: Pick<DiffTab, 'key' | 'path' | 'staged' | 'deleted'>): Promise<void> => {
    if (isImageDiffPath(tab.path)) {
      setDiffTabs(current => current.map(item => item.key === tab.key ? {
        ...item, deleted: tab.deleted, loading: false, error: null, hunks: [], imageRevision: (item.imageRevision ?? 0) + 1
      } : item))
      return
    }
    const request = (diffRequestsRef.current.get(tab.key) ?? 0) + 1
    diffRequestsRef.current.set(tab.key, request)
    const before = diffTabsRef.current.find((item) => item.key === tab.key)
    if (showsDiffPlaceholder(before)) {
      setDiffTabs((current) => current.map((item) =>
        item.key === tab.key ? { ...item, deleted: tab.deleted, loading: true, error: null } : item
      ))
    }
    try {
      if (!app || !workspaceId) throw new Error(t('工作区不可用'))
      const result = await app.gitDiff(workspaceId, tab.path, tab.staged)
      if (diffRequestsRef.current.get(tab.key) !== request) return
      // 原文一样就一个字段都不动：`setDiffTabs` 换个新数组同样会把整块 diff 重渲染一遍
      const current = diffTabsRef.current.find((item) => item.key === tab.key)
      if (current && diffRefreshIsNoop(current, result.diff, tab.deleted)) return
      setDiffTabs((current) => current.map((item) =>
        item.key === tab.key
          ? {
              ...item,
              deleted: tab.deleted,
              diffText: result.diff,
              hunks: parseUnifiedDiff(result.diff),
              loading: false,
              error: null
            }
          : item
      ))
    } catch (error) {
      if (diffRequestsRef.current.get(tab.key) !== request) return
      // 已经有内容时刷新失败：留着旧内容，别拿错误页把用户正在看的东西顶掉
      // （轮询失败是常态：文件正在被写时 `git diff` 可能短暂报错，下一次轮询就恢复了）
      const current = diffTabsRef.current.find((item) => item.key === tab.key)
      if (current && current.hunks !== null) return
      setDiffTabs((current) => current.map((item) =>
        item.key === tab.key
          ? { ...item, loading: false, error: error instanceof Error ? error.message : String(error) }
          : item
      ))
    }
  }

  const openGitDiff = (path: string, staged: boolean, deleted: boolean): void => {
    const key = gitDiffTabKey(path, staged)
    const existing = diffTabs.find((tab) => tab.key === key)
    const tab: DiffTab = existing
      ? { ...existing, deleted }
      : { key, path, staged, deleted, hunks: null, diffText: null, loading: true, error: null }
    if (!existing) {
      setDiffTabs((current) => current.some((item) => item.key === key) ? current : [...current, tab])
      setTabOrder((current) => current.includes(key) ? current : [...current, key])
    }
    activateDiff(key)
    setPane('file')
    void loadGitDiff(tab)
  }

  const refreshOpenGitDiffs = (changes?: readonly GitChange[]): void => {
    for (const tab of diffTabsRef.current) {
      // 历史提交的 diff 是只读快照：工作区怎么变都不该重拉（重拉会拿当前工作区的 diff 顶掉它）
      if (tab.commit) continue
      const change = changes?.find((item) => item.path === tab.path)
      const deleted = changes === undefined
        ? tab.deleted
        : !!change && (tab.staged ? change.index === 'D' : change.worktree === 'D')
      void loadGitDiff({ ...tab, deleted })
    }
  }

  /**
   * 打开历史提交里某个文件的 diff。
   *
   * 内容由 `GitHistory` 从已取回的提交 diff 里切好一起送进来（`hunks`），这里**不再请求**：
   * 提交是既成事实，内容永远不变，也不需要跟着工作区轮询刷新。同一个提交的同一个文件
   * 反复点只切回原标签，不重建。
   */
  const openCommitDiff = (target: CommitDiffOpenTarget): void => {
    const key = commitDiffTabKey(target.hash, target.path)
    if (diffTabs.some((tab) => tab.key === key)) {
      activateDiff(key)
      setPane('file')
      return
    }
    const tab: DiffTab = {
      key,
      path: target.path,
      staged: false,
      // 历史里的删除项在 diff 里仍有删除片段（`-` 行），不能走「文件已删除」那条空态
      deleted: false,
      hunks: target.hunks,
      diffText: null,
      loading: false,
      error: null,
      commit: { hash: target.hash, short: target.short, label: target.label }
    }
    setDiffTabs((current) => (current.some((item) => item.key === key) ? current : [...current, tab]))
    setTabOrder((current) => (current.includes(key) ? current : [...current, key]))
    activateDiff(key)
    setPane('file')
  }

  /**
   * 数据来源：显式传的 `source` 优先，否则用 `app` + `workspaceId` 造一个。
   *
   * ⚠️ `app`（`useAgentApp`）每次渲染都返回新对象引用，所以**绝不能把它放进 memo 依赖**：
   * 否则每帧都造出新 source，下面「切来源重置整棵树」的 effect 跟着每帧重跑，AI 流式输出时
   * 文件树会一直闪烁（折叠 → 重拉根目录）。用 `appRef` 持有最新 `app`，只在真正切换
   * 「工作区 / 外部 source」时才重算，流式刷新因此不再触发重置。
   */
  const appRef = useRef(app)
  appRef.current = app
  const fsSource = useMemo(
    () => source ?? (workspaceId ? workspaceSource(() => appRef.current, workspaceId) : null),
    [source, workspaceId]
  )
  /** 连接就绪后需要重拉一次（断开重连同理）；它用布尔原语，流式期间稳定不变，不会触发闪烁 */
  const connected = app?.connected ?? false
  const rootLabel = fsSource?.rootLabel || t('工作区')

  /** 草稿「另存为」弹窗的目录来源（与文件管理器使用同一套工作区相对路径语义） */
  const saveDirSource = useMemo<SaveFileDirSource | null>(() => {
    if (!fsSource) return null
    const normalize = (dir: string): string =>
      dir
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+|\/+$/g, '')
        .replace(/\/{2,}/g, '/')
    return {
      list: async (dir) => {
        const result = await fsSource.list(normalize(dir))
        return {
          path: normalize(dir),
          entries: result.entries.map((entry) => ({
            name: entry.name,
            path: entry.path,
            isDir: entry.type === 'dir',
            isLink: entry.isLink,
            junction: entry.junction,
            linkInfo: entry.linkInfo
          }))
        }
      },
      parent: (dir) => {
        const normalized = normalize(dir)
        const at = normalized.lastIndexOf('/')
        return at < 0 ? '' : normalized.slice(0, at)
      },
      normalize,
      display: (dir) => dir || '/'
    }
  }, [fsSource])

  /**
   * 草稿标签保存成功后落成真实文件标签：目标路径已开着标签就合并过去，
   * 否则原地把草稿的 path / 内容基线改成落盘结果（保持激活项与 tabOrder 一致）。
   */
  const commitDraftTab = (draftPath: string, path: string, content: string): void => {
    const fileName = path.split('/').pop() ?? path
    const kind = previewKindOf(fileName)
    const existing = tabs.find((tab) => tab !== undefined && !tab.draft && tab.path === path && tab.path !== draftPath)
    setTabs((prev) => {
      const draft = prev.find((tab) => tab.path === draftPath)
      if (!draft) return prev
      if (existing) {
        return prev
          .filter((tab) => tab.path !== draftPath)
          .map((tab) =>
            tab.path === path
              ? { ...tab, content, savedContent: content, loading: false, saving: false, error: null }
              : tab
          )
      }
      return prev.map((tab) =>
        tab.path === draftPath
          ? {
              ...tab,
              path,
              kind,
              draft: undefined,
              content,
              savedContent: content,
              loading: false,
              saving: false,
              error: null
            }
          : tab
      )
    })
    if (existing) {
      setTabOrder((current) => current.filter((key) => key !== rightFileTabKey(draftPath)))
      activateFile(path)
    } else {
      setActiveId((current) => (current === draftPath ? path : current))
      setTabOrder((current) =>
        current.map((key) => (key === rightFileTabKey(draftPath) ? rightFileTabKey(path) : key))
      )
    }
  }

  /** 草稿另存：重名检测交给服务端原子创建；列表只用于浏览，不据它判断文件是否存在。 */
  const saveDraftAs = async (
    dir: string,
    name: string,
    overwrite: boolean
  ): Promise<SaveFileResult> => {
    if (!fsSource?.saveAs) return { ok: false, error: t('当前文件来源不可用') }
    const normalizedDir = dir
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '')
      .replace(/\/{2,}/g, '/')
    const path = normalizedDir ? `${normalizedDir}/${name}` : name
    const result = await fsSource.saveAs(path, savingDraftContentRef.current, overwrite)
    if (!result.ok) return result
    return { ok: true, path }
  }

  /**
   * 单栏形态下「内容那一屏」该不该露头（两栏形态恒为 true，两栏同时在场）。
   *
   * 由 `pane` **加上**「有没有打开文件」共同决定，而不是只认 `pane`：标签全被
   * 关掉之后还停在内容页，用户看到的是一块「未打开文件」的空白 + 一颗返回键 —— 白白挡着树。
   * 让它自动退回文件树，下面两个 `hidden` 都读这一个值，不会各判各的。
   */
  const filePaneShown = !singlePane || (pane === 'file' && tabs.length + diffTabs.length > 0)

  /**
   * 「显示被忽略的文件」开关（全局偏好，见 `lib/fs-tree-prefs`）。
   *
   * 默认**不给**这个开关的来源：忽略规则是**工作区列表接口**施加的（`DEFAULT_IGNORE_DIRS`
   * + 工作区 `.gitignore`），容器工作台 / 外部来源列的就是原样 —— 给它们放一个点了没用的
   * 按钮比没有更糟，所以只在「自己造工作区来源」时露出来。
   */
  const canShowIgnored = !source && !!workspaceId
  const showIgnored = useShowIgnored()

  /** 搜索入口的判据：只有工作区来源实现了它们（容器来源没有对应的服务端接口） */
  const canSearchContent = typeof fsSource?.searchContent === 'function'
  const canSearchFiles = typeof fsSource?.searchFiles === 'function'
  const canSearch = canSearchContent || canSearchFiles
  const activeSearchMode: 'filename' | 'content' =
    searchMode === 'filename'
      ? canSearchFiles ? 'filename' : 'content'
      : canSearchContent ? 'content' : 'filename'

  /** 输入框刚挂载时 `autoFocus` 会处理；已经开着再按快捷键 / 点目录，得手动聚焦 */
  const focusSearchInput = (): void => {
    window.setTimeout(() => searchInputRef.current?.focus(), 0)
  }

  /**
   * 打开搜索。`path` 给了就同时把搜索范围切到那个目录（目录右键「在此目录中搜索」用，默认进内容模式）。
   * 不带 path 时**保留**当前范围；`mode` 不传时保留当前模式。
   */
  const openSearch = (path?: string, mode?: 'filename' | 'content'): void => {
    // 搜索框与结果都在左侧文件列表栏里：收起状态下按快捷键先把它展开
    if (split && paneCollapsed) setFilesPaneCollapsed(false)
    if (path !== undefined) setSearchPath(path)
    setSearchMode(mode ?? (path !== undefined ? 'content' : searchMode))
    setSearchOpen(true)
    focusSearchInput()
  }

  /** 收起搜索并清空现场：下次打开是一块干净的搜索框，不会莫名停在旧范围 / 旧结果上 */
  const closeSearch = (): void => {
    setSearchQuery('')
    setSearchPath('')
    setSearchResult(null)
    setResultQuery('')
    setNameResult(null)
    setNameResultQuery('')
    setSearching(false)
    setSearchOpen(false)
  }

  /**
   * 全局快捷键（Ctrl / ⌘ + Shift + F）递来的「打开正文搜索」请求（见
   * `content-search-request.ts`）。
   *
   * 只认 `panelKey` 对得上的那一条：分屏 / 后台标签里可能同时挂着好几套文件面板，
   * 谁先跑 effect 谁弹搜索框的话，用户会看着自己这一栏毫无反应。
   *
   * 先消费再打开：不消费的话每次重渲染都会把搜索框重新打开一遍；能力不可用时也要消费掉，
   * 否则请求一直挂着，等 `fsSource` 就绪后会莫名弹一次。
   *
   * ⚠️ `openSearch` 每次渲染都是新函数，不能进依赖（每帧重跑）；它读的 setState 都是稳定的。
   */
  const contentSearchRequest = useFilesContentSearchRequest()
  useEffect(() => {
    if (!contentSearchRequest || !panelKey) return
    if (contentSearchRequest.panelKey !== panelKey) return
    consumeFilesContentSearch(contentSearchRequest.nonce)
    if (!canSearchContent) {
      toast.info(t('当前环境不支持搜索文件内容'))
      return
    }
    openSearch(undefined, 'content')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contentSearchRequest, panelKey, canSearchContent])

  /**
   * 文件 / 正文搜索：300ms 防抖，回车立即重搜，丢弃过期响应。
   *
   * 正文少于 2 个字符不发请求：单字符几乎每个文件都命中，还会让 rg 白扫一遍仓库；
   * 文件名 1 个字符即可（走缓存索引的子序列匹配）。
   * 请求开始时**不清空**旧结果 —— 列表由 `loading` 盖住，避免每次按键都闪一下空白。
   * 搜索范围与模式也参与防抖与序号：改它们等于换了一次查询，旧响应必须被丢弃。
   */
  useEffect(() => {
    const needle = searchQuery.trim()
    if (activeSearchMode === 'filename') {
      setSearchResult(null)
      setResultQuery('')
      if (!searchOpen || !canSearchFiles || needle.length < MIN_FILE_NAME_SEARCH_LENGTH) {
        setSearching(false)
        setNameResult(null)
        setNameResultQuery('')
        return
      }
      const scope = normalizeSearchPath(searchPath)
      setSearching(true)
      const search = scheduleContentSearch((isCurrent) => {
        setSearching(true)
        void (async () => {
          try {
            const res = await fsSource?.searchFiles?.(needle, { limit: 50 })
            if (!isCurrent()) return
            setNameResult(res ? { ...res, entries: filterFileNameHitsByScope(res.entries, scope) } : null)
            setNameResultQuery(needle)
            setSearching(false)
          } catch (err) {
            if (!isCurrent()) return
            setNameResult(null)
            toast.error(err instanceof Error ? err.message : String(err), { id: 'file-name-search-error' })
            setSearching(false)
          }
        })()
      })
      searchRunRef.current = search
      return () => {
        search.cancel()
        searchRunRef.current = null
      }
    }
    setNameResult(null)
    setNameResultQuery('')
    if (!searchOpen || !canSearchContent || needle.length < 2) {
      setSearching(false)
      setSearchResult(null)
      setResultQuery('')
      return
    }
    const scope = normalizeSearchPath(searchPath)
    setSearching(true)
    const search = scheduleContentSearch((isCurrent) => {
      setSearching(true)
      void (async () => {
        try {
          const res = await fsSource?.searchContent?.(needle, {
            ...(scope ? { path: scope } : {}),
            limit: 200
          })
          if (!isCurrent()) return
          setSearchResult(res ?? null)
          setResultQuery(needle)
          setSearching(false)
        } catch (err) {
          if (!isCurrent()) return
          setSearchResult(null)
          // 错误只走 toast，不在结果列表里贴内联错误条（服务端的「搜索范围不存在：x」
          // 自带一个冒号，再套「搜索失败：」就成了两个冒号，读起来很别扭）。
          // 固定 id 让连续输入期间的重复失败只更新同一条，不刷屏。
          toast.error(err instanceof Error ? err.message : String(err), { id: 'content-search-error' })
          setSearching(false)
        }
      })()
    })
    searchRunRef.current = search
    return () => {
      search.cancel()
      searchRunRef.current = null
    }
  }, [searchQuery, searchPath, searchOpen, activeSearchMode, canSearchContent, canSearchFiles, fsSource])

  /**
   * 拉取一个目录的文件列表。
   *
   * `preserveOpen`：保留目录原有的 `open` 状态（刷新用）；
   * 不传或 `false` = 加载后设为展开（首次展开 / 重新展开用）。
   *
   * 是否列被忽略的条目跟着 `showIgnored` 走（见下面的开关），一次拉取两种口径二选一。
   */
  const fetchDir = async (dir: string, preserveOpen: boolean): Promise<void> => {
    if (!fsSource) return
    setDirs((d) => {
      const open = preserveOpen ? (d[dir]?.open ?? false) : true
      return { ...d, [dir]: { open, loading: true, entries: d[dir]?.entries ?? null } }
    })
    try {
      const res = await fsSource.list(dir, canShowIgnored && showIgnored)
      setDirs((d) => {
        const open = preserveOpen ? (d[dir]?.open ?? false) : true
        return { ...d, [dir]: { open, loading: false, entries: res.entries, truncated: res.truncated } }
      })
    } catch (err) {
      setDirs((d) => {
        const open = preserveOpen ? (d[dir]?.open ?? false) : true
        return { ...d, [dir]: { open, loading: false, entries: [] } }
      })
      setLoadError(err instanceof Error ? err.message : String(err))
    }
  }

  /** 展开 / 重新展开一个目录（加载后 open=true） */
  const loadDir = (dir: string): void => { void fetchDir(dir, false) }

  const refresh = (): void => {
    // 原地刷新已加载的目录：保留展开态与现有条目（只挂 loading 转圈），整棵树不再闪烁。
    // 没有任何目录加载过时退回「拉根目录」这一条老行为。
    const loadedDirs = Object.keys(dirs).filter((dir) => dirs[dir]?.entries)
    if (loadedDirs.length === 0) void loadDir('')
    else loadedDirs.forEach((dir) => void fetchDir(dir, true))
  }

  /**
   * 新建一颗临时文件草稿标签：不先在磁盘落空文件，保存时再选目录和名字。
   * 可带初始正文（消息里的「粘贴的原文」从文件面板打开时走这里）。
   */
  const openDraftTab = (options: { name?: string; content?: string; dir?: string } = {}): void => {
    const name = options.name?.trim() || '未命名.txt'
    const content = options.content ?? ''
    const path = `\u0000draft:${++draftSeqRef.current}`
    const tab: OpenTab = {
      path,
      kind: previewKindOf(name),
      viewMode: 'edit',
      content,
      savedContent: '',
      loading: false,
      saving: false,
      mediaUrl: null,
      mediaLoading: false,
      error: null,
      draft: { name, ...(options.dir ? { dir: options.dir } : {}) }
    }
    setTabs((prev) => [...prev, tab])
    const key = rightFileTabKey(path)
    setTabOrder((prev) => (prev.includes(key) ? prev : [...prev, key]))
    activateFile(path)
    setPane('file')
    onOpenFile?.()
  }

  /**
   * 打开一个文件。已经开过的直接切过去 —— **不重读**，否则标签里未保存的改动会被冲掉。
   * 新标签先挂上去、立刻激活，再异步填内容 / 媒体 URL，读的期间不挡住其他标签。
   */
  const doOpen = async (
    entry: AgentFsEntry,
    opts: { viewMode?: OpenTab['viewMode']; selectedOpener?: PluginFileOpenerView } = {}
  ): Promise<boolean> => {
    if (!fsSource) return false
    // 独立 View 打开器保持原路由；嵌入预览留在当前文件标签，读取由 fsSource 负责。
    const selectedOpener = findFileOpener(entry.path, getFileOpeners().filter(o => o.preview || (!source && !!workspaceId)), opts.selectedOpener)
    if (!source && workspaceId && openWorkspaceFileWithPlugin(entry.path, workspaceId, { panelKey: panelKey ?? null, selectedOpener })) return true
    const pluginPreview = selectedOpener?.preview ? selectedOpener : undefined
    const kind = previewKindOf(entry.name)
    if (!pluginPreview && !canOpenInPreview(kind)) {
      toast.info(t('该文件类型不支持预览，请用本机应用打开'))
      return false
    }
    // 树加载失败留下的提示，开文件时清掉（两码事）
    setLoadError(null)

    const existing = tabs.find((t) => !t.draft && t.path === entry.path)
    if (existing) {
      if (opts.selectedOpener) {
        patchTab(entry.path, { selectedOpener, viewMode: 'preview' })
        if (pluginPreview && !existing.mediaUrl) {
          patchTab(entry.path, { mediaLoading: true })
          try {
            const url = await fsSource.mediaUrl(entry.path)
            patchTab(entry.path, { mediaUrl: url, mediaLoading: false })
          } catch (err) {
            patchTab(entry.path, { mediaLoading: false, error: String(err) })
          }
        }
      }
      if (opts.viewMode && existing.viewMode !== opts.viewMode) {
        patchTab(entry.path, { viewMode: opts.viewMode })
      }
      activateFile(entry.path)
      setPane('file')
      return true
    }

    const base: OpenTab = {
      selectedOpener,
      path: entry.path,
      kind,
      // 仅渲染/媒体文件默认预览，普通代码默认编辑；显式指定模式优先。
      viewMode: opts.viewMode ?? defaultFileViewMode(kind),
      content: '',
      savedContent: '',
      loading: false,
      saving: false,
      mediaUrl: null,
      mediaLoading: false,
      error: null
    }

    // 用函数式更新 + 去重：`tabs` 是本次渲染的快照，连点两下会看到同一份旧值，
    // 不去重就会插进两个同 path 的标签（key 撞车）
    const addTab = (tab: OpenTab): void => {
      setTabs((prev) => (prev.some((t) => !t.draft && t.path === tab.path) ? prev : [...prev, tab]))
      const key = rightFileTabKey(tab.path)
      setTabOrder((prev) => prev.includes(key) ? prev : [...prev, key])
    }

    setPane('file')
    if (isMediaKind(kind) || pluginPreview) {
      // 二进制 / 媒体：只取可播放 URL，正文不读（binary 最终落到「不支持预览」）
      addTab({ ...base, viewMode: opts.viewMode ?? 'preview', mediaLoading: true })
      activateFile(entry.path)
      const url = await fsSource.mediaUrl(entry.path)
      patchTab(entry.path, { mediaUrl: url, mediaLoading: false })
      return true
    }

    // 文本（纯源码 + svg / markdown / html 的源码形态）：先挂空标签进加载态，读回来再填
    addTab({ ...base, loading: true })
    activateFile(entry.path)
    try {
      const file = await fsSource.read(entry.path)
      patchTab(entry.path, {
        content: file?.content ?? '',
        savedContent: file?.content ?? '',
        loading: false
      })
    } catch (err) {
      patchTab(entry.path, { loading: false, error: err instanceof Error ? err.message : String(err) })
    }
    return true
  }

  /**
   * 切来源 / 切工作区：整棵树与打开的文件重来。
   *
   * 依赖里放 `fsSource` 而不是 `workspaceId` —— 容器场景没有 workspaceId，
   * 换节点时 `fsSource` 会是一个新对象，靠它就够触发重置。
   */
  useEffect(() => {
    if (!fsSource) return
    setDirs({})
    // 折叠快照跟着整棵树一起作废：它记的是上一个工作区的展开态
    setCollapsedFrom(null)
    // 换工作区 / 来源：所有标签一起作废（它们指向的是上一个工作区的文件）
    for (const [key, request] of diffRequestsRef.current) diffRequestsRef.current.set(key, request + 1)
    setTabs([])
    setDiffTabs([])
    setTabOrder([])
    activateFile(null)
    setLoadError(null)
    setClipboard(null)
    setUploadDropDir(null)
    setSelection([])
    anchorPathRef.current = null
    setMobileMenuEntry(null)
    setOpenWithEntry(null)
    setLinkEntry(null)
    setDeletingEntries([])
    setPastingDir(null)
    setNameDialog(null)
    setNameInput('')
    // 换来源 / 换工作区：树是新的，单栏形态得先回到树那一页（正停在内容页的话会是死路 ——
    // 标签已经清空，`filePaneShown` 也会把它顶回树，这里显式复位，语义更清楚）
    setPane('tree')
    void loadDir('')
    // 仅在「来源 / 连接」真正变化时重置；app 引用每帧都变，已不在依赖里，流式不闪烁
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fsSource, connected])

  /**
   * 面板**重新露出来**时刷一遍树（收起再展开 / 从 git、终端那些标签切回来）。
   *
   * 为什么必须有这一条：标签内容常挂载（见 `visible` 的注释），收起再展开不重挂组件，
   * 树就一直停在挂出那一刻 —— agent 之后写的文件看不见，用户以为是「不会自动刷新」。
   *
   * `refreshRef` 与 `GitPanel` 同一手法：`refresh` 每次渲染都是新函数且闭包里读着 `dirs`，
   * 直接进依赖会「刷新 → setState → 重渲染 → 又刷新」死循环；`visible` 是稳定原语，
   * 只在**翻面**那一次触发，拿到的就是当次渲染的最新实现。
   *
   * `wasVisible` 只为跳过首帧：挂出这个标签的第一帧 `visible` 就已经是 true，那次加载
   * 由上面那条重置 effect 负责，这里再刷等于把根目录白拉两遍。
   */
  const refreshRef = useRef(refresh)
  refreshRef.current = refresh
  const wasVisibleRef = useRef(visible)
  useEffect(() => {
    const was = wasVisibleRef.current
    wasVisibleRef.current = visible
    if (!visible || was) return
    refreshRef.current()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  const previousReloadNonceRef = useRef(reloadNonce)
  useEffect(() => {
    if (previousReloadNonceRef.current === reloadNonce) return
    previousReloadNonceRef.current = reloadNonce
    refreshRef.current()
  }, [reloadNonce])

  /**
   * 「显示被忽略」开关翻面后重拉**已加载过的目录**（只重拉它们，别把整棵树推倒）。
   *
   * 为什么不直接在开关的 onClick 里 `refresh()`：`fetchDir` 读的是本次渲染闭包里的
   * `showIgnored`，而 setState 是异步的 —— 点了以后立刻重拉，用的还是旧值，界面纹丝不动
   * （要再点一次才对）。放到 effect 里就跟在「新值已经生效」的那一次渲染后面，不会错拍。
   *
   * `ref` 只为「首帧别白拉一次」：初始值相同就跳过后面的重拉（根目录由上面那条
   * 重置 effect 负责）。开关变化不牵动 `fsSource`，两条 effect 不会互相干扰。
   */
  const showIgnoredRef = useRef(showIgnored)
  useEffect(() => {
    if (showIgnoredRef.current === showIgnored) return
    showIgnoredRef.current = showIgnored
    const loaded = Object.keys(dirs).filter((dir) => dirs[dir]?.entries)
    if (loaded.length === 0) void loadDir('')
    else loaded.forEach((dir) => void fetchDir(dir, true))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showIgnored])

  /**
   * 执行外部的「打开这个文件」请求（消息下方的文档入口 / 工具卡文件名，见
   * `features/files/open-file.ts`）。
   *
   * 复用 `doOpen` —— 于是「已经打开过就切过去、不重读」这些既有取舍自动成立
   * （重读会把标签里未保存的改动冲掉）。
   *
   * ⚠️ 三个「不消费」的分支，都是为了**别把请求白白吃掉**（吃掉了用户点一下毫无反应，
   * 且没有第二次机会）：
   * - `!fsSource`：来源还没就绪，请求留着，等它就绪后的那次渲染再开；
   * - 不是发给这个面板（`panelKey` 对不上 / `workspaceId` 对不上）：留给目标面板，
   *   这里不吃也不清；
   * - 面板没有 `panelKey`（非会话场景）：不接收外部请求。
   *
   * ⚠️ **必须放在上面那个「切来源重来」的 effect 之后**：换工作区那一帧两者会同时触发，
   * 顺序反了的话先开的标签会立刻被重置清空 —— 用户点了文档却什么都没打开。
   */
  useEffect(() => {
    if (!fsSource || !matchesOpenFileRequest(openRequest, panelKey, workspaceId)) return
    consumeOpenFileRequest(openRequest.nonce)
    // 单栏形态：文档入口点进来就该直接落在文件那一屏（两栏形态下 setPane 无副作用）
    setPane('file')
    if (openRequest.kind === 'draft') {
      openDraftTab({ name: openRequest.name, content: openRequest.content })
      return
    }
    const segments = openRequest.path.split(/[\\/]/)
    // 先登记位置，正文异步加载完成后再下发给 Monaco；重复打开不重读、不覆盖未保存内容。
    if (openRequest.line !== undefined) {
      setRevealRequest({ path: openRequest.path, line: openRequest.line, query: '', nonce: ++revealSeqRef.current })
    }
    void doOpen(
      {
        name: segments[segments.length - 1] || openRequest.path,
        path: openRequest.path,
        type: 'file'
      },
      { viewMode: openRequest.line !== undefined ? 'edit' : openRequest.viewMode }
    )
    // `doOpen` 每次渲染都是新函数，进依赖等于每帧重跑一遍；「有没有变化」由请求的 nonce 表达
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRequest, fsSource, workspaceId, panelKey])

  const toggleDir = (dir: string): void => {
    const state = dirs[dir]
    // 折叠：纯本地翻转即可
    if (state?.open) {
      setDirs((d) => ({ ...d, [dir]: { ...state, open: false } }))
      return
    }
    // 展开（无论是否曾加载过）：都重新拉取，保证内容实时
    void loadDir(dir)
  }

  /** 当前有没有展开着的子目录（根目录本身不算：它一直开着，折叠它等于把树清空） */
  const hasOpenDirs = Object.keys(dirs).some((p) => p !== '' && dirs[p]?.open)

  /**
   * 折叠所有子目录，同时把「折叠前哪些是展开的」记进 `collapsedFrom`（供按钮还原）。
   *
   * 选中集不动：折叠只是把行藏起来，Ctrl+V / 删除该作用到哪一项不受影响
   * （手动折叠一个目录时也是这个行为）。
   */
  const collapseAllDirs = (): void => {
    const openDirs = Object.keys(dirs).filter((p) => p !== '' && dirs[p]?.open)
    if (openDirs.length === 0) return
    setCollapsedFrom(openDirs)
    setDirs((d) => {
      const next: Record<string, DirState> = {}
      for (const [path, state] of Object.entries(d)) {
        next[path] = state.open ? { ...state, open: false } : state
      }
      return next
    })
  }

  /**
   * 还原上一次「折叠所有」之前的展开态。
   *
   * 只开快照里记着、且**现在还在** `dirs` 里的目录：折叠期间可能刷新过、目录被删掉了，
   * 无脑写 `open: true` 会留下一条永远画不出东西的脏状态。
   */
  const restoreCollapsedDirs = (): void => {
    const paths = collapsedFrom ?? []
    setCollapsedFrom(null)
    if (paths.length === 0) return
    setDirs((d) => {
      const next = { ...d }
      for (const path of paths) {
        const state = next[path]
        if (state) next[path] = { ...state, open: true }
      }
      return next
    })
  }

  /** 保存当前标签（Ctrl+S / 保存按钮）。只动这一个标签，其余标签的脏内容原样留着。 */
  const save = async (): Promise<void> => {
    const tab = activeTab
    if (!fsSource || !tab || tab.saving) return
    if (tab.draft) {
      savingDraftContentRef.current = tab.content
      setSaveDialogPath(tab.path)
      return
    }
    if (tab.content === tab.savedContent) return
    const { path, content } = tab
    patchTab(path, { saving: true, error: null })
    const err = await fsSource.write(path, content)
    // 写盘期间用户可能又改了：只把基线推到这次写出去的内容，别把新改动一起标成「已保存」
    if (err === null) patchTab(path, { saving: false, savedContent: content })
    else patchTab(path, { saving: false, error: err })
  }

  const handleKeyDown = (e: ReactKeyboardEvent): void => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      e.stopPropagation()
      void save()
      return
    }
    // Alt+Z：切自动换行（与单个文件标签的快捷键一致）
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      e.stopPropagation()
      setWordWrap(wordWrap === 'on' ? 'off' : 'on')
    }
  }

  // ---- 复制 / 粘贴 / 删除 / 新建 ----

  /**
   * 把条目写入剪贴板。多选时一次带上全部，粘贴时逐个落到目标目录。
   *
   * 收 `entries` 数组而不是读 `selection`：右键菜单点的那一行可能是多选里的一员，
   * 也可能是被单独右键的一行 —— 由调用方先把「这次操作的是哪几项」算好再传进来。
   */
  const handleCopy = (entries: AgentFsEntry[]): void => {
    if (entries.length === 0) return
    setClipboard({
      entries: entries.map((e) => ({ path: e.path, type: e.type, name: e.name })),
      mode: 'copy'
    })
    toast.success(entries.length > 1 ? t('已复制 {count} 项', { count: entries.length }) : t('已复制：{name}', { name: entries[0].name }))
    setMobileMenuEntry(null)
  }

  const handleCut = (entries: AgentFsEntry[]): void => {
    if (entries.length === 0) return
    setClipboard({
      entries: entries.map((e) => ({ path: e.path, type: e.type, name: e.name })),
      mode: 'cut'
    })
    toast.success(
      entries.length > 1
        ? isMobile
          ? t('已剪切 {count} 项', { count: entries.length })
          : t('已剪切 {count} 项（Ctrl+V 或右键目标文件夹选「粘贴到此处」）', { count: entries.length })
        : isMobile
          ? t('已剪切：{name}', { name: entries[0].name })
          : t('已剪切：{name}（Ctrl+V 或右键目标文件夹选「粘贴到此处」）', { name: entries[0].name })
    )
    setMobileMenuEntry(null)
  }

  /**
   * 粘贴到某个父目录。剪贴板是「剪切」时执行**移动**（成功后清空剪贴板），
   * 否则执行复制（可反复粘贴）。多选时逐个来 —— 服务端一次只吃一个条目。
   *
   * 移动不改文件名，所以新路径能直接推出来 —— 用它把右侧正打开的文件就地改到新位置，
   * 而不是像删除那样把预览区清掉。
   */
  const handlePaste = async (targetDir: string): Promise<void> => {
    const clip = clipboard
    if (!clip || !fsSource) return
    const isCut = clip.mode === 'cut'
    const run = isCut ? fsSource.move : fsSource.copy
    if (!run) {
      toast.error(isCut ? t('当前数据源不支持移动') : t('当前数据源不支持复制'))
      return
    }
    setMobileMenuEntry(null)

    // 剪切到它自己所在目录 = 空操作：跳过。全都属于这种情况时只提示一下，**不清空剪贴板**
    const items = clip.entries.filter((it) => !(isCut && targetDir === parentDirOf(it.path)))
    if (items.length === 0) {
      toast.error(clip.entries.length > 1 ? t('它们已经在这个目录里了') : t('它已经在这个目录里了'))
      return
    }

    /** 成功的条目：from = 旧路径，to = 新路径（移动时要拿它改右侧打开的文件 / 清旧缓存） */
    const done: Array<{ from: string; to: string; name: string }> = []
    const failures: string[] = []
    for (const it of items) {
      const err = await run(it.path, targetDir)
      if (err !== null) failures.push(`${it.name}：${err}`)
      else done.push({ from: it.path, to: targetDir ? `${targetDir}/${it.name}` : it.name, name: it.name })
    }

    if (failures.length > 0) {
      toast.error(
        t('{verb}失败（{failed}/{total}）：{errors}', { verb: isCut ? t('移动') : t('复制'), failed: failures.length, total: items.length, errors: failures.join(t('；')) })
      )
    }
    if (done.length === 0) return

    const verb = isCut ? t('移动') : t('复制')
    toast.success(
      done.length > 1
        ? t('已{verb} {count} 项到 {dir}', { verb, count: done.length, dir: targetDir || '/' })
        : t('已{verb}「{name}」到 {dir}', { verb, name: done[0].name, dir: targetDir || '/' })
    )

    if (!isCut) {
      refresh()
      return
    }

    // ---- 剪切：移动完成后的收尾 ----
    /** 把一条路径按「移动映射」换算到新位置（不在被移动子树里则原样返回） */
    const remap = (path: string): string => {
      for (const { from, to } of done) {
        if (path === from) return to
        if (path.startsWith(`${from}/`)) return to + path.slice(from.length)
      }
      return path
    }
    // 右侧已打开的标签跟着到新位置（含「它就开在被移动的目录里」的情况）
    remapPaths(remap)
    // 选中的路径全变了，整体清掉（键盘下一轮操作从头开始）
    setSelection([])
    anchorPathRef.current = null
    // 被移走条目（及其子孙）在缓存里的旧路径作废，免得重拉时去拉已不存在的目录
    const oldPaths = done.map((m) => m.from)
    setDirs((d) => {
      const next: Record<string, DirState> = {}
      for (const [key, value] of Object.entries(d)) {
        if (oldPaths.some((p) => key === p || key.startsWith(`${p}/`))) continue
        next[key] = value
      }
      return next
    })
    setClipboard(null)
    // 源父目录（条目已移走）与目标目录（多了条目）各重拉一次；只拉已加载过的
    const reload = new Set(done.map((m) => parentDirOf(m.from)))
    reload.add(targetDir)
    for (const dir of reload) if (dirs[dir]?.entries) void loadDir(dir)
  }

  const handleDelete = (entries: AgentFsEntry[]): void => {
    if (entries.length === 0) return
    setDeletingEntries(entries)
    setMobileMenuEntry(null)
  }

  /** 下载单个文件（树右键 / 手机菜单 / 标签条按钮都走这里）。入参不收条目对象：标签条那边只有 `OpenTab`（没有 name） */
  const handleDownload = async (path: string, name: string): Promise<void> => {
    if (!fsSource?.download) return
    const err = await fsSource.download(path, name)
    if (err) toast.error(t('下载失败：{error}', { error: err }))
    else toast.success(t('已开始下载 {name}', { name }))
  }

  /** 下载一个文件夹（树右键 / 手机菜单）：服务端打包成 zip 再落盘，所以文件名补 `.zip` */
  const handleDownloadDir = async (path: string, name: string): Promise<void> => {
    if (!fsSource?.downloadDir) return
    const mode = await choose({
      title: t('打包下载文件夹'),
      description: t('按忽略规则打包会跳过 .gitignore 和默认规则排除的内容。选择包含被忽略项后，也可能打包 .env、密钥、Git 历史和缓存；请确认压缩包的用途。'),
      cancelValue: 'cancel',
      actions: [
        { value: 'cancel', label: t('取消'), variant: 'ghost' },
        { value: 'filtered', label: t('按忽略规则打包'), variant: 'outline' },
        { value: 'all', label: t('包含被忽略项') },
      ],
    })
    if (mode === 'cancel') return
    const fileName = `${name}.zip`
    const err = await fsSource.downloadDir(path, fileName, mode === 'all')
    if (err) toast.error(t('下载失败：{error}', { error: err }))
    else toast.success(t('已开始下载 {name}', { name: fileName }))
  }

  /**
   * 在系统文件管理器里定位单个文件（desktop）。
   *
   * 传**相对路径**而不是文件名：工作区来源要拿它去拼宿主机绝对路径，只给文件名的话
   * （重名 / 深层目录）会定位到别的东西上去。
   */
  const handleReveal = async (path: string): Promise<void> => {
    if (!fsSource?.revealInFileManager) return
    const err = await fsSource.revealInFileManager(path)
    if (err) toast.error(err)
  }

  /**
   * 在系统文件管理器里**打开目录**（desktop）——文件夹右键、文件树空白处（= 根目录）。
   * 空路径就是根目录，交给来源去拼绝对路径（面板不知道 `ws.path`）。
   */
  const handleOpenInFileManager = async (path: string): Promise<void> => {
    if (!fsSource?.openInFileManager) return
    const err = await fsSource.openInFileManager(path)
    if (err) toast.error(err)
  }

  /** 在终端中打开目录（文件夹右键 / 空白处 = 根目录）：相对路径按来源拼成绝对路径后交给宿主 */
  const handleOpenInTerminal = (path: string): void => {
    if (!onOpenInTerminal || !fsSource?.absolutePath) return
    const abs = fsSource.absolutePath(path)
    if (abs === null) {
      toast.error(t('工作区目录未知'))
      return
    }
    onOpenInTerminal(abs)
  }

  const confirmDelete = async (): Promise<void> => {
    const targets = deletingEntries
    if (targets.length === 0 || !fsSource) return
    if (!fsSource.delete) {
      toast.error(t('当前数据源不支持删除'))
      setDeletingEntries([])
      return
    }
    const deleted: AgentFsEntry[] = []
    const failures: string[] = []
    for (const entry of targets) {
      const err = await fsSource.delete(entry.path)
      if (err === null) deleted.push(entry)
      else failures.push(`${entry.name}：${err}`)
    }
    if (failures.length > 0) {
      toast.error(t('删除失败（{failed}/{total}）：{errors}', { failed: failures.length, total: targets.length, errors: failures.join(t('；')) }))
    }
    if (deleted.length > 0) {
      toast.success(deleted.length > 1 ? t('已删除 {count} 项', { count: deleted.length }) : t('已删除：{name}', { name: deleted[0].name }))
      /** 这个路径在不在被删条目（含其子孙）里 */
      const wasDeleted = (path: string): boolean =>
        deleted.some((d) => path === d.path || path.startsWith(`${d.path}/`))
      // 指向被删路径（含其子孙）的文件 / diff 标签全部关掉（不只是当前标签）
      const doomedFiles = tabs.filter((tab) => wasDeleted(tab.path)).map((tab) => tab.path)
      const doomedDiffs = diffTabs.filter((tab) => wasDeleted(tab.path)).map((tab) => tab.key)
      if (doomedFiles.length > 0 || doomedDiffs.length > 0) {
        closePanelTabsNow(doomedFiles, doomedDiffs)
      }
      // 选中项里被删掉的剔除（保留其余），否则 Delete / Ctrl+C 会打向已不存在的路径
      setSelection((prev) => prev.filter((e) => !wasDeleted(e.path)))
      if (anchorPathRef.current && wasDeleted(anchorPathRef.current)) anchorPathRef.current = null
      // 被删目录的子孙缓存一并丢掉：否则同名文件夹重建后再展开，看到的还是上一份内容
      setDirs((d) => {
        const next: Record<string, DirState> = {}
        for (const [key, value] of Object.entries(d)) {
          if (deleted.some((r) => key === r.path || key.startsWith(`${r.path}/`))) continue
          next[key] = value
        }
        return next
      })
      refresh()
    }
    setDeletingEntries([])
  }

  const handleNewEntry = (kind: 'file' | 'folder', dir: string): void => {
    setNameDialog({ mode: 'create', kind, dir })
    setNameInput('')
    setMobileMenuEntry(null)
  }

  /** 新建临时文件：不先在磁盘落空文件，直接开一颗草稿标签，保存时再选目录和名字 */
  const handleNewDraft = (dir: string): void => {
    setMobileMenuEntry(null)
    openDraftTab({ dir })
  }

  /**
   * 打开系统的「选文件」对话框，把选中的文件上传到 `dir`。
   *
   * 每次都先清空 `input.value`：同一批文件连选两次也要能触发 change —— 浏览器对
   * 「值没变」的 file input 不派发 change（第二次点上传会毫无反应）。
   */
  const openUploadPicker = (dir: string): void => {
    setMobileMenuEntry(null)
    setUploadTarget(dir)
    const input = uploadInputRef.current
    if (!input) return
    input.value = ''
    input.click()
  }

  /**
   * 上传一批文件到某个目录。
   *
   * 冲突分两步：先按 `overwrite: false` 传，服务端对「已存在同名文件」回 **409**；把冲突
   * 的那些攒下来交给确认弹窗，用户点头才带 `overwrite: true` 重传 —— 绝不静默覆盖。
   * （面板的树是懒加载的，右键的那个目录很可能还没展开、面板并不知道里面有什么，
   * 所以「同名」只能由服务端判。）
   */
  const runUpload = async (dir: string, files: File[], overwrite = false): Promise<void> => {
    const upload = fsSource?.upload
    if (!upload || files.length === 0 || uploadBusyRef.current) return
    uploadBusyRef.current = true
    setUploading(files)
    const conflicts: File[] = []
    const failed: string[] = []
    let uploaded = 0
    try {
      for (const file of files) {
        const r = await upload(dir, file, overwrite)
        if (r.ok) uploaded += 1
        else if (r.conflict && !overwrite) conflicts.push(file)
        else failed.push(`${file.name}：${r.error}`)
      }
    } finally {
      uploadBusyRef.current = false
      setUploading([])
    }
    if (uploaded > 0) {
      toast.success(files.length === 1 ? t('已上传 {name}', { name: files[0].name }) : t('已上传 {count} 个文件', { count: uploaded }))
      refresh()
      // 只开第一个：多选时把右侧塞满标签反而更烦
      if (files.length === 1) {
        const name = files[0].name
        void doOpen({ name, path: dir ? `${dir}/${name}` : name, type: 'file' })
      }
    }
    if (failed.length > 0) toast.error(t('上传失败：{errors}', { errors: failed.join(t('；')) }))
    if (conflicts.length > 0) setUploadConflict({ dir, files: conflicts })
  }

  /** 打开重命名弹窗（文件树右键 / 手机长按菜单）。名字预填当前名，用户直接改 */
  const handleRename = (entry: AgentFsEntry): void => {
    if (!fsSource?.move) {
      toast.error(t('当前数据源不支持重命名'))
      return
    }
    setNameDialog({ mode: 'rename', path: entry.path })
    setNameInput(entry.name)
    setMobileMenuEntry(null)
  }

  /** 命名弹窗的「确定」：按 mode 分派到重命名 / 新建。失败保留弹窗与输入，让用户改完重试 */
  const confirmName = async (): Promise<void> => {
    // ⚠️ 用 `=== null` 判断「弹窗没开」：新建到根目录时 `dir` 是空串，`!dir` 会误判
    if (nameDialog === null || !fsSource) return
    const name = nameInput.trim()
    if (!name) {
      toast.error(t('名字不能为空'))
      return
    }
    if (/[/\\]/.test(name)) {
      toast.error(t('名字里不能有 / 或 \\'))
      return
    }

    // ---- 重命名 ----
    if (nameDialog.mode === 'rename') {
      const { path } = nameDialog
      const move = fsSource.move
      if (!move) {
        toast.error(t('当前数据源不支持重命名'))
        return
      }
      const oldName = path.split('/').pop() ?? path
      if (name === oldName) {
        // 名字没变：直接关掉，不白跑一趟服务端
        setNameDialog(null)
        setNameInput('')
        return
      }
      const parent = parentDirOf(path)
      setNameBusy(true)
      try {
        const err = await move(path, parent, name)
        if (err !== null) {
          toast.error(t('重命名失败：{error}', { error: err }))
          return
        }
        toast.success(t('已重命名为「{name}」', { name }))
        // 已打开的标签跟着到新路径（含「它就开在被重命名目录里」的情况）
        const newPath = parent ? `${parent}/${name}` : name
        remapPaths((p) =>
          p === path ? newPath : p.startsWith(`${path}/`) ? newPath + p.slice(path.length) : p
        )
        // 旧路径（含子孙）的目录缓存作废，免得再展开时看到上一份内容
        setDirs((d) => {
          const next: Record<string, DirState> = {}
          for (const [key, value] of Object.entries(d)) {
            if (key === path || key.startsWith(`${path}/`)) continue
            next[key] = value
          }
          return next
        })
        // 旧路径的选中项一并清掉，否则键盘下一轮会把动作打向已不存在的路径
        setSelection([])
        anchorPathRef.current = null
        // 父目录（文件名变了）重拉一次；只拉已加载过的
        if (dirs[parent]?.entries) void loadDir(parent)
      } finally {
        setNameBusy(false)
      }
      setNameDialog(null)
      setNameInput('')
      return
    }

    // ---- 新建 ----
    const { kind, dir } = nameDialog
    const label = kind === 'file' ? t('文件') : t('文件夹')
    // 该目录已加载时先查重：写接口是 create-or-overwrite，不拦的话会悄悄覆盖同名文件
    if (dirs[dir]?.entries?.some((e) => e.name === name)) {
      toast.error(t('已存在同名{label}：{name}', { label, name }))
      return
    }
    const create = kind === 'file' ? fsSource.createFile : fsSource.mkdir
    if (!create) {
      toast.error(t('当前数据源不支持新建{label}', { label }))
      return
    }
    setNameBusy(true)
    try {
      const err = await create(dir, name)
      if (err !== null) {
        toast.error(t('新建失败：{error}', { error: err }))
        return
      }
      toast.success(t('已新建{label}', { label }))
      refresh()
      // 新建文件：顺手把它在右侧打开，用户可以直接开始写
      if (kind === 'file') void doOpen({ name, path: dir ? `${dir}/${name}` : name, type: 'file' })
    } finally {
      setNameBusy(false)
    }
    setNameDialog(null)
    setNameInput('')
  }

  /** 获取某个条目的父目录路径（用于粘贴到同级） */
  const parentDirOf = (path: string): string => {
    const idx = path.lastIndexOf('/')
    return idx <= 0 ? '' : path.slice(0, idx)
  }

  /**
   * 「粘贴到此处」的目标目录：
   * - 条目是**文件夹** → 粘进这个文件夹里（资源管理器里选中文件夹粘贴就是这个语义，
   *   也是「剪切后移进某个文件夹」能成立的前提）；
   * - 条目是**文件** → 粘到它所在目录（即「和它并排」）。
   */
  const pasteTargetOf = (entry: AgentFsEntry): string =>
    entry.type === 'dir' ? entry.path : parentDirOf(entry.path)

  /**
   * 把当前展开的树按**显示顺序**拍平成一条数组（渲染仍走 `renderEntry` 的递归）。
   * Shift 范围选要知道「从头到尾都有谁」，而 `dirs` 是按目录散着存的，没法直接用。
   */
  const visibleEntries = (): AgentFsEntry[] => {
    const out: AgentFsEntry[] = []
    const walk = (dir: string): void => {
      const state = dirs[dir]
      if (!state?.entries) return
      for (const e of state.entries) {
        out.push(e)
        if (e.type === 'dir' && dirs[e.path]?.open) walk(e.path)
      }
    }
    walk('')
    return out
  }

  /**
   * 点行的选中逻辑（资源管理器那一套）：
   * - 普通点击 → 只选它并记下锚点；目录照样展开、文件照样打开；
   * - Ctrl/Cmd+点击 → 在选中集里加上 / 去掉这一项；
   * - Shift+点击 → 从锚点到它、按可见顺序整段选中（只选，不展开也不打开）。
   */
  const handleRowClick = (entry: AgentFsEntry, e: ReactMouseEvent<HTMLButtonElement>): void => {
    // 长按刚弹出菜单时抬手的那一下 click：拦掉，别再打开文件 / 展开目录
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    if (e.shiftKey) {
      const list = visibleEntries()
      const anchor = anchorPathRef.current
      const from = anchor ? list.findIndex((x) => x.path === anchor) : -1
      const to = list.findIndex((x) => x.path === entry.path)
      if (from >= 0 && to >= 0) {
        setSelection(from <= to ? list.slice(from, to + 1) : list.slice(to, from + 1))
        return
      }
      // 锚点已不在可见区（目录被折叠 / 条目被删）：退化成下面的单选
    }
    if (e.ctrlKey || e.metaKey) {
      setSelection((prev) =>
        prev.some((x) => x.path === entry.path)
          ? prev.filter((x) => x.path !== entry.path)
          : [...prev, entry]
      )
      anchorPathRef.current = entry.path
      return
    }
    setSelection([entry])
    anchorPathRef.current = entry.path
    // 只有普通点击才展开目录 / 打开文件；Ctrl、Shift 是在挑东西，不该顺带把目录展开
    if (fsSource?.inspectLink && linkKind(entry) && entry.linkInfo?.state !== 'ok') {
      setLinkEntry(entry)
      return
    }
    if (entry.isLink && entry.type === 'dir' && !dirs[entry.path]?.open) {
      const ancestors: AgentFsEntry[] = []
      for (let path = parentDirOf(entry.path); path; path = parentDirOf(path)) {
        const item = dirs[parentDirOf(path)]?.entries?.find(e => e.path === path)
        if (item) ancestors.push(item)
      }
      if (repeatsAncestor(entry, ancestors)) {
        toast.error(t('循环链接'))
        return
      }
    }
    if (entry.type === 'dir') {
      toggleDir(entry.path)
      return
    }
    void doOpen(entry)
    // 单栏形态：点文件就翻到内容那一屏。**目录不翻** —— 否则点开一个目录就被踢出树，
    // 想连着看两层目录得反复点返回；`Ctrl/Shift` 那两条分支在上面已经 return，也不翻
    if (singlePane) setPane('file')
    onOpenFile?.()
  }

  /**
   * 打开一条正文搜索命中：强制源码编辑态（md/html 也要落到 Monaco），再把「行 + 查询词」
   * 交给右侧激活的文件标签去定位。
   */
  const openSearchHit = (file: FsContentSearchFile, hit: FsContentSearchHit): void => {
    if (!fsSource) return
    const name = file.path.split('/').pop() ?? file.path
    void (async () => {
      const opened = await doOpen({ name, path: file.path, type: 'file' }, { viewMode: 'edit' })
      if (!opened) return
      setRevealRequest({
        path: file.path,
        line: hit.line,
        query: resultQuery,
        nonce: ++revealSeqRef.current
      })
      setPane('file')
      onOpenFile?.()
    })()
  }

  /** 打开一条文件名搜索命中的文件：普通打开（无行号定位需求，默认预览 / 编辑模式由文件类型决定） */
  const openFileNameHit = (hit: FsSearchHit): void => {
    if (!fsSource) return
    void (async () => {
      const opened = await doOpen({ name: hit.name, path: hit.path, type: 'file' })
      if (!opened) return
      setPane('file')
      onOpenFile?.()
    })()
  }

  /** 一次操作要作用的条目：右键那一行在多选里 → 整批；否则只有它自己 */
  const targetsOf = (entry: AgentFsEntry): AgentFsEntry[] =>
    selection.some((s) => s.path === entry.path) ? selection : [entry]

  /**
   * 进粘贴确认弹窗前先记下目标目录。右键菜单、头部按钮、Ctrl+V 都走这里 —— 粘贴会往工作区
   * 写东西（复制）或搬走东西（剪切），和删除一样属于「动手前先问一句」那一类。
   */
  const requestPaste = (targetDir: string): void => {
    setMobileMenuEntry(null)
    if (!clipboard) {
      toast.error(t('剪贴板是空的：先复制或剪切条目'))
      return
    }
    setPastingDir(targetDir)
  }

  const confirmPaste = async (): Promise<void> => {
    const dir = pastingDir
    setPastingDir(null)
    if (dir === null) return
    await handlePaste(dir)
  }

  /**
   * 粘贴的落点（「选中的目录 / 当前目录」）：
   * - 选中一个目录 → 粘进去；选中一个文件 → 粘到它的同级；
   * - 选中多个 → 粘到第一个的所在目录（多选时没有唯一的「里面的那个目录」）；
   * - 一个都没选 → 退到右侧当前标签所在目录，再退回根目录。
   */
  const currentPasteTarget = (): string => {
    if (selection.length === 1) return pasteTargetOf(selection[0])
    if (selection.length > 1) return parentDirOf(selection[0].path)
    if (activeId) return parentDirOf(activeId)
    return ''
  }

  /**
   * 文件树里的快捷键（挂在树的滚动容器上，靠行内按钮的冒泡接）：
   * Delete 删除、Ctrl/Cmd+C 复制、Ctrl/Cmd+X 剪切、Ctrl/Cmd+V 粘贴、Ctrl/Cmd+A 全选。
   *
   * ⚠️ 刻意**不**挂到整个面板上：右侧 Monaco 自己也用这套快捷键做文本编辑，
   * 挂到外层会连编辑器里的复制粘贴一起吞掉。弹窗输入框在 portal 里，天然不受影响。
   */
  const handleTreeKeyDown = (e: ReactKeyboardEvent): void => {
    const mod = e.ctrlKey || e.metaKey
    // Backspace 一并认：macOS 键盘上那颗写着 delete 的键发出来的就是 Backspace
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selection.length === 0) return
      e.preventDefault()
      handleDelete(selection)
      return
    }
    if (!mod) return
    const key = e.key.toLowerCase()
    if (key === 'c' || key === 'x') {
      if (selection.length === 0) return
      e.preventDefault()
      if (key === 'c') handleCopy(selection)
      else handleCut(selection)
      return
    }
    if (key === 'v') {
      e.preventDefault()
      requestPaste(currentPasteTarget())
      return
    }
    if (key === 'a') {
      e.preventDefault()
      setSelection(visibleEntries())
    }
  }

  // ---------- 手机长按 ----------
  //
  // 500ms 不长按完再动手指就取消；一旦长按成功，**抬手时那个 click 必须吞掉** ——
  // 否则底部菜单弹出来的同时文件也被打开了（实测目录还会被展开），体感像误触。
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const touchStartRef = useRef<{ x: number; y: number } | null>(null)
  const suppressClickRef = useRef(false)

  const onTouchStart = (e: ReactTouchEvent, entry: AgentFsEntry): void => {
    const touch = e.touches[0]
    if (!touch) return
    suppressClickRef.current = false
    touchStartRef.current = { x: touch.clientX, y: touch.clientY }
    longPressTimerRef.current = setTimeout(() => {
      longPressTimerRef.current = null
      suppressClickRef.current = true
      navigator.vibrate?.(50)
      // 手机没有多选（没有 Ctrl / Shift），长按就当作选中它自己
      setSelection([entry])
      anchorPathRef.current = entry.path
      setMobileMenuEntry(entry)
    }, 500)
  }

  const onTouchEnd = (): void => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
    touchStartRef.current = null
  }

  const onTouchMove = (e: ReactTouchEvent): void => {
    if (!longPressTimerRef.current || !touchStartRef.current) return
    const touch = e.touches[0]
    if (!touch) return
    const dx = Math.abs(touch.clientX - touchStartRef.current.x)
    const dy = Math.abs(touch.clientY - touchStartRef.current.y)
    if (dx > 10 || dy > 10) {
      clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }

  // 面板卸载时把还在等长按的定时器收掉（切工作区 / 关面板时它还在跑）
  useEffect(
    () => () => {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current)
    },
    []
  )

  // ---------- 菜单 ----------

  /**
   * 桌面右键 / 手机长按共用的动作清单（两端各自渲染，内容永远一致）。
   *
   * 右键的那一行若在多选里，复制 / 剪切 / 删除作用于**整批**（`targetsOf`），
   * 标签上带「N 项」让用户看清这一下会动多少东西；「新建」只在单独选中一个目录时给，
   * 多选时不知道该往哪个目录里建。下载 / 定位同理只给**单个文件**：目录打包成 zip 没做。
   */
  const runLink = (entry: AgentFsEntry, action: LinkAction) => {
    if (!fsSource?.inspectLink) return
    void runLinkAction(entry, fsSource.inspectLink, action, (info, locate) => {
      setLinkEntry(null)
      if (locate || info.isDir) {
        void revealInTree(info.path, info.isDir ? 'dir' : 'file').then(() => {
          if (!locate && info.isDir && !dirs[info.path]?.open) loadDir(info.path)
        })
        return
      }
      void doOpen({ name: info.path.split('/').pop()!, path: info.path, type: 'file' })
      if (singlePane) setPane('file')
      onOpenFile?.()
    }, t)
  }

  const menuActionsOf = (entry: AgentFsEntry): MenuAction[] => {
    const targets = targetsOf(entry)
    const n = targets.length
    const bulk = n > 1
    /** 「复制绝对路径」的拼接方（来源没提供 = 这个入口不渲染，见 `FilesSource.absolutePath`） */
    const absolutePathOf = fsSource?.absolutePath
    const kind = linkKind(entry)
    const actions: LinkAction[] = kind === 'url' ? ['open', 'copy'] : ['open', 'locate', 'copy']
    return [
      ...(!bulk && !kind && entry.type === 'file' && matchingFileOpeners(entry.path, fileOpeners).some(o => o.preview || (!source && !!workspaceId)) ? [{
        label: t('打开方式…'), icon: <Eye className="size-4" />, run: () => { setMobileMenuEntry(null); setOpenWithEntry(entry) }
      }] : []),
      ...(!bulk && kind && fsSource?.inspectLink ? [
        ...actions.map(action => ({ label: t(actionLabels[action]), icon: <FileSymlink className="size-4" />, run: () => runLink(entry, action) })),
        { label: t('链接属性'), icon: <FileSymlink className="size-4" />, run: () => setLinkEntry(entry) }
      ] : []),
      ...(!bulk && onInsertFile
        ? [
            {
              label: t('插入到输入框'),
              icon: <AtSign className="size-4" />,
              run: () => {
                pendingMentionRef.current = { path: entry.path, kind: entry.type }
                setMobileMenuEntry(null)
              }
            }
          ]
        : []),
      { label: bulk ? t('复制 {count} 项', { count: n }) : t('复制'), icon: <Copy className="size-4" />, run: () => handleCopy(targets) },
      { label: bulk ? t('剪切 {count} 项', { count: n }) : t('剪切'), icon: <Scissors className="size-4" />, run: () => handleCut(targets) },
      // 重命名只作用于单条；不支持 `move` 的来源（容器工作台）不渲染这个入口
      ...(!bulk && fsSource?.move
        ? [{ label: t('重命名'), icon: <Pencil className="size-4" />, run: () => handleRename(entry) }]
        : []),
      ...(clipboard
        ? [
            {
              label: t('粘贴到此处'),
              icon: <ClipboardPaste className="size-4" />,
              run: () => requestPaste(pasteTargetOf(entry))
            }
          ]
        : []),
      // 复制路径 / 复制绝对路径：只读动作，且**只给单条** —— 多选时「复制的是哪一条路径」
      // 没有共识（资源管理器里它也只作用于右键的那一行），批量复制一串路径留给键盘用户自己做。
      // 复制路径 = 树里显示的**相对路径**（agent 的工具参数、git 命令都用它）；
      // 复制绝对路径 = 拼接根目录后的宿主机 / 容器路径（拿去终端、外部工具里用）。
      ...(!bulk
        ? [
            {
              label: t('复制路径'),
              icon: <ClipboardCopy className="size-4" />,
              run: () => {
                setMobileMenuEntry(null)
                copyText(entry.path, t('已复制路径：{path}', { path: entry.path }))
              }
            },
            ...(absolutePathOf
              ? [
                  {
                    label: t('复制绝对路径'),
                    icon: <FileSymlink className="size-4" />,
                    run: () => {
                      setMobileMenuEntry(null)
                      const abs = absolutePathOf(entry.path)
                      if (abs === null) {
                        toast.error(t('根目录未知，暂时拼不出绝对路径'))
                        return
                      }
                      copyText(abs, t('已复制绝对路径：{path}', { path: abs }))
                    }
                  }
                ]
              : [])
          ]
        : []),
      // 下载 / 定位是只读动作，也要伸手够得着：web 下到浏览器下载目录，desktop 在资源管理器里选中
      ...(!bulk && entry.type === 'file' && canReveal
        ? [
            {
              label: t('在文件管理器中显示'),
              icon: <FolderSearch className="size-4" />,
              run: () => {
                // 手机端：菜单要收下去（桌面右键菜单点了自己会关）
                setMobileMenuEntry(null)
                void handleReveal(entry.path)
              }
            }
          ]
        : []),
      // 文件夹：没有「选中它」的等价语义 —— 用户要的是进去看，所以走 openFileManagerAt（打开目录）
      ...(!bulk && entry.type === 'dir' && canSearchContent
        ? [
            {
              label: t('在此目录中搜索'),
              icon: <Search className="size-4" />,
              run: () => {
                setMobileMenuEntry(null)
                openSearch(entry.path)
              }
            }
          ]
        : []),
      ...(!bulk && entry.type === 'dir' && canOpenInFileManager
        ? [
            {
              label: t('在文件管理器中打开'),
              icon: <FolderOpen className="size-4" />,
              run: () => {
                setMobileMenuEntry(null)
                void handleOpenInFileManager(entry.path)
              }
            }
          ]
        : []),
      ...(!bulk && entry.type === 'dir' && onOpenInTerminal && fsSource?.absolutePath
        ? [
            {
              label: t('在终端中打开'),
              icon: <SquareTerminal className="size-4" />,
              run: () => {
                setMobileMenuEntry(null)
                handleOpenInTerminal(entry.path)
              }
            }
          ]
        : []),
      ...(!bulk && entry.type === 'file' && canDownload
        ? [
            {
              label: t('下载'),
              icon: <Download className="size-4" />,
              run: () => {
                setMobileMenuEntry(null)
                void handleDownload(entry.path, entry.name)
              }
            }
          ]
        : []),
      // 文件夹下载（服务端打 zip）。与单文件「下载」同一条判据：desktop 宿主下文件本机就够得着，
      // 不需要下载按钮，所以这里也跟 canDownload 走（canDownload 已含「非 desktop」与来源支持下载）。
      ...(!bulk && entry.type === 'dir' && canDownload && fsSource?.downloadDir
        ? [
            {
              label: t('下载（zip）'),
              icon: <Download className="size-4" />,
              run: () => {
                setMobileMenuEntry(null)
                void handleDownloadDir(entry.path, entry.name)
              }
            }
          ]
        : []),
      ...(!bulk && entry.type === 'dir'
        ? [
            {
              label: t('新建文件'),
              icon: <FilePlus2 className="size-4" />,
              run: () => handleNewEntry('file', entry.path)
            },
            {
              label: t('新建临时文件'),
              icon: <FilePenLine className="size-4" />,
              run: () => handleNewDraft(entry.path)
            },
            {
              label: t('新建文件夹'),
              icon: <FolderPlus className="size-4" />,
              run: () => handleNewEntry('folder', entry.path)
            },
            // 上传到这个目录：由数据源的 upload 能力决定。
            ...(canUpload
              ? [
                  {
                    label: t('上传文件'),
                    icon: <Upload className="size-4" />,
                    run: () => openUploadPicker(entry.path)
                  }
                ]
              : [])
          ]
        : []),
      {
        label: bulk ? t('删除 {count} 项', { count: n }) : kind ? t('删除链接…') : t('删除'),
        icon: <Trash2 className="size-4" />,
        danger: true,
        run: () => handleDelete(targets)
      }
    ]
  }

  /** 桌面右键菜单项（手机端用底部动作抽屉渲染同一份 `menuActionsOf`，见文件末尾） */
  const contextMenuItems = (entry: AgentFsEntry): ReactNode => (
    <>
      {menuActionsOf(entry).map((a) => (
        <ContextMenuItem
          key={a.label}
          variant={a.danger ? 'destructive' : undefined}
          onClick={a.run}
        >
          {a.icon}
          <span>{a.label}</span>
        </ContextMenuItem>
      ))}
    </>
  )

  /**
   * 标签条上右键某个标签时的动作清单（浏览器标签那一套）。作用范围按**混合标签条的显示顺序**
   * 算：「右侧 / 左侧」指这个标签右边 / 左边的那一批，「关闭其他」则是除它以外的全部。
   * 文件标签仍经过关闭守卫；diff 是虚拟标签，不需要确认。
   */
  const tabMenuActionsOf = (key: string): MenuAction[] => {
    const all = orderedPanelTabs.map((entry) => entry.key)
    const idx = all.indexOf(key)
    if (idx < 0) return []
    const right = all.slice(idx + 1)
    const left = all.slice(0, idx)
    const others = all.filter((item) => item !== key)
    return [
      { label: t('关闭'), icon: <X className="size-4" />, run: () => void requestClosePanelTabs([key]) },
      {
        label: t('关闭其他'),
        icon: <ListX className="size-4" />,
        disabled: others.length === 0,
        run: () => void requestClosePanelTabs(others)
      },
      {
        label: t('关闭右侧'),
        icon: <PanelRightClose className="size-4" />,
        disabled: right.length === 0,
        run: () => void requestClosePanelTabs(right)
      },
      {
        label: t('关闭左侧'),
        icon: <PanelLeftClose className="size-4" />,
        disabled: left.length === 0,
        run: () => void requestClosePanelTabs(left)
      },
      {
        label: t('关闭全部'),
        icon: <SquareX className="size-4" />,
        disabled: all.length === 0,
        run: () => void requestClosePanelTabs(all)
      }
    ]
  }

  /** 标签的桌面右键菜单项（关闭相关的 5 项，「关闭全部」前加一条分隔线） */
  const tabMenuItems = (key: string): ReactNode => (
    <>
      {tabMenuActionsOf(key).map((a, i) => (
        <Fragment key={a.label}>
          {i === 4 && <ContextMenuSeparator />}
          <ContextMenuItem
            disabled={a.disabled}
            variant={a.danger ? 'destructive' : undefined}
            onClick={a.run}
          >
            {a.icon}
            <span>{a.label}</span>
          </ContextMenuItem>
        </Fragment>
      ))}
    </>
  )

  // ---------- 渲染一个条目 ----------

  function renderEntry(entry: AgentFsEntry, depth: number): ReactNode {
    const isDir = entry.type === 'dir'
    const child = isDir ? dirs[entry.path] : undefined
    const open = !!child?.open
    // 正被剪切、等着粘贴的条目：整行压暗
    const cut = clipboard?.mode === 'cut' && clipboard.entries.some((e) => e.path === entry.path)

    const body = (
      <TreeRow
        entry={entry}
        inspect={fsSource?.inspectLink}
        data-tree-path={entry.path}
        data-tree-type={entry.type}
        className={isDir && uploadDropDir === entry.path ? 'bg-primary/10 ring-1 ring-inset ring-primary' : undefined}
        depth={depth}
        name={entry.name}
        isDir={isDir}
        open={open}
        active={entry.path === activeId}
        selected={selection.some((s) => s.path === entry.path)}
        ignored={entry.ignored}
        cut={cut}
        onActivate={(e) => handleRowClick(entry, e)}
        trailing={
          isMobile ? (
            <MobileEntryMoreButton
              onOpen={() => {
                setSelection([entry])
                anchorPathRef.current = entry.path
                setMobileMenuEntry(entry)
              }}
            />
          ) : undefined
        }
        touch={
          isMobile
            ? {
                onTouchStart: (e) => onTouchStart(e, entry),
                onTouchEnd,
                onTouchMove
              }
            : undefined
        }
      />
    )

    return (
      <div key={entry.path}>
        {/*
          桌面：右键菜单只裹住**这一行**。子条目渲染在菜单元素**外面** ——
          否则层层嵌套的 contextmenu 事件会一路冒泡上去，点孙子的菜单能把
          爷爷目录的菜单同时打开（Radix 不判断 defaultPrevented）。
        */}
        {isMobile ? (
          body
        ) : (
          // 右键：不在选中集里就把选中集换成这一行（资源管理器如此）；已在选中集里则保持整批不动，
          // 菜单里那些「删除 N 项」正是靠这个才能作用到多选上
          <ContextMenu
            onOpenChange={(open) => {
              if (!open) return
              if (!selection.some((s) => s.path === entry.path)) {
                setSelection([entry])
                anchorPathRef.current = entry.path
              }
            }}
          >
            <ContextMenuTrigger asChild>{body}</ContextMenuTrigger>
            <ContextMenuContent className="w-48" finalFocus={(closeType) => finishMenuFocus(closeType === 'keyboard')}>
              {contextMenuItems(entry)}
            </ContextMenuContent>
          </ContextMenu>
        )}
        {/* 展开态由行首箭头表示，不再渲染「读取中 / 空文件夹」占位行：
            孩子目录未加载完 / 为空时直接什么都不画。子条目用高度过渡展开 / 收起 */}
        <AnimatePresence initial={false}>
          {open && child?.entries && (child.entries.length > 0 || child.truncated) && (
            <motion.div
              key="children"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={reduceMotion ? { duration: 0 } : { duration: 0.18, ease: [0.2, 0, 0, 1] }}
              className="overflow-hidden"
            >
              {child.entries.map((e) => renderEntry(e, depth + 1))}
              {/* 目录太大、服务端只回了一批：必须说一声。悄悄少列一半，用户只会得出
                  「我的文件不见了」—— 那是最难自证、也最难被想到去查的一类问题 */}
              {child.truncated && (
                <div
                  style={{ paddingLeft: treeIndent(depth + 1, 14, 8) }}
                  className="py-1 pr-2 text-xs text-amber-600/90 dark:text-amber-400/90"
                >
                  {t("目录条目过多，未全部列出")}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    )
  }

  const fileName = activeTab
    ? (activeTab.draft?.name ?? activeTab.path.split('/').pop() ?? activeTab.path)
    : null
  const dirty =
    activeTab !== null && (!!activeTab.draft || activeTab.content !== activeTab.savedContent)
  const revealTarget: FileRevealTarget | undefined =
    revealRequest &&
    activeTab &&
    !activeTab.draft &&
    revealRequest.path === activeTab.path &&
    !activeTab.loading &&
    activeTab.content !== ''
      ? { line: revealRequest.line, query: revealRequest.query, nonce: revealRequest.nonce }
      : undefined
  const editable = isEditable(activeTab?.kind)
  /**
   * 远端工作区（文件在 SSH 那台机器上）：本机文件管理器够不着 →「显示 / 打开目录」两个入口
   * 一律不露，由「下载」接位；「复制绝对路径」照旧 —— 拼出来的是远端 POSIX 路径，
   * SSH 终端里正好能用。
   */
  const remoteWorkspace =
    !!workspaceId && !!appRef.current?.workspaces.find((w) => w.id === workspaceId)?.remote
  /**
   * 「下载 / 在文件管理器中显示」两个入口的可用性，**同一槽位二选一**：
   *
   * 判据是**宿主要不要得着这台机器**，不是"来源上声没声明方法"（踩过：`workspaceSource`
   * 无条件赋值 `revealInFileManager`，只看声明的话 web 下也恒为 true，于是浏览器里冒出个
   * 必然失败的定位按钮、下载反倒被藏掉 —— 正好反了）：
   *
   * - **desktop 宿主**：后端就跑在这台机器上，工作区路径真实存在于本机磁盘 → **只能定位**
   *   （在资源管理器里选中它，比下到浏览器下载目录顺手，下载反而多余）；
   * - **web 宿主 / 容器工作台 / 远端工作区**：要么压根没有本机概念，要么文件在镜像 / SSH
   *   那台机器上 → 只有**下载**。
   */
  const canReveal =
    !remoteWorkspace &&
    !!fsSource?.revealInFileManager &&
    !!getAgentHostOrNull()?.revealInFileManager
  const canDownload = !!fsSource?.download && !canReveal
  /**
   * 「在文件管理器中打开**目录**」的可用性（文件夹右键 / 文件树空白处 = 根目录）。
   *
   * 与 `canReveal` 同一道判据（宿主真能碰本机才算），只是走另一条宿主出口
   * `openFileManagerAt`：「定位文件」与「打开目录」在系统层面就是两个动作
   * （Windows 是 explorer 的两种参数，macOS 是 `open` 与 `open -R`）。
   * 这条入口只在 desktop 且工作区在本机时露头：web / 手机宿主没实现 `openFileManagerAt`，
   * 远端工作区的目录则根本不在本机。
   */
  const canOpenInFileManager =
    !remoteWorkspace &&
    !!fsSource?.openInFileManager &&
    !!getAgentHostOrNull()?.openFileManagerAt
  /**
   * 「重新从磁盘读当前文件」的按钮 —— 挂在**标签自己身上**，关闭 × 的左侧
   * （`PanelTab` 的 `actions` 槽位）。
   *
   * 之前它在 Monaco 工具栏右侧（`actions`）：
   * - 预览态下 Monaco 整块不挂 → 按钮跟着消失，而「Agent 刚改完盘上的文件，我想把新内容
   *   拉回来」恰恰在预览 markdown 时最需要；
   * - 它是**文件**层面的动作，不是「编辑器这个控件」的动作，挂在编辑器工具栏里本来就别扭。
   *
   * **不能直接删**：Agent 改过磁盘上的文件之后，这是唯一能把新内容拉回来、并且把标签重新
   * 标回「干净」的入口（`reloadTab` 会同时写 `savedContent`）。
   *
   * 做成**按路径生成**而不是给激活标签做一颗常量：每颗标签都有它（理由见 `PanelTab`
   * 文件头「宽度稳定」），点哪颗刷新哪颗。
   */
  const reloadAction = (path: string): ReactNode => (
    // 用 `RowActionButton` + 原生 `title`（不用 `IconTip`）：它和 × 同处一个 hover 浮层，
    // 两颗按钮的提示形态得一致 —— 一颗是 Radix 气泡、一颗是原生 title，同一个位置弹出
    // 两种东西很怪；`PanelTab` 里的 × 用的正是原生 title
    <RowActionButton
      title={t("从磁盘重新读取")}
      aria-label={t("从磁盘重新读取")}
      className="grid size-[24px] place-items-center p-0 [@media(hover:none)]:p-0"
      onClick={() => requestReload(path)}
    >
      <RefreshCw className="size-3.5" />
    </RowActionButton>
  )

  /** Git diff 的刷新动作也挂在对应标签上，和文件标签的磁盘刷新保持一致。 */
  const reloadDiffAction = (tab: DiffTab): ReactNode =>
    // 历史提交的 diff 是快照，没有「重拉」这回事：给了按钮也只会把内容换掉或原地空转
    tab.commit ? null : (
      <RowActionButton
        title={t('刷新 diff')}
        aria-label={t('刷新 diff')}
        disabled={tab.loading}
        className="grid size-[24px] place-items-center p-0 [@media(hover:none)]:p-0"
        onClick={() => void loadGitDiff(tab)}
      >
        <RefreshCw className={cn('size-3.5', tab.loading && 'animate-spin')} />
      </RowActionButton>
    )
  /**
   * 「预览 / 编辑源码」切换钮：挂在**标签条右侧动作区的最右端**（`保存` 之后）。
   *
   * 行号 / 换行 / 保存按文件类型和模式显示，统一放在模式切换左侧。
   * 动作区不换行，模式切换在最右端，不能随编辑态工具显隐跳位。
   *
   * （历史上它一度被塞进 Monaco 自己的工具栏，理由是「跟行号/换行同生共死」；代价是
   * **预览态下 Monaco 整块不挂、切换钮跟着消失** —— 切到预览就再也切不回来。标签条这条
   * 横条两种模式下都在，才是它该待的地方。）
   *
   * 外框（24px 按钮 + p-0.5 + 1px 边框）正好 28px 高，与工具条其它 28px 按钮齐平。
   */
  const viewModeToggle =
    activeTab && hasDualView(activeTab.kind) ? (
      <SegmentedToggle
        value={activeTab.viewMode}
        onChange={(next) => patchTab(activeTab.path, { viewMode: next })}
        options={[
          { value: 'preview', label: t('预览'), icon: <Eye className="size-4" /> },
          { value: 'edit', label: t('编辑源码'), icon: <Pencil className="size-4" /> }
        ]}
      />
    ) : null
  /** 上传只看数据源能力；desktop 也复用 JSON + base64 通道，不依赖本机路径。 */
  const canUpload = !!fsSource?.upload
  const uploadDropBlocked = uploading.length > 0 || uploadConflict !== null

  const dropDirectoryAt = (event: ReactDragEvent<HTMLDivElement>): string => {
    const row = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-tree-path]') : null
    return uploadDropDirectory(row && event.currentTarget.contains(row)
      ? { path: row.dataset.treePath ?? '', type: row.dataset.treeType ?? 'file' }
      : null)
  }
  const handleUploadDragOver = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!canUpload || !isUploadFileDrag(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    const blocked = uploadBusyRef.current || uploadDropBlocked
    event.dataTransfer.dropEffect = blocked ? 'none' : 'copy'
    setUploadDropDir(blocked ? null : dropDirectoryAt(event))
  }
  const handleUploadDrop = (event: ReactDragEvent<HTMLDivElement>): void => {
    if (!canUpload || !isUploadFileDrag(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    setUploadDropDir(null)
    if (uploadBusyRef.current || uploadDropBlocked) return
    const dir = dropDirectoryAt(event)
    const { files, directories } = collectUploadDrop(event.dataTransfer)
    if (directories > 0) toast.info(t('暂不支持拖入文件夹，请选择文件上传'))
    if (files.length > 0) void runUpload(dir, files)
  }
  /** 右侧内容区要显示的报错：树加载失败优先，其次是当前标签自己的读写错误 */
  const panelError = loadError ?? activeTab?.error ?? null

  /** 命名弹窗的文案：新建（文件 / 文件夹）与重命名共用同一套 UI，这里按 mode 定标题 / 说明 / 占位 / 按钮 */
  const nameDialogText = ((): NameDialogText | null => {
    if (nameDialog === null) return null
    if (nameDialog.mode === 'rename') {
      const base = nameDialog.path.split('/').pop() ?? nameDialog.path
      return {
        title: t('重命名'),
        description: t('把「{name}」改成新名字。', { name: base }),
        placeholder: t('输入新名字'),
        confirm: t('重命名'),
        busy: t('重命名中…')
      }
    }
    const kindLabel = nameDialog.kind === 'file' ? t('文件') : t('文件夹')
    return {
      title: t('新建{kind}', { kind: kindLabel }),
      description: t('在「{dir}」下新建一个{kind}。', { dir: nameDialog.dir || '/', kind: kindLabel }),
      placeholder: nameDialog.kind === 'file' ? t('输入文件名（如 index.ts）') : t('输入文件夹名'),
      confirm: t('创建'),
      busy: t('创建中…')
    }
  })()

  /**
   * 文件树**空白处**的右键菜单（桌面端）：根目录本身没有条目可右键，新建 / 上传 / 粘贴到根目录
   * 这些「不针对某一行」的动作就落在这里。作用范围恒为**根目录**（列表下方的留白不属于任何目录）。
   *
   * 定义位置必须在 `canUpload` 之后：它在这里是**当场求值**的（不是延迟调用的函数），
   * 放到上面会踩 `const` 的 TDZ —— 报「Cannot access 'canUpload' before initialization」。
   */
  const blankMenuActions = (): MenuAction[] => {
    const rootAbs = fsSource?.absolutePath?.('')?.replace(/[\\/]+$/, '') ?? ''
    return [
      ...(clipboard
        ? [
            {
              label: t('粘贴'),
              icon: <ClipboardPaste className="size-4" />,
              run: () => requestPaste('')
            }
          ]
        : []),
      {
        label: t('复制当前路径'),
        icon: <ClipboardCopy className="size-4" />,
        run: () =>
          rootAbs
            ? copyText(rootAbs, t('已复制路径：{path}', { path: rootAbs }))
            : copyText(rootLabel, t('已复制：{name}', { name: rootLabel }))
      },
      // 空白处 = 根目录：在系统文件管理器里打开这个工作区目录（仅 desktop，见 canOpenInFileManager）
      ...(canOpenInFileManager
        ? [
            {
              label: t('在文件管理器中打开'),
              icon: <FolderOpen className="size-4" />,
              run: () => void handleOpenInFileManager('')
            }
          ]
        : []),
      ...(onOpenInTerminal && fsSource?.absolutePath
        ? [
            {
              label: t('在终端中打开'),
              icon: <SquareTerminal className="size-4" />,
              run: () => handleOpenInTerminal('')
            }
          ]
        : []),
      ...(fsSource?.createFile
        ? [
            {
              label: t('新建文件'),
              icon: <FilePlus2 className="size-4" />,
              run: () => handleNewEntry('file', '')
            }
          ]
        : []),
      ...(fsSource?.write
        ? [
            {
              label: t('新建临时文件'),
              icon: <FilePenLine className="size-4" />,
              run: () => handleNewDraft('')
            }
          ]
        : []),
      ...(fsSource?.mkdir
        ? [
            {
              label: t('新建文件夹'),
              icon: <FolderPlus className="size-4" />,
              run: () => handleNewEntry('folder', '')
            }
          ]
        : []),
      ...(canUpload
        ? [
            {
              label: t('上传文件'),
              icon: <Upload className="size-4" />,
              run: () => openUploadPicker('')
            }
          ]
        : []),
      { label: t('刷新'), icon: <RefreshCw className="size-4" />, run: refresh }
    ]
  }

  /** 空白处右键菜单项（与条目菜单同一套 `ContextMenuItem` 渲染） */
  const blankMenuItems: ReactNode = (
    <>
      {blankMenuActions().map((a) => (
        <ContextMenuItem key={a.label} variant={a.danger ? 'destructive' : undefined} onClick={a.run}>
          {a.icon}
          <span>{a.label}</span>
        </ContextMenuItem>
      ))}
    </>
  )

  /**
   * 文件树列表本体。桌面端外面还套一层「空白处右键菜单」（见 `blankMenuItems`），手机端裸着
   * —— 手机上长按行已经有底部动作抽屉，再给空白处挂一层 ContextMenu 会和它抢长按手势。
   */
  const treeListContent = (
    <AutoHideScrollbar
      ref={treeListRef}
      className="min-h-0 flex-1 overflow-auto"
      onKeyDown={handleTreeKeyDown}
      // 点树的空白处 = 取消选择：这样 Ctrl+V 会退回「当前目录 / 根目录」，而不是打向某一行
      onClick={(e) => {
        if (!isBlankAreaTarget(e.target, e.currentTarget)) return
        setSelection([])
        anchorPathRef.current = null
      }}
      // 右键：行上的菜单由行自己的 ContextMenu 负责（那里已经 preventDefault），这里只接空白处。
      // 命中行时同样 preventDefault —— Radix 的 Trigger 用 composeEventHandlers 合成，
      // 见到 defaultPrevented 就不开，于是不会一右击弹出两份菜单。
      onContextMenu={(e) => {
        if (!isBlankAreaTarget(e.target, e.currentTarget)) e.preventDefault()
      }}
    >
      {/* `min-h-full` + 末尾 `flex-1` 的留白：列表短时把剩余高度铺满，长时也至少留一截空白 ——
          那块空白正是右键「粘贴 / 复制当前路径 / 新建 / 上传 / 刷新」的落点 */}
      <div className="flex min-h-full flex-col">
        <div className="pb-2">
          {dirs['']?.entries ? (
            <>
              {dirs['']!.entries!.map((e) => renderEntry(e, 0))}
              {/* 根目录太大没列全：与子目录同一句提示（根目录没有「上一行」可挂） */}
              {dirs['']!.truncated && (
                <div className="py-1 pr-2 pl-2 text-xs text-amber-600/90 dark:text-amber-400/90">
                  {t("目录条目过多，未全部列出")}
                </div>
              )}
            </>
          ) : dirs['']?.loading ? (
            // 根目录首次加载保留「读取中…」提示（首次打开面板时树是空的，没有箭头可看）；
            // 子目录展开态由行首箭头表示，不做占位
            <div className="flex items-center gap-1.5 px-3 py-2 text-sm text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" />
              {t("读取中…")}
            </div>
          ) : null}
        </div>
        <div data-fs-blank="" aria-hidden className="min-h-16 flex-1" />
      </div>
    </AutoHideScrollbar>
  )
  const treeList = (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={handleUploadDragOver}
      onDragOver={handleUploadDragOver}
      onDragLeave={(event) => {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return
        setUploadDropDir(null)
      }}
      onDrop={handleUploadDrop}
    >
      {treeListContent}
      {canUpload && uploadDropDir !== null && !uploadDropBlocked ? (
        <div className="pointer-events-none absolute inset-2 z-20 flex items-end justify-center rounded-md border-2 border-dashed border-primary bg-primary/5 p-3">
          <div role="status" className="flex min-w-0 items-center gap-2 rounded-md bg-background px-3 py-2 text-sm text-foreground shadow-sm">
            <Upload className="size-4 shrink-0 text-primary" />
            <span className="min-w-0 break-all">
              {t('松手上传到「{dir}」', { dir: uploadDropDir || rootLabel })}
            </span>
          </div>
        </div>
      ) : null}
    </div>
  )

  /**
   * 在树里展开祖先目录（没加载过的拉一次），滚到目标行并选中它。
   * 定位当前文件与文件名搜索里的目录命中共用这一条。
   */
  const revealInTree = async (target: string, type: 'file' | 'dir'): Promise<void> => {
    if (searchOpen) closeSearch()
    const segments = target.split('/').filter(Boolean)
    const ancestors = segments
      .slice(0, -1)
      .map((_, index) => segments.slice(0, index + 1).join('/'))
    for (const dir of ancestors) {
      const state = dirs[dir]
      if (state?.open && state.entries) continue
      await fetchDir(dir, false)
    }
    const entry: AgentFsEntry = {
      name: segments[segments.length - 1] || target,
      path: target,
      type
    }
    setSelection([entry])
    anchorPathRef.current = target
    let attempts = 0
    const scrollToRow = (): void => {
      const root = treeListRef.current
      const row = root
        ? Array.from(root.querySelectorAll<HTMLElement>('[data-tree-path]')).find(
            (el) => el.dataset.treePath === target
          )
        : undefined
      if (!row) {
        if (attempts++ < 30) requestAnimationFrame(scrollToRow)
        return
      }
      row.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
    requestAnimationFrame(scrollToRow)
  }

  /**
   * 定位右侧当前 active 文件在树里的那一行。草稿标签没有磁盘路径，按钮会禁用。
   */
  const locateActiveFile = async (): Promise<void> => {
    const target = activeTreePath
    if (!target) return
    await revealInTree(target, 'file')
  }

  type OrderedPanelTab =
    | { type: 'file'; key: string; tab: OpenTab }
    | { type: 'diff'; key: string; tab: DiffTab }
  const orderedPanelTabs = tabOrder.reduce<OrderedPanelTab[]>((ordered, key) => {
    const file = tabs.find((tab) => rightFileTabKey(tab.path) === key)
    if (file) {
      ordered.push({ type: 'file', key, tab: file })
      return ordered
    }
    const diff = diffTabs.find((tab) => tab.key === key)
    if (diff) ordered.push({ type: 'diff', key, tab: diff })
    return ordered
  }, [])

  const draftBeingSaved = saveDialogPath
    ? tabs.find((tab) => tab.path === saveDialogPath && tab.draft)
    : undefined

  /** 标签条溢出时的左右滚动箭头（与主区域 `PanelGroupHeader` 同一颗幽灵图标钮） */
  const tabArrow = (direction: -1 | 1): ReactNode => {
    const back = direction === -1
    const title = back ? t('向左滚动标签') : t('向右滚动标签')
    return tabScroll.edges.overflow && (
      <Button
        data-tab-scroll={direction}
        variant="ghost"
        size="icon"
        className="size-7! shrink-0 text-muted-foreground"
        aria-label={title}
        title={title}
        disabled={back ? !tabScroll.edges.left : !tabScroll.edges.right}
        onClick={() => tabScroll.scroll(direction)}
      >
        {back ? <ChevronLeft /> : <ChevronRight />}
      </Button>
    )
  }

  /**
   * 文件 / diff 标签沿用主区域标签的视觉规格（`variant="tab"` + `.workspace-tab`）：
   * 悬停 / 选中跟随主题 tabStyle，选中态常显行尾刷新与关闭图标，右缘渐变遮罩按标签
   * 当下的底色取色。宽度与主区域标签一致，两处标签条肉眼上就是同一套控件。
   */
  const tabClassName = 'workspace-tab app-no-drag min-w-[100px] max-w-[180px] shrink-0'

  return (
    <SplitFrame
      containerRef={containerRef}
      onKeyDownCapture={handleKeyDown}
    >
      {/* 只过渡负边距：树内布局和滚动位置不变，右栏同步吃掉腾出的空间，拖宽时仍跟手。 */}
      <PaneShell
        inert={treePaneHidden}
        className={cn(
          'flex min-h-0 min-w-0 flex-col outline-none',
          singlePane ? 'flex-1' : 'shrink-0 overflow-hidden border-r border-border/70',
          singlePane && filePaneShown && 'hidden',
          split && 'motion-safe:transition-[margin-left] motion-safe:duration-200 motion-safe:ease-out'
        )}
        style={singlePane ? undefined : {
          width: treeWidthCss,
          maxWidth: FILES_PANE_MAX_WIDTH_CSS,
          marginLeft: treePaneHidden ? `calc(-1 * min(${treeWidthCss}, ${FILES_PANE_MAX_WIDTH_CSS}))` : 0
        }}
      >
        <div className="flex h-10 shrink-0 items-center gap-1.5 px-2">
          <span className="min-w-0 flex-1 truncate text-sm font-medium" title={rootLabel}>
            {rootLabel}
          </span>
          <div className="flex min-w-0 max-w-full shrink-0 items-center gap-0.5 overflow-x-auto no-scrollbar">
            {canSearch && (
              <IconTip label={searchOpen ? t('关闭搜索') : t('搜索文件（Ctrl / ⌘ + Shift + F 搜内容）')}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className={cn('size-7!', searchOpen ? 'text-primary' : 'text-muted-foreground')}
                  aria-label={searchOpen ? t('关闭搜索') : t('搜索文件（Ctrl / ⌘ + Shift + F 搜内容）')}
                  aria-pressed={searchOpen}
                  onClick={() =>
                    searchOpen
                      ? closeSearch()
                      : openSearch(undefined, canSearchFiles ? 'filename' : 'content')
                  }
                >
                  <Search />
                </Button>
              </IconTip>
            )}
            <IconTip label={t('定位到当前文件')}>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7! text-muted-foreground"
                aria-label={t('定位到当前文件')}
                disabled={!activeTreePath}
                onClick={() => void locateActiveFile()}
              >
                <LocateFixed />
              </Button>
            </IconTip>
            {/* 桌面端头部只留两颗常驻开关：新建 / 上传 / 粘贴到根目录都收进了**文件树空白处的
                右键菜单**（见 `blankMenuActions`）—— 根目录没有条目可右键这件事，改由「列表下方
                那块留白」承担，头部不必再挤一排按钮。
                手机端没有右键，这几个入口仍留在头部。 */}
            {isMobile && (
              <MobileFilesHeaderActions
                canUpload={canUpload}
                uploading={uploading.length > 0}
                uploadTarget={currentPasteTarget()}
                clipboardLabel={
                  clipboard
                    ? clipboard.entries.length > 1
                      ? t('{count} 项', { count: clipboard.entries.length })
                      : clipboard.entries[0].name
                    : null
                }
                onNewFile={() => handleNewEntry('file', '')}
                onNewDraft={() => handleNewDraft('')}
                onNewFolder={() => handleNewEntry('folder', '')}
                onUpload={() => openUploadPicker(currentPasteTarget())}
                onPasteRoot={() => requestPaste('')}
              />
            )}
            {/* 「显示被忽略的文件」：工作区来源独有（见 canShowIgnored）。
                默认藏起来的是内置黑名单（node_modules / .git / dist / vendor / .env…）
                与工作区 .gitignore 命中的条目 —— Agent 的工具该看不见它们，但人要看得见 */}
            {canShowIgnored && (
              <IconTip
                label={
                  showIgnored
                    ? t('隐藏被忽略的文件（.gitignore / 默认规则）')
                    : t('显示被忽略的文件（.gitignore / 默认规则）')
                }
              >
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className={cn(
                    'size-7!',
                    showIgnored ? 'text-primary' : 'text-muted-foreground'
                  )}
                  aria-label={t("显示被忽略的文件")}
                  aria-pressed={showIgnored}
                  onClick={() => setShowIgnored(!showIgnored)}
                >
                  {showIgnored ? <Eye /> : <EyeOff />}
                </Button>
              </IconTip>
            )}
            {/* 折叠所有 / 展开折叠前的树：一次收起全部分支，再点一次回到折叠前那个展开态。
                没展开任何子目录时置灰（点了也没反应）；折叠后高亮，形态一眼可辨 */}
            <IconTip label={collapsedFrom ? t('展开折叠前的目录') : t('折叠所有目录')}>
              <Button
                variant="ghost"
                size="icon-sm"
                className={cn(
                  'size-7!',
                  collapsedFrom ? 'text-primary' : 'text-muted-foreground'
                )}
                aria-label={collapsedFrom ? t('展开折叠前的目录') : t('折叠所有目录')}
                aria-pressed={collapsedFrom !== null}
                disabled={!collapsedFrom && !hasOpenDirs}
                onClick={collapsedFrom ? restoreCollapsedDirs : collapseAllDirs}
              >
                {collapsedFrom ? <ChevronsUpDown /> : <ChevronsDownUp />}
              </Button>
            </IconTip>
            <IconTip label={t("刷新文件树")}>
              <Button variant="ghost" size="icon-sm" className="size-7! text-muted-foreground" aria-label={t("刷新文件树")} onClick={refresh}>
                <RefreshCw />
              </Button>
            </IconTip>
          </div>
        </div>
        {canSearch && searchOpen && (
          <div className="flex shrink-0 flex-col gap-1.5 px-2 pb-2">
            <div className="relative">
              <Input
                ref={searchInputRef}
                autoFocus
                variant="muted"
                prepend={
                  <div className="flex items-center gap-1">
                    {canSearchFiles && canSearchContent ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger
                          aria-label={t('搜索方式')}
                          className="flex h-6 items-center gap-0.5 rounded px-1.5 text-xs font-medium text-muted-foreground outline-none transition-colors hover:bg-foreground/10 hover:text-foreground focus-visible:bg-foreground/10"
                        >
                          {activeSearchMode === 'filename' ? t('文件名') : t('内容')}
                          <ChevronDown className="size-3" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="start" sideOffset={6} className="min-w-28">
                          <DropdownMenuItem
                            onClick={() => {
                              setSearchMode('filename')
                              focusSearchInput()
                            }}
                          >
                            <span className="flex-1">{t('文件名')}</span>
                            {activeSearchMode === 'filename' && <Check className="size-3.5 text-primary" />}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              setSearchMode('content')
                              focusSearchInput()
                            }}
                          >
                            <span className="flex-1">{t('内容')}</span>
                            {activeSearchMode === 'content' && <Check className="size-3.5 text-primary" />}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      <span className="px-1 text-xs text-muted-foreground">
                        {activeSearchMode === 'filename' ? t('文件名') : t('内容')}
                      </span>
                    )}
                    <span aria-hidden className="h-3.5 w-px bg-border" />
                  </div>
                }
                value={searchQuery}
                placeholder={
                  activeSearchMode === 'filename'
                    ? t('输入文件名或路径')
                    : t('搜索内容（至少 2 字符）')
                }
                className="h-8 pr-7 text-sm"
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                    e.preventDefault()
                    searchRunRef.current?.submit()
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    closeSearch()
                  }
                }}
              />
              {searchQuery && (
                <button
                  type="button"
                  aria-label={t('清除搜索')}
                  className="absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                  onClick={() => setSearchQuery('')}
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            {/* 搜索范围：默认整个工作区；目录右键「在此目录中搜索」会把它填成那个目录 */}
            <div className="relative">
              <FolderSearch className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                variant="muted"
                value={searchPath}
                placeholder={t('搜索范围（默认整个工作区）')}
                title={t('搜索范围：相对工作区的目录，例如 src')}
                aria-label={t('搜索范围')}
                className="h-8 pr-7 pl-7 text-sm"
                onChange={(e) => setSearchPath(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                    e.preventDefault()
                    searchRunRef.current?.submit()
                  }
                  if (e.key === 'Escape') {
                    e.preventDefault()
                    closeSearch()
                  }
                }}
              />
              {searchPath && (
                <button
                  type="button"
                  aria-label={t('清除搜索范围')}
                  className="absolute top-1/2 right-1.5 inline-flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                  onClick={() => setSearchPath('')}
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </div>
        )}
        {/* 树的快捷键挂在列表这一层（不是整个面板）：右 Monaco 的文本编辑快捷键不能被吞掉。
            桌面端整块再套一层 ContextMenu：右击空白处弹「粘贴 / 复制当前路径 / 新建 / 上传 / 刷新」 */}
        {searchOpen &&
        searchQuery.trim().length >=
          (activeSearchMode === 'filename' ? MIN_FILE_NAME_SEARCH_LENGTH : 2) ? (
          activeSearchMode === 'filename' ? (
            <FileNameSearchResults
              query={nameResultQuery}
              result={nameResult}
              loading={searching}
              onOpenFile={openFileNameHit}
              onOpenDir={(hit) => void revealInTree(hit.path, 'dir')}
            />
          ) : (
            <ContentSearchResults
              query={resultQuery}
              result={searchResult}
              loading={searching}
              onOpen={openSearchHit}
            />
          )
        ) : isMobile ? (
          treeList
        ) : (
          <ContextMenu>
            <ContextMenuTrigger asChild>{treeList}</ContextMenuTrigger>
            <ContextMenuContent className="w-48">{blankMenuItems}</ContextMenuContent>
          </ContextMenu>
        )}
      </PaneShell>

      {split && !paneCollapsed && (
        <ResizeHandle
          width={treePaneWidth}
          min={FILES_PANE_MIN_WIDTH}
          max={paneMaxWidth}
          onResize={setFilesPaneWidth}
          onDoubleClick={resetTreePaneWidth}
        />
      )}

      {split && (
        <div className="relative z-20 w-0 shrink-0">
          <button
            type="button"
            aria-label={toggleTreeLabel}
            aria-expanded={!paneCollapsed}
            title={toggleTreeLabel}
            onClick={() => setFilesPaneCollapsed(!paneCollapsed)}
            className={cn(
              'absolute top-1/5 left-0 flex h-9 w-5 items-center justify-center border border-border bg-background text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out',
              paneCollapsed ? 'rounded-r-md border-l-0' : '-translate-x-full rounded-l-md border-r-0'
            )}
          >
            {paneCollapsed ? <ChevronRight className="size-4" /> : <ChevronLeft className="size-4" />}
          </button>
        </div>
      )}

      {openWithEntry && <OpenWithDialog
        key={openWithEntry.path}
        path={openWithEntry.path}
        previewOnly={!!source || !workspaceId}
        onClose={() => setOpenWithEntry(null)}
        onChoose={opener => {
          setOpenWithEntry(null)
          void doOpen(openWithEntry, { selectedOpener: opener, viewMode: 'preview' })
        }}
      />}
      {/* 右：标签条 + 预览 / 编辑区 */}
      <PaneShell
        className={
          split
            ? 'flex min-h-0 min-w-0 flex-1 flex-col'
            : cn('flex min-h-0 min-w-0 flex-1 flex-col', singlePane && !filePaneShown && 'hidden')
        }
        style={split ? { overflow: 'hidden' } : undefined}
      >
        <div
          className="flex h-9 shrink-0 items-center gap-1 border-b border-border/70 px-1"
          onDoubleClick={(event) => {
            if (!fsSource?.write || event.button !== 0) return
            const target = event.target
            if (target === event.currentTarget || target === tabScroll.viewport.current || target === tabScroll.strip.current) {
              handleNewDraft('')
            }
          }}
        >
          {singlePane && (
            <button
              type="button"
              aria-label={t('返回文件列表')}
              title={t('返回文件列表')}
              onClick={() => setPane('tree')}
              className="-ml-0.5 shrink-0 rounded-md p-1 text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
            >
              <ChevronLeft className="size-4" />
            </button>
          )}
          {tabArrow(-1)}
          <div
            ref={tabScroll.viewport}
            className="flex h-full min-w-0 flex-1 items-center overflow-x-auto no-scrollbar"
          >
            <div ref={tabScroll.strip} className="flex h-full w-max items-center">
            <AnimatePresence initial={false}>
              {orderedPanelTabs.map((entry) => {
                if (entry.type === 'diff') {
                  const diffTab = entry.tab
                  const name = diffTab.path.split('/').pop() ?? diffTab.path
                  const scope = diffTab.commit
                    ? t('提交 {short}', { short: diffTab.commit.short })
                    : diffTab.staged
                      ? t('已暂存')
                      : t('未暂存')
                  const fullPath = diffTab.commit?.label ?? diffTab.path
                  return (
                    <motion.div
                      key={diffTab.key}
                      initial={{ width: 0, opacity: 0 }}
                      animate={{ width: 'auto', opacity: 1 }}
                      exit={{ width: 0, opacity: 0 }}
                      transition={reduceMotion ? { duration: 0 } : { duration: 0.18, ease: [0.2, 0, 0, 1] }}
                      className="flex h-full shrink-0 items-center overflow-hidden"
                    >
                    <ContextMenu>
                      <ContextMenuTrigger asChild>
                        <PanelTab
                          data-tab-key={diffTab.key}
                          data-active={activeDiffKey === diffTab.key || undefined}
                          data-focused={visible || undefined}
                          variant="tab"
                          active={activeDiffKey === diffTab.key}
                          label={`${name} · ${scope}`}
                          title={`${fullPath} · ${scope}`}
                          actions={reloadDiffAction(diffTab)}
                          icon={
                            diffTab.commit ? (
                              <History className="size-3.5" />
                            ) : (
                              <GitBranch className="size-3.5" />
                            )
                          }
                          onActivate={() => {
                            activateDiff(diffTab.key)
                            setPane('file')
                          }}
                          onClose={() => closeDiffTab(diffTab.key)}
                          onAuxClick={(event) => {
                            if (event.button === 1) closeDiffTab(diffTab.key)
                          }}
                          className={tabClassName}
                        />
                      </ContextMenuTrigger>
                      <ContextMenuContent className="w-44">
                        {tabMenuItems(diffTab.key)}
                      </ContextMenuContent>
                    </ContextMenu>
                    </motion.div>
                  )
                }
                const fileTab = entry.tab
                const isActive = fileTab.path === activeId
                const tabDirty =
                  !!fileTab.draft || fileTab.content !== fileTab.savedContent
                const name =
                  fileTab.draft?.name ?? fileTab.path.split('/').pop() ?? fileTab.path
                return (
                  <motion.div
                    key={entry.key}
                      initial={{ width: 0, opacity: 0 }}
                    animate={{ width: 'auto', opacity: 1 }}
                    exit={{ width: 0, opacity: 0 }}
                    transition={reduceMotion ? { duration: 0 } : { duration: 0.18, ease: [0.2, 0, 0, 1] }}
                    className="flex h-full shrink-0 items-center overflow-hidden"
                  >
                  <ContextMenu>
                    <ContextMenuTrigger asChild>
                      <PanelTab
                        data-tab-key={entry.key}
                        data-active={isActive || undefined}
                        data-focused={visible || undefined}
                        variant="tab"
                        active={isActive}
                        label={name}
                        title={fileTab.draft ? t('临时文件 · {name}', { name }) : fileTab.path}
                        actions={fileTab.draft ? undefined : reloadAction(fileTab.path)}
                        icon={
                          <span className="relative inline-flex [&>svg]:size-3.5">
                            {fileTab.draft ? (
                              <FilePenLine className="size-3.5" />
                            ) : (
                              <FileTypeIcon name={name} />
                            )}
                            {tabDirty && (
                              <span className="absolute -top-1 -right-1 size-1.5 rounded-full bg-amber-500 ring-1 ring-background" />
                            )}
                          </span>
                        }
                        onActivate={() => {
                          activateFile(fileTab.path)
                          setPane('file')
                        }}
                        onClose={() => requestCloseTab(fileTab.path)}
                        onAuxClick={(event) => {
                          if (event.button === 1) requestCloseTab(fileTab.path)
                        }}
                        className={tabClassName}
                      />
                    </ContextMenuTrigger>
                    <ContextMenuContent className="w-44">
                      {tabMenuItems(entry.key)}
                    </ContextMenuContent>
                  </ContextMenu>
                  </motion.div>
                )
              })}
            </AnimatePresence>
            </div>
          </div>
          {tabArrow(1)}
          {activeTab && (
            <div className="flex shrink-0 items-center gap-1.5 px-2">
              {!activeTab.draft && canReveal && (
                <IconTip label={t('在文件管理器中显示')}>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="size-7! text-muted-foreground"
                    aria-label={t('在文件管理器中显示')}
                    onClick={() => void handleReveal(activeTab.path)}
                  >
                    <FolderSearch />
                  </Button>
                </IconTip>
              )}
              {editable && (
                <FileTextActions kind={activeTab.kind} viewMode={activeTab.viewMode} editable={editable}
                  lineNumbers={lineNumbers} wordWrap={wordWrap}
                  saving={activeTab.saving} saveDisabled={!dirty} onSave={() => void save()} />
              )}
              {viewModeToggle}
            </div>
          )}
        </div>

        <FilesPanelBodies
          imageSource={app?.api && workspaceId ? { api: app.api, workspaceId } : undefined}
          files={tabs}
          diffs={diffTabs}
          activeFilePath={activeId}
          activeDiffKey={activeDiffKey}
          renderDiffHeader={reloadDiffAction}
          onOpenDiffFile={(diff, line) => {
            if (diff.deleted) return
            setRevealRequest({ path: diff.path, line, query: '', nonce: ++revealSeqRef.current })
            void doOpen({ name: diff.path.split('/').pop() ?? diff.path, path: diff.path, type: 'file' }, { viewMode: 'edit' })
          }}
          panelError={panelError}
          source={fsSource ?? undefined}
          wordWrap={wordWrap}
          onWordWrapChange={setWordWrap}
          lineNumbers={lineNumbers}
          reveal={revealTarget}
          onInsertSnippet={onInsertSnippet}
          onChange={(path, content) => patchTab(path, { content })}
          onZoom={setImageZoomSrc}
        />
      </PaneShell>

      {canUpload && (
        <input
          ref={uploadInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const picked = Array.from(e.target.files ?? [])
            const dir = uploadTarget ?? ''
            setUploadTarget(null)
            e.target.value = ''
            if (picked.length > 0) void runUpload(dir, picked)
          }}
        />
      )}
      <SaveFileDialog
        open={saveDialogPath !== null}
        initialDir={draftBeingSaved?.draft?.dir ?? ''}
        defaultName={draftBeingSaved?.draft?.name ?? '未命名.txt'}
        dirSource={saveDirSource}
        onOpenChange={(open) => {
          if (!open) setSaveDialogPath(null)
        }}
        onSave={saveDraftAs}
        onSaved={(path) => {
          const draftPath = saveDialogPath
          setSaveDialogPath(null)
          if (!draftPath) return
          toast.success(t('已保存'))
          commitDraftTab(draftPath, path, savingDraftContentRef.current)
          refresh()
        }}
      />
      {linkEntry && fsSource?.inspectLink && <LinkDialog entry={linkEntry} inspect={fsSource.inspectLink}
        close={() => setLinkEntry(null)} run={action => runLink(linkEntry, action)} />}
      <FilesPanelOverlays
        mobileMenuEntry={mobileMenuEntry}
        menuActionsOf={menuActionsOf}
        onCloseMobileMenu={() => setMobileMenuEntry(null)}
        mobileMenuFinalFocus={() => finishMenuFocus(true)}
        uploadConflict={uploadConflict}
        onCloseUploadConflict={() => setUploadConflict(null)}
        uploading={uploading}
        onConfirmOverwrite={() => {
          const pending = uploadConflict
          if (!pending) return
          setUploadConflict(null)
          void runUpload(pending.dir, pending.files, true)
        }}
        deletingEntries={deletingEntries}
        onCloseDelete={() => setDeletingEntries([])}
        onConfirmDelete={() => void confirmDelete()}
        pastingDir={pastingDir}
        clipboard={clipboard}
        parentDirOf={parentDirOf}
        onClosePaste={() => setPastingDir(null)}
        onConfirmPaste={() => void confirmPaste()}
        nameDialogText={nameDialogText}
        nameInput={nameInput}
        onNameInputChange={setNameInput}
        nameBusy={nameBusy}
        onCloseNameDialog={() => {
          setNameDialog(null)
          setNameInput('')
        }}
        onConfirmName={() => void confirmName()}
        pendingReload={pendingReload}
        onCloseReload={() => setPendingReload(null)}
        onConfirmReload={(path) => {
          const confirmedContent = tabsRef.current.find((tab) => tab.path === path)?.content
          setPendingReload(null)
          if (confirmedContent !== undefined) void reloadTab(path, confirmedContent)
        }}
        imageZoomSrc={imageZoomSrc}
        fileName={fileName}
        onImageZoomOpenChange={(open) => {
          if (!open) setImageZoomSrc(null)
        }}
      />
    </SplitFrame>
  )
}
