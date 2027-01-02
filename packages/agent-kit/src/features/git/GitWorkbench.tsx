/** 会话内唯一 Git 工作台。所有来源选择都只替换内部预览，不打开文件 Diff 标签。 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, CloudDownload, FolderGit2, List, ListTree, MoreHorizontal, Network, RefreshCw, Settings, Upload } from 'lucide-react'
import { toast } from 'sonner'
import type { GitActionInput, GitBranchesResult, GitCommit, GitOperationState, GitStashEntry, GitStatusResult } from '@fizz/workspace/git'
import { Alert, AlertTitle } from '@fizz/ui/alert'
import { Button } from '@fizz/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from '@fizz/ui/dropdown-menu'
import { Empty, EmptyDescription, EmptyHeader } from '@fizz/ui/empty'
import { Spinner } from '@fizz/ui/spinner'
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from '@fizz/ui/alert-dialog'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { errorMessage } from '@fizz/agent-kit/shared/lib/stores/shared'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import { setPanelWidth, usePanelWidth } from '@fizz/agent-kit/shared/lib/panel-width'
import { setGitTreeView, useGitTreeView } from '@fizz/agent-kit/shared/lib/git-view-prefs'
import { ResizeHandle } from '@fizz/agent-kit/shared/components/ResizeHandle'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { useConversationPanelContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { requestOpenWorkspaceFile } from '@fizz/agent-kit/features/files/open-file'
import { BranchPicker } from '@fizz/agent-kit/features/chat/BranchPicker'
import { GitHistorySection, GitStashesSection, type GitPage } from './GitReferencePane'
import type { ReferenceSections } from './GitDisclosure'
import { NotARepoState } from './NotARepoState'
import { GitCommitDetail } from './GitCommitDetail'
import { GitRepoPicker } from './GitRepoPicker'
import { repoPathOpenPath } from './open-file-policy'
import { GitDiffPreview } from './GitDiffPreview'
import { GitConflictEditor } from './GitConflictEditor'
import { GitSettingsDialog } from './GitSettingsDialog'
import { DirectoryMappingsDialog } from './DirectoryMappingsDialog'
import { reconcileGitPreview, type GitPreviewTarget } from './git-workbench-state'

export interface GitChangesSlot {
  onOpenDiff: (path: string, staged: boolean, deleted: boolean, openPath?: string) => void
  onRepositoryStatus: (status: GitStatusResult | null) => void
  /** 首次状态请求已落定（成功或失败）：用于避免「加载中先亮一下正常界面」再切成非仓库提示 */
  onStatusSettled: () => void
  onDiffsRefresh: () => void
  /** 本地更改面板手动刷新（顶部刷新按钮统一触发）进行中，顶部图标据此转圈 */
  onRefreshingChange: (refreshing: boolean) => void
  /** 本地更改面板的写操作忙碌态与进行中文案（顶部栏据此禁用 / 展示忙碌指示） */
  onBusyChange: (busy: boolean, label?: string | null) => void
  /** 顶部栏拉取 / 推送 / 管理远端复用本地更改面板的实现（判据、多远端选择、忙碌态与提示共用一套） */
  registerTransfer: (handlers: { pull: (remote?: string) => void; push: (remote?: string) => void; pushBranch: (branch: string) => void; manageRemotes: () => void } | undefined) => void
  /** 本地更改面板的写操作（拉取 / 提交 / 重置…）完成后通知外层刷新提交历史、分支与预览 */
  onHistoryRefresh: () => void
  /** 冲突文件清单（gitWorkbench state 的 `diff --name-only --diff-filter=U`；随状态刷新） */
  conflicts: readonly string[]
  /** 「冲突」分组里点开一个文件 → 右侧打开冲突编辑器 */
  onOpenConflict: (path: string) => void
  selected: GitPreviewTarget | null
  reloadNonce: number
}
const SOURCES: readonly GitPage[] = ['changes', 'history', 'stashes']

export function GitWorkbench({ app, workspaceId, repo, repos, selectedRepo, onSelectRepo, onRescan, tabKey, visible, reloadNonce = 0, onInsertSnippet, children }: {
  app: AgentApp; workspaceId: string; repo?: string; repos?: string[]; selectedRepo?: string; onSelectRepo?: (value: string) => void
  /** 顶部刷新时顺带重新扫描工作区下的仓库列表（新增 / 删除嵌套仓库后不用重开面板） */
  onRescan?: () => void
  tabKey?: string; visible: boolean; reloadNonce?: number
  /** diff 选区气泡「添加到会话」 */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  /** `slot` 给「本地更改」面板接线；`sections` 是下方独立滚动的历史 / 贮藏分区。 */
  children: (slot: GitChangesSlot, sections: ReferenceSections) => ReactNode
}) {
  const t = useT()
  const api = app.api
  // `app.api` 每次父渲染都是新对象：用 ref 持有，依赖只放「是否可用」，
  // 否则父组件每次重渲都会把分支 / 操作状态重新拉一遍。
  const apiRef = useRef(api)
  apiRef.current = api
  const apiReady = Boolean(api)
  const { showSideTabOf } = useConversationPanelContext()
  const openWorkspaceFile = useCallback((path: string, line?: number) => {
    if (!tabKey || !workspaceId || !path) return
    showSideTabOf(tabKey, 'files')
    requestOpenWorkspaceFile(tabKey, workspaceId, path, { viewMode: 'edit', line })
  }, [tabKey, workspaceId, showSideTabOf])
  const [page, setPage] = useState<GitPage>('changes')
  const [historyOpen, setHistoryOpen] = useState(false)
  const [stashesOpen, setStashesOpen] = useState(false)
  const [status, setStatus] = useState<GitStatusResult | null>(null)
  const [statusSettled, setStatusSettled] = useState(false)
  const [branches, setBranches] = useState<GitBranchesResult | null>(null)
  const [operation, setOperation] = useState<GitOperationState>({ operation: null, conflicts: [] })
  const [targets, setTargets] = useState<Partial<Record<GitPage, GitPreviewTarget>>>({})
  const [sequences, setSequences] = useState<Partial<Record<GitPage, GitPreviewTarget[]>>>({})
  const [previewOpen, setPreviewOpen] = useState(false)
  /** 提交历史里选中的提交：详情与变更文件列表放右侧预览区，不再垫在历史列表下方 */
  const [historyView, setHistoryView] = useState<{ commit: GitCommit; from: string }>()
  /** 贮藏里选中的一条：与提交历史同一套右侧详情（比较 `ref^1..ref` 的变更文件） */
  const [stashView, setStashView] = useState<GitStashEntry>()
  /** 分支选择器二级菜单「与当前分支比较」的目标：在右侧预览区以提交详情样式展示 HEAD ↔ 该引用 */
  const [compareView, setCompareView] = useState<{ ref: string; label: string; nonce: number }>()
  const [mainline, setMainline] = useState('1')
  const [revision, setRevision] = useState(0)
  /** 本地更改面板完成写操作后递增：只刷新历史 / 分支 / 预览，不再反向触发更改面板二次刷新 */
  const [historyRevision, setHistoryRevision] = useState(0)
  const [previewRevision, setPreviewRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const [changesRefreshing, setChangesRefreshing] = useState(false)
  const [changesBusy, setChangesBusy] = useState(false)
  const [changesBusyLabel, setChangesBusyLabel] = useState<string | null>(null)
  const transferRef = useRef<{ pull: (remote?: string) => void; push: (remote?: string) => void; pushBranch: (branch: string) => void; manageRemotes: () => void } | undefined>(undefined)
  const treeView = useGitTreeView()
  const [pending, setPending] = useState<{ action: GitActionInput; description: string }>()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [mappingsOpen, setMappingsOpen] = useState(false)
  const scrolls = useRef(new Map<string, number>())
  const scope = `git-navigation:${tabKey ?? workspaceId}:${repo ?? '.'}`
  const width = usePanelWidth(scope) ?? 300
  const refreshed = reloadNonce + revision
  const contentRefreshed = refreshed + historyRevision
  const refreshHistory = useCallback(() => setHistoryRevision(value => value + 1), [])
  const selected = targets[page] ?? null
  /** 当前预览目标属于哪个分区：只用来在右侧展示对应来源的详情 / diff 与上一个 / 下一个导航 */
  const select = useCallback((target: GitPreviewTarget, files?: GitPreviewTarget[]) => {
    setCompareView(undefined)
    setTargets(old => ({ ...old, [page]: target }))
    setSequences(old => ({ ...old, [page]: files ?? [] }))
    setPreviewOpen(true)
  }, [page])
  const selectFrom = useCallback((source: GitPage, target: GitPreviewTarget, files?: GitPreviewTarget[]) => {
    setPage(source)
    setCompareView(undefined)
    setTargets(old => ({ ...old, [source]: target }))
    setSequences(old => ({ ...old, [source]: files ?? [] }))
    setPreviewOpen(true)
  }, [])
  const refreshPreview = useCallback(() => setPreviewRevision(value => value + 1), [])
  const selectCommit = useCallback((commit: GitCommit | undefined) => {
    setCompareView(undefined)
    setMainline('1')
    setHistoryView(commit ? { commit, from: commit.parents?.[0] ?? 'EMPTY_TREE' } : undefined)
    if (commit) { setPage('history'); setPreviewOpen(true) }
  }, [])
  const compareCommitWithHead = useCallback((commit: GitCommit) => {
    setCompareView(undefined)
    setHistoryView({ commit, from: 'HEAD' })
    setPage('history')
    setPreviewOpen(true)
  }, [])
  const selectStash = useCallback((stash: GitStashEntry) => {
    setCompareView(undefined)
    setStashView(stash)
    setPage('stashes')
    setPreviewOpen(true)
  }, [])
  const changeHistoryFrom = useCallback((from: string) => {
    setHistoryView(old => old ? { ...old, from } : old)
  }, [])
  const receiveStatus = useCallback((value: GitStatusResult | null) => {
    setStatus(value)
    setTargets(old => {
      const next = reconcileGitPreview(old.changes ?? null, value?.changes ?? [])
      return { ...old, changes: next ?? undefined }
    })
  }, [])

  /**
   * 预览区已没有可展示的内容（目标被刷新清掉 / 历史选中被取消 / 比较关闭）时，
   * 自动收回 `previewOpen`：否则窄宽下会停在一个只有「选择文件查看差异」的空预览里，
   * 列表被隐藏又没有返回按钮，等于卡死。宽屏（@3xl）不受影响，列表与空态仍并排显示。
   */
  const previewHasContent = !!compareView || (page === 'history' && !!historyView) || (page === 'stashes' && !!stashView) || !!selected
  useEffect(() => {
    if (previewOpen && !previewHasContent) setPreviewOpen(false)
  }, [previewOpen, previewHasContent])

  /** 贮藏被弹出 / 删除后，之前选中的那条不再存在：清掉右侧详情，避免继续展示旧快照 */
  useEffect(() => {
    if (!stashView || !status) return
    if (!(status.stashes ?? []).some(stash => stash.ref === stashView.ref)) setStashView(undefined)
  }, [status, stashView])

  /**
   * 切仓库 / 切工作区：只清掉属于旧仓库的临时态（预览目标、历史选中、比较视图、确认框、
   * 滚动位置），**不重置 `statusSettled`** —— 面板保持已显示状态，由 `RepositoryPanel`
   * 原地静默换上新仓库的状态，不再闪整面板居中 loading。
   */
  const scopeKey = `${workspaceId}:${repo ?? '.'}`
  const previousScopeRef = useRef(scopeKey)
  useEffect(() => {
    if (previousScopeRef.current === scopeKey) return
    previousScopeRef.current = scopeKey
    setBranches(null)
    setOperation({ operation: null, conflicts: [] })
    setTargets({})
    setSequences({})
    setPreviewOpen(false)
    setHistoryView(undefined)
    setStashView(undefined)
    setCompareView(undefined)
    setMainline('1')
    setPending(undefined)
    setSettingsOpen(false)
    scrolls.current.clear()
  }, [scopeKey])

  useEffect(() => {
    if (!visible || !apiReady || !status?.isRepo) return
    const api = apiRef.current
    if (!api) return
    let disposed = false
    void Promise.all([api.gitBranches(workspaceId, false, repo), api.gitWorkbench(workspaceId, { view: 'state' }, repo)]).then(([refs, value]) => {
      if (disposed) return
      setBranches(refs)
      if (value.state) {
        setOperation(value.state)
        setTargets(old => {
          let changed = false
          const next: Partial<Record<GitPage, GitPreviewTarget>> = {}
          for (const key of SOURCES) {
            const target = old[key]
            if (target?.kind === 'conflict' && !value.state!.conflicts.includes(target.path)) { changed = true; continue }
            next[key] = target
          }
          return changed ? next : old
        })
      }
    }).catch(error => { if (!disposed) toast.error(errorMessage(error)) })
    return () => { disposed = true }
  }, [apiReady, workspaceId, repo, visible, contentRefreshed, status])

  async function run(action: GitActionInput) {
    if (busy || !api) return
    setBusy(true)
    try {
      await api.gitAction(workspaceId, action, repo)
      toast.success(t('操作完成'))
    } catch (error) {
      toast.error(errorMessage(error))
    } finally {
      setBusy(false)
      setRevision(value => value + 1)
      refreshPreview()
    }
  }
  function confirm(action: GitActionInput, description: string) { setPending({ action, description }) }
  const localTargets: GitPreviewTarget[] = (status?.changes ?? []).flatMap(change => {
    const items: GitPreviewTarget[] = []
    if (change.index !== '.' && change.index !== '?') items.push({ kind: 'local', path: change.path, staged: true, deleted: change.index === 'D' })
    if (change.worktree !== '.') items.push({ kind: 'local', path: change.path, staged: false, deleted: change.worktree === 'D', untracked: change.index === '?' })
    return items
  })
  const navigation = page === 'changes' ? localTargets : (sequences[page] ?? (selected ? [selected] : []))
  const currentIndex = selected ? navigation.findIndex(item => item.kind === selected.kind && item.path === selected.path && (item.kind !== 'local' || selected.kind !== 'local' || item.staged === selected.staged)) : -1
  const icon = (label: string, content: ReactNode, onClick: () => void, disabled = false) => <IconTip label={label}><Button type="button" variant="ghost" size="icon-sm" aria-label={label} onClick={onClick} disabled={disabled}>{content}</Button></IconTip>
  const backButton = (onClick: () => void, className?: string) => <IconTip label={t('返回列表')}><Button type="button" variant="ghost" size="icon-sm" aria-label={t('返回列表')} className={className} onClick={onClick}><ArrowLeft /></Button></IconTip>
  // 32px 按钮内的箭头居中；抵消标题栏 8px 左内边距，与文件行的展开箭头对齐。
  const detailBackButton = backButton(() => setPreviewOpen(false), '-ml-2 @3xl/git:hidden')
  const navIcons = <>
    {icon(t('上一文件'), <ArrowLeft />, () => select(navigation[currentIndex - 1], navigation), currentIndex <= 0)}
    {icon(t('下一文件'), <ArrowRight />, () => select(navigation[currentIndex + 1], navigation), currentIndex < 0 || currentIndex >= navigation.length - 1)}
  </>
  const checkedOutTag = branches?.tags.find(tag => tag.commit === branches.head)
  const branchLabel = status?.branch ?? (
    status?.detached
      ? checkedOutTag ? t('标签：{name}', { name: checkedOutTag.name }) : t('分离头指针')
      : t('（无分支）')
  )

  if (!api) return null
  // 分区顺序固定，展开贮藏时由 flex 分配高度，把历史标题一起顶上去。
  const sections = <>
    <GitHistorySection api={api} workspaceId={workspaceId} repo={repo} visible={visible} refreshed={contentRefreshed}
      open={historyOpen} onOpenChange={setHistoryOpen} busy={busy} branches={branches} execute={confirm}
      selectedCommit={page === 'history' ? historyView?.commit : undefined} mainline={mainline} onSelectCommit={selectCommit} onCompareHead={compareCommitWithHead} />
    <GitStashesSection open={stashesOpen} onOpenChange={setStashesOpen}
      status={status} execute={confirm} busy={busy} selectedStash={page === 'stashes' ? stashView?.ref : undefined} onSelectStash={selectStash} />
  </>
  const changesPane = children({ onOpenDiff: (path, staged, deleted, openPath) => selectFrom('changes', { kind: 'local', path, staged, deleted, openPath }), onOpenConflict: path => selectFrom('changes', { kind: 'conflict', path }), conflicts: operation.conflicts, onRepositoryStatus: receiveStatus, onStatusSettled: () => setStatusSettled(true), onDiffsRefresh: refreshPreview, onRefreshingChange: setChangesRefreshing, onBusyChange: (busyValue, label) => { setChangesBusy(busyValue); setChangesBusyLabel(label ?? null) }, registerTransfer: handlers => { transferRef.current = handlers }, onHistoryRefresh: refreshHistory, selected: page === 'changes' ? selected : null, reloadNonce: refreshed }, { content: sections, historyOpen, stashesOpen })
  // 不是仓库时拦截整个面板（不显示顶部栏 / 分区）；正常界面整体用 `hidden` 藏起来，
  // 不改变本地更改面板在树里的位置（挪走会卸载重挂 → 状态回到 null → 视图来回切换闪烁）。
  // 首次状态还没落定时也不露正常界面，避免先闪一下顶部栏再切成非仓库提示。
  const nonRepo = !!status && !status.isRepo
  const hideNormal = nonRepo || !statusSettled
  return <div className="@container/git flex h-full min-h-0 min-w-0 flex-col">
    {nonRepo ? <div className="flex min-h-0 flex-1 flex-col">
      {repos && selectedRepo && onSelectRepo ? <div className="flex shrink-0 items-center gap-1 border-b px-2 py-1"><GitRepoPicker repos={repos} value={selectedRepo} onChange={onSelectRepo} /></div> : null}
      <NotARepoState className="flex-1" busy={busy || changesBusy} initializing={busy} onInit={() => void run({ action: 'init' })} />
    </div> : !statusSettled ? <div className="flex min-h-0 flex-1 items-center justify-center"><Spinner className="size-4" /></div> : null}
    <div className={cn('flex min-h-0 flex-1 flex-col', hideNormal && 'hidden')}>
    <div className="flex shrink-0 items-center gap-1 px-2">
      {repos && selectedRepo && onSelectRepo ? <><GitRepoPicker repos={repos} value={selectedRepo} onChange={onSelectRepo} /><span className="shrink-0 text-xs text-muted-foreground">·</span></> : null}
      {status?.isRepo ? (
        <BranchPicker
          branch={status.branch}
          isRepo={status.isRepo}
          branches={branches}
          loading={!branches}
          busy={busy || changesBusy}
          variant="header"
          label={branchLabel}
          title={status.root ?? undefined}
          onCheckout={ref => void run({ action: 'checkout', ref })}
          onCreate={(name, from) => void run({ action: 'create-branch', name, ...(from ? { from } : {}) })}
          onDelete={(target, force) => void run(target.kind === 'remote'
            ? { action: 'delete-remote-branch', remote: target.remote, branch: target.branch }
            : { action: 'delete-branch', name: target.name, force })}
          onRename={(from, to) => void run({ action: 'rename-branch', from, to })}
          onMerge={ref => confirm({ action: 'merge', ref }, t('合并到当前分支'))}
          onRebase={ref => confirm({ action: 'rebase', ref }, t('将当前分支变基到此引用'))}
          onPullBranch={name => void run({ action: 'pull', branch: name })}
          onPushBranch={name => transferRef.current?.pushBranch(name)}
          onFetchBranch={(remote, branch) => void run({ action: 'fetch', remote, branch })}
          onCompare={ref => {
            setCompareView(old => ({ ref, label: ref.replace(/^refs\/tags\//, ''), nonce: (old?.nonce ?? 0) + 1 }))
            setPreviewOpen(true)
          }}
        />
      ) : <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{status?.branch ?? 'HEAD'}</span>}
      {status?.isRepo && status.detached && <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-600">{t('分离头指针')}</span>}
      {status?.isRepo && status.ahead > 0 && <span className="shrink-0 text-xs text-emerald-500">↑{status.ahead}</span>}
      {status?.isRepo && status.behind > 0 && <span className="shrink-0 text-xs text-amber-500">↓{status.behind}</span>}
      {status?.isRepo && (status.upstream
        ? <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={status.upstream}>{status.upstream}</span>
        : <span className="min-w-0 flex-1" />)}
      {changesBusyLabel && <IconTip label={changesBusyLabel}><span role="status" aria-label={changesBusyLabel} className="inline-flex size-6 shrink-0 items-center justify-center text-muted-foreground"><Spinner /></span></IconTip>}
      {status?.isRepo && icon(treeView ? t('改为平铺列表') : t('按目录树显示'), treeView ? <ListTree /> : <List />, () => setGitTreeView(!treeView))}
      {icon(t('刷新'), changesRefreshing ? <Spinner className="size-4" /> : <RefreshCw />, () => { onRescan?.(); setRevision(value => value + 1) }, busy || changesBusy || changesRefreshing)}
      <DropdownMenu>
        <IconTip label={t('更多操作')}>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={t('更多操作')} disabled={busy || changesBusy || !status?.isRepo}><MoreHorizontal /></Button>
          </DropdownMenuTrigger>
        </IconTip>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem disabled={busy || changesBusy || !status?.isRepo} onSelect={() => void run({ action: 'fetch' })}><CloudDownload className="size-3.5" />{t('抓取')}</DropdownMenuItem>
          {status && status.remotes.length > 1 ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger disabled={busy || changesBusy || !status?.isRepo || status.detached}><ArrowDown className="size-3.5" />{t('拉取')}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {status.remotes.map(remote => <DropdownMenuItem key={remote.name} title={remote.url} disabled={busy || changesBusy || status.detached} onSelect={() => transferRef.current?.pull(remote.name)}><span className="min-w-0 truncate">{remote.name}</span></DropdownMenuItem>)}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : (
            <DropdownMenuItem disabled={busy || changesBusy || !status?.isRepo || status.detached} onSelect={() => transferRef.current?.pull()}><ArrowDown className="size-3.5" />{t('拉取')}</DropdownMenuItem>
          )}
          {status && status.remotes.length > 1 ? (
            <DropdownMenuSub>
              <DropdownMenuSubTrigger disabled={busy || changesBusy || status.detached}><Upload className="size-3.5" />{t('推送')}</DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                {status.remotes.map(remote => <DropdownMenuItem key={remote.name} title={remote.url} disabled={busy || changesBusy || status.detached} onSelect={() => transferRef.current?.push(remote.name)}><span className="min-w-0 truncate">{remote.name}</span></DropdownMenuItem>)}
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          ) : (
            <DropdownMenuItem disabled={busy || changesBusy || !status?.isRepo || status.detached} onSelect={() => transferRef.current?.push()}><Upload className="size-3.5" />{t('推送')}</DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!status?.isRepo} onSelect={() => transferRef.current?.manageRemotes()}><Network className="size-3.5" />{t('管理远端…')}</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem disabled={!status?.isRepo} onSelect={() => setSettingsOpen(true)}><Settings className="size-3.5" />{t('Git 设置…')}</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setMappingsOpen(true)}><FolderGit2 className="size-3.5" />{t('目录映射…')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
    {/* 进行中的 merge / rebase 等操作只占一条细横幅：操作名 + 继续 / 中止。
        冲突文件清单**不在这里逐个铺按钮**（几十个冲突会把整面板顶满）——
        列表已在下方「本地更改」的「冲突」分组里逐行列出（见 children 传入的 conflicts）。 */}
    {operation.operation && <Alert role="status" className="flex shrink-0 flex-wrap items-center gap-1 rounded-none border-x-0 border-t-0 p-2 text-xs">
      <AlertTitle className="text-xs font-normal text-amber-600">{operation.operation} · {operation.conflicts.length} {t('个冲突文件')}</AlertTitle>
      <Button size="xs" disabled={busy || !!operation.conflicts.length} onClick={() => confirm({ action: 'operation', operation: operation.operation!, command: 'continue' }, t('继续当前 Git 操作'))}>{t('继续')}</Button>
      <Button size="xs" variant="outline" disabled={busy} onClick={() => confirm({ action: 'operation', operation: operation.operation!, command: 'abort' }, t('中止当前 Git 操作并恢复操作前状态'))}>{t('中止')}</Button>
    </Alert>}
    <div className="flex min-h-0 flex-1">
      <div style={{ '--git-list-width': `${width}px` } as React.CSSProperties} className={cn('h-full min-h-0 min-w-0 w-full shrink-0 @3xl/git:w-[min(var(--git-list-width),45%)]', previewOpen && 'hidden @3xl/git:block')}>
        {changesPane}
      </div>
        <ResizeHandle width={width} min={220} max={500} onResize={value => setPanelWidth(scope, value)} className="hidden @3xl/git:block" />
        <section aria-label={t('Git 差异预览')} className={cn('min-h-0 min-w-0 flex-1 flex-col border-l', previewOpen ? 'flex' : 'hidden @3xl/git:flex')}>
          {compareView ? <>
            <div className="flex shrink-0 items-center gap-1 p-1 text-xs">
              {backButton(() => setCompareView(undefined))}
              <span className="min-w-0 flex-1 truncate px-1">{t('比较')} · HEAD → {compareView.label}</span>
            </div>
            <GitCommitDetail key={`compare:${compareView.ref}:${compareView.nonce}`} api={api} workspaceId={workspaceId} repo={repo} commit={{ hash: compareView.ref, short: compareView.label, subject: '', author: '', date: '', parents: ['HEAD'] }} from="HEAD" onFromChange={() => {}} mainline={mainline} onMainlineChange={setMainline} refreshed={contentRefreshed + previewRevision} onInsertSnippet={onInsertSnippet} onOpenFile={(path, line) => { const root = app.workspaces.find(item => item.id === workspaceId)?.path ?? ''; const rel = repoPathOpenPath(path, root, status?.root); if (rel) openWorkspaceFile(rel, line) }} />
          </> : page === 'stashes' && stashView ? (
            // 贮藏的变更文件复用提交历史详情：`ref^1..ref`，文件可展开看 diff，工具条与打开文件按钮一致
            <GitCommitDetail
              key={`stash:${stashView.ref}`}
              api={api}
              workspaceId={workspaceId}
              repo={repo}
              commit={{ hash: stashView.ref, short: stashView.ref, subject: stashView.message, author: '', date: '', parents: [`${stashView.ref}^1`] }}
              from={`${stashView.ref}^1`}
              onFromChange={() => {}}
              mainline={mainline}
              onMainlineChange={setMainline}
              refreshed={contentRefreshed + previewRevision}
              onInsertSnippet={onInsertSnippet}
              headerStart={detailBackButton}
              onOpenFile={(path, line) => { const root = app.workspaces.find(item => item.id === workspaceId)?.path ?? ''; const rel = repoPathOpenPath(path, root, status?.root); if (rel) openWorkspaceFile(rel, line) }}
            />
          ) : page === 'history' && historyView ? (
            // 返回列表按钮并入「变更文件 · N」同一行（窄宽下才显示，宽屏列表可见时不需要）
            <GitCommitDetail key={`${historyView.commit.hash}:${historyView.from}`} api={api} workspaceId={workspaceId} repo={repo} commit={historyView.commit} from={historyView.from} onFromChange={changeHistoryFrom} mainline={mainline} onMainlineChange={setMainline} refreshed={contentRefreshed + previewRevision} onInsertSnippet={onInsertSnippet} headerStart={detailBackButton} onOpenFile={(path, line) => { const root = app.workspaces.find(item => item.id === workspaceId)?.path ?? ''; const rel = repoPathOpenPath(path, root, status?.root); if (rel) openWorkspaceFile(rel, line) }} />
          ) : selected?.kind === 'conflict' ? <>
            <div className="flex shrink-0 items-center gap-1 p-1 text-xs">
              {backButton(() => setPreviewOpen(false), '@3xl/git:hidden')}
              <span className="min-w-0 flex-1 truncate px-1">{selected.path}</span>
              {navIcons}
            </div>
            <GitConflictEditor key={selected.path} api={api} workspaceId={workspaceId} repo={repo} path={selected.path} busy={busy} execute={confirm} refreshed={contentRefreshed} onInsertSnippet={onInsertSnippet} />
          </> : selected ? (
            // 本地文件 diff：返回 / 路径 / 增删统计 / 工具条 / 上一文件下一文件合并成一行（FileDiffView 头部），
            // 不再由外层再摆一行重复文件名
            <GitDiffPreview api={api} workspaceId={workspaceId} repo={repo} target={selected} refreshed={contentRefreshed + previewRevision} scrolls={scrolls.current} openFile={(path, line) => openWorkspaceFile(path, line)} onInsertSnippet={onInsertSnippet} headerStart={backButton(() => setPreviewOpen(false), '@3xl/git:hidden')} headerEnd={navIcons} />
          ) : (
            // 未选中文件：空状态铺满整个预览区（不再单独露一行标题 / 返回 / 切换箭头）
            <Empty className="m-auto p-4"><EmptyHeader><EmptyDescription>{t('选择文件查看差异')}</EmptyDescription></EmptyHeader></Empty>
          )}
        </section>
      </div>
    <AlertDialog open={!!pending} onOpenChange={open => { if (!open) setPending(undefined) }}><AlertDialogContent className="sm:max-w-md"><AlertDialogHeader><AlertDialogTitle>{pending?.description}</AlertDialogTitle><AlertDialogDescription>{t('仅操作当前选中的仓库。回滚、删除与 Hard Reset 可能永久丢失未提交内容；Rebase、Amend 会改写提交历史。关闭面板不会取消后台任务。')}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>{t('取消')}</AlertDialogCancel><AlertDialogAction disabled={busy} onClick={() => { const item = pending; setPending(undefined); if (item) void run(item.action) }}>{t('确认执行')}</AlertDialogAction></AlertDialogFooter></AlertDialogContent></AlertDialog>
    <GitSettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} api={api} workspaceId={workspaceId} repo={repo} />
    <DirectoryMappingsDialog open={mappingsOpen} onOpenChange={setMappingsOpen} api={api} workspaceId={workspaceId} onChanged={onRescan} />
    </div>
  </div>
}
