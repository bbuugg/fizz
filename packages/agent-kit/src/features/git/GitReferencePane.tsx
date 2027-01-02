/** 历史 / 贮藏分区各自滚动，右侧预览由外层承接。 */
import { GitChevron, GitDisclosure, GitSection, useGitHeaderResize } from './GitDisclosure'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { GitBranchesResult, GitCommit, GitStashEntry, GitStatusResult, GitActionInput, GitWorkbenchResult } from '@fizz/workspace/git'
import { Archive, ArchiveRestore, Copy, GitBranch, GitCommitHorizontal, GitCompareArrows, Hash, RefreshCw, RotateCcw, Search, SlidersHorizontal, Trash2, TriangleAlert, Undo2 } from 'lucide-react'
import { Alert, AlertDescription } from '@fizz/ui/alert'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from '@fizz/ui/context-menu'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@fizz/ui/hover-card'
import { GLASS_PANEL_CLASS } from '@fizz/ui/liquid-glass'
import { DatePicker } from '@fizz/ui/date-picker'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { Spinner } from '@fizz/ui/spinner'
import { VirtualList, type VirtualListState } from '@fizz/ui/virtual-list'
import { toast } from 'sonner'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { CommitHoverCard } from './CommitHoverCard'
import { gitHistoryFrom, gitGraphRows, nextGitHistorySearchToggle } from './git-workbench-state'
import { readCommitMessage } from './commit-message-text'

export type GitPage = 'changes' | 'history' | 'stashes'
/** 悬停详情卡首次弹出的延迟（与侧栏会话列表同一口径：扫过列表不闪卡）。 */
const HOVER_CARD_OPEN_DELAY = 450
/** 卡片收起后仍算「热」的余温：换行时旧卡先收、新卡立刻接上。 */
const HOVER_CARD_WARM_MS = 400
/** 提交图各条线的调色板（深浅主题下都能分辨）；按 lane 颜色下标取模 */
const GRAPH_COLORS = ['#8b5cf6', '#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#ef4444', '#84cc16']
const graphColor = (index: number): string => GRAPH_COLORS[index % GRAPH_COLORS.length]
/** 列表行显示本地日期时间（到分钟；精确到秒的完整时间在悬停详情卡里）；优先实际提交时间。 */
function commitListDateTime(commit: Pick<GitCommit, 'date' | 'committedDate'>): string {
  const raw = commit.committedDate || commit.date
  if (!raw) return ''
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return raw.slice(0, 16).replace('T', ' ')
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())} ${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`
}

/** 分区标题：与「已暂存 / 更改」同一套吸顶标题与 hover 底色。 */
function SectionHeader({ section, label, open, onToggle, loading, actions, children }: {
  section: 'history' | 'stashes'
  label: string; open: boolean; onToggle: () => void; loading?: boolean; actions?: ReactNode; children?: ReactNode
}) {
  const t = useT()
  const { draggable, held, ...handlers } = useGitHeaderResize(section, onToggle)
  return (
    <div className="group/header relative sticky top-0 z-10 flex items-center gap-1.5 bg-background pr-1.5 text-sm font-medium text-muted-foreground">
      {/* hover 底色铺满整行（与 GitPanel 里两组变更的标题同一套） */}
      <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-foreground/10 opacity-0 transition-opacity group-hover/header:opacity-100" />
      <button
        type="button"
        {...handlers}
        aria-busy={loading}
        aria-expanded={open}
        title={draggable ? t('拖动调整高度') : open ? t('收起这一组') : t('展开这一组')}
        aria-keyshortcuts={draggable ? 'ArrowUp ArrowDown' : undefined}
        className={cn('flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-1 text-left text-sm font-medium text-muted-foreground',
          draggable && 'touch-none select-none', held ? 'cursor-grab' : 'cursor-pointer')}
      >
        {loading ? (
          <Spinner className="size-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <GitChevron open={open} />
        )}
        <span className="shrink-0">{label}</span>
        {children}
      </button>
      {actions}
    </div>
  )
}

/**
 * 提交历史分区：搜索 / 筛选 + 提交图列表（虚拟滚动）+ 加载更多。
 * 点某次提交 → 外层在右侧预览区展示提交详情；右键菜单提供复制 / 比较 / cherry-pick / revert / 检出 / 重置。
 */
export function GitHistorySection({ api, workspaceId, repo, visible, refreshed, busy, branches, selectedCommit, mainline, onSelectCommit, onCompareHead, execute, open, onOpenChange }: {
  api: NonNullable<AgentApp['api']>; workspaceId: string; repo?: string
  visible: boolean; refreshed: number; busy: boolean; branches: GitBranchesResult | null
  execute: (action: GitActionInput, description: string) => void
  /** 提交历史选中的提交由外层持有，详情与变更文件在右侧预览区展示 */
  selectedCommit?: GitCommit; mainline: string
  onSelectCommit?: (commit: GitCommit | undefined) => void
  onCompareHead?: (commit: GitCommit) => void
  open: boolean; onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  // `app.api` 每次父渲染都是新对象，不能直接进 effect 依赖（会随父重渲反复请求）
  const apiRef = useRef(api)
  apiRef.current = api
  const apiReady = Boolean(api)
  const [commits, setCommits] = useState<GitCommit[]>([])
  // null 跟随当前分支，空串保留给用户显式选择的「全部分支」。只存组件状态，无落盘默认值。
  const [query, setQuery] = useState({ search: '', author: '', since: '', path: '', from: null as string | null })
  const [selectedFilter, setFilter] = useState(query)
  const currentBranch = branches?.current
  const defaultFrom = gitHistoryFrom(null, currentBranch)
  const filter = useMemo(() => ({ ...selectedFilter, from: gitHistoryFrom(selectedFilter.from, currentBranch) }), [selectedFilter, currentBranch])
  /** 高级筛选默认折叠，只留搜索 + 筛选；展开后显示作者 / 日期 / 路径 / 分支范围 */
  const [filtersOpen, setFiltersOpen] = useState(false)
  /** 搜索 / 筛选栏默认收起，点标题右侧的搜索按钮展开 */
  const [searchOpen, setSearchOpen] = useState(false)
  const advancedCount = [filter.author.trim(), filter.since, filter.path.trim(), filter.from && filter.from !== defaultFrom ? filter.from : ''].filter(Boolean).length
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const logState = useRef<VirtualListState | undefined>(undefined)
  const request = useRef(0)
  const [loadingMore, setLoadingMore] = useState(false)
  /** 悬停详情卡是否「热」着（与侧栏会话列表同一套换行不闪卡逻辑）。 */
  const [hoverCardWarm, setHoverCardWarm] = useState(false)
  const hoverCardWarmTimer = useRef<number | null>(null)
  const handleHoverCardOpenChange = (nextOpen: boolean): void => {
    if (hoverCardWarmTimer.current !== null) {
      window.clearTimeout(hoverCardWarmTimer.current)
      hoverCardWarmTimer.current = null
    }
    if (nextOpen) {
      setHoverCardWarm(true)
      return
    }
    hoverCardWarmTimer.current = window.setTimeout(() => {
      hoverCardWarmTimer.current = null
      setHoverCardWarm(false)
    }, HOVER_CARD_WARM_MS)
  }
  useEffect(
    () => () => {
      if (hoverCardWarmTimer.current !== null) window.clearTimeout(hoverCardWarmTimer.current)
    },
    []
  )
  /** 已经拉过且对应当前查询的 key：刷新同一列表时静默更新，不再切成「正在加载…」 */
  const listKey = `history|${workspaceId}|${repo ?? '.'}|${JSON.stringify(filter)}`
  const loadedKeyRef = useRef('')
  const active = visible && open
  useEffect(() => {
    if (!active || !apiReady) return
    const api = apiRef.current
    if (!api) return
    const version = ++request.current
    const silent = loadedKeyRef.current === listKey
    setError('')
    if (!silent) setLoading(true)
    const read: Promise<GitWorkbenchResult> = api.gitWorkbench(workspaceId, { view: 'log', ...filter }, repo)
    void read.then(value => {
      if (request.current !== version) return
      if ('commits' in value) { loadedKeyRef.current = listKey; setCommits(value.commits ?? []); setHasMore(!!value.hasMore) }
    }).catch(err => {
      if (request.current !== version) return
      // 同一查询刷新失败保留已有列表不叠加错误；首次加载或切换筛选失败才显示错误
      if (!silent) { setCommits([]); setHasMore(false); setError(String(err)) }
    }).finally(() => {
      if (request.current !== version) return
      setLoading(false)
    })
    return () => { request.current++ }
  }, [apiReady, workspaceId, repo, active, refreshed, filter, listKey])
  useEffect(() => {
    onSelectCommit?.(undefined)
  }, [filter, onSelectCommit])

  async function loadMore() {
    const version = request.current
    setLoadingMore(true)
    try {
      const value = await api.gitWorkbench(workspaceId, { view: 'log', ...filter, skip: commits.length }, repo)
      if (version === request.current) { setCommits(old => [...old, ...(value.commits ?? []).filter(commit => !old.some(item => item.hash === commit.hash))]); setHasMore(!!value.hasMore) }
    } catch (err) { if (version === request.current) toast.error(t('加载更多提交失败：{error}', { error: err instanceof Error ? err.message : String(err) })) }
    finally { if (version === request.current) setLoadingMore(false) }
  }
  function chooseCommit(commit: GitCommit) {
    onSelectCommit?.(commit)
  }
  async function copyMessage(commit: GitCommit): Promise<void> {
    // 使用点击瞬间的仓库/提交快照，切仓库不能把另一个提交的正文拷进剪贴板。
    const currentApi = apiRef.current
    try {
      const message = await readCommitMessage(commit, () => currentApi.gitCommit(workspaceId, commit.hash, repo))
      if (!message) { toast.error(t('没有可复制的提交信息')); return }
      await writeClipboard(message)
      toast.success(t('已复制提交信息'))
    } catch (err) {
      toast.error(t('复制失败：{error}', { error: err instanceof Error ? err.message : String(err) }))
    }
  }
  const graph = useMemo(() => gitGraphRows(commits), [commits])
  // 冒号不是合法 Git 引用字符，用作「全部分支」的 UI 值，不会与真实分支冲突。
  const allBranchesValue = ':all'
  const references = [defaultFrom, ...(branches?.branches ?? []), ...(branches?.remotes ?? []), ...(branches?.tags.map(tag => tag.name) ?? [])]
  const referenceSelect = (value: string, change: (value: string) => void, label: string) => <Select value={value || allBranchesValue} onValueChange={value => { if (value) change(value === allBranchesValue ? '' : value) }}><SelectTrigger variant="muted" aria-label={label} className="h-7! min-w-0 flex-1 text-xs"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={allBranchesValue}>{t('全部分支')}</SelectItem>{[...new Set(['HEAD', ...references])].map(item => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select>
  /** 搜索栏要分区展开 + searchOpen 才真的看得见；按钮的文案 / 高亮 / 点击都按它走 */
  const searchVisible = open && searchOpen

  return <GitSection id="history" open={open}>
    <SectionHeader
      section="history"
      label={t('提交历史')}
      open={open}
      loading={loading}
      onToggle={() => onOpenChange(!open)}
      actions={
        <IconTip label={searchVisible ? t('收起搜索') : t('搜索提交')}>
          <Button
            type="button"
            variant="ghost"
            className={cn('size-5! shrink-0 p-0! text-muted-foreground', searchVisible && 'bg-foreground/10 text-foreground')}
            aria-label={t('搜索提交')}
            aria-expanded={searchVisible}
            onClick={() => {
              // 折叠状态下点搜索要先展开分区，否则搜索栏藏在 hidden 容器里点了也看不见
              const next = nextGitHistorySearchToggle(open, searchOpen)
              onOpenChange(next.open)
              setSearchOpen(next.searchOpen)
            }}
          >
            <Search className="size-3.5" />
          </Button>
        </IconTip>
      }
    />
    {/* 折叠时只隐藏不卸载：保留虚拟列表的测量缓存与滚动位置，展开时不会重新塌陷 / 闪动 */}
    <GitDisclosure open={open} keepMounted>
      <GitDisclosure open={searchOpen}>
        <div className="border-b p-2">
          <form onSubmit={event => { event.preventDefault(); setFilter(query) }}>
            <div className="flex gap-1">
              <Input variant="muted" aria-label={t('搜索提交')} placeholder={t('搜索提交')} value={query.search} onChange={event => setQuery({ ...query, search: event.target.value })} className="h-7 min-w-0 flex-1 text-xs" />
                <Button type="button" variant="outline" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(v => !v)} className="h-7 gap-1 px-2 text-xs">
                  <SlidersHorizontal className="size-3.5" />
                  {t('筛选条件')}
                  {advancedCount > 0 && <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium text-primary-foreground">{advancedCount}</span>}
                </Button>
              <Button type="submit" className="h-7 px-3 text-xs">{t('筛选')}</Button>
            </div>
            <GitDisclosure open={filtersOpen}>
            <div className="grid grid-cols-2 gap-1 pt-1">
              <Input variant="muted" aria-label={t('作者')} placeholder={t('作者')} value={query.author} onChange={event => setQuery({ ...query, author: event.target.value })} className="h-7 text-xs" />
              <DatePicker ariaLabel={t('起始日期')} placeholder={t('起始日期')} value={query.since ? new Date(`${query.since}T00:00:00`) : null} onChange={day => setQuery({ ...query, since: day ? `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}` : '' })} className="h-7 min-w-0 gap-1 px-2! text-xs" />
              <Input variant="muted" aria-label={t('文件路径')} placeholder={t('文件路径')} value={query.path} onChange={event => setQuery({ ...query, path: event.target.value })} className="col-span-2 h-7 text-xs" />
              <div className="col-span-2 flex gap-1">
                {referenceSelect(gitHistoryFrom(query.from, currentBranch), value => setQuery({ ...query, from: value }), t('历史分支范围'))}
                <Button type="button" variant="outline" className="h-7 shrink-0 px-2 text-xs" onClick={() => { const empty = { search: '', author: '', since: '', path: '', from: '' }; setQuery(empty); setFilter(empty) }}>{t('全部分支')}</Button>
              </div>
            </div>
            </GitDisclosure>
          </form>
        </div>
      </GitDisclosure>
      {error && <Alert variant="destructive" className="m-2 w-auto p-2 text-xs"><AlertDescription className="break-words text-xs">{error}</AlertDescription></Alert>}
      <VirtualList items={graph} getItemKey={row => row.commit.hash} estimateSize={40} scrollSelector="[data-git-scroll]" stateRef={logState} renderItem={({ commit, lane, laneColor, before, beforeColors, after, afterColors }) => {
        // 合并提交的 cherry-pick / revert / reset 需要主线父节点序号：选中的行沿用详情区里的 mainline，其余默认 1
        const rowMainline = selectedCommit?.hash === commit.hash ? Math.max(1, Number(mainline) || 1) : 1
        const rowDateTime = commitListDateTime(commit)
        return <HoverCard
          openDelay={hoverCardWarm ? 0 : HOVER_CARD_OPEN_DELAY}
          closeDelay={0}
          onOpenChange={handleHoverCardOpenChange}
        >
          <ContextMenu>
            <HoverCardTrigger asChild>
              <ContextMenuTrigger asChild>
                <Button type="button" variant="ghost" onClick={() => chooseCommit(commit)} aria-pressed={selectedCommit?.hash === commit.hash} className={cn('flex h-10 w-full items-stretch justify-start gap-2 rounded-none px-2! py-0 text-left font-normal whitespace-normal', selectedCommit?.hash === commit.hash && 'bg-primary/10')}>
                  <svg aria-hidden="true" className="shrink-0" style={{ width: Math.max(before.length, after.length, 1) * 12 + 8, height: 40 }}>
                    {before.map((hash, i) => <path key={`in:${hash}`} d={`M ${i * 12 + 8} 0 L ${i * 12 + 8} ${hash === commit.hash ? 20 : 40}`} stroke={graphColor(beforeColors[i])} fill="none" />)}
                    {(commit.parents ?? []).map(hash => { const target = Math.max(0, after.indexOf(hash)); return <path key={hash} d={`M ${lane * 12 + 8} 20 L ${target * 12 + 8} 40`} stroke={graphColor(afterColors[target] ?? laneColor)} fill="none" /> })}
                    <circle cx={lane * 12 + 8} cy="20" r="3" fill={graphColor(laneColor)} />
                  </svg>
                  <span className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
                    <span className="min-w-0 truncate">{commit.subject}</span>
                    <span className="flex min-w-0 items-center gap-2 text-xs">
                      {rowDateTime && <span className="shrink-0 tabular-nums text-muted-foreground">{rowDateTime}</span>}
                      {!!commit.refs?.length && (
                        <span className="min-w-0 truncate text-primary" title={commit.refs.join(' · ')}>
                          {commit.refs.join(' · ')}
                        </span>
                      )}
                    </span>
                  </span>
                </Button>
              </ContextMenuTrigger>
            </HoverCardTrigger>
            <ContextMenuContent className="w-auto min-w-56 whitespace-nowrap">
              <ContextMenuItem onSelect={() => void writeClipboard(commit.hash).then(() => toast.success(t('已复制')), () => toast.error(t('复制失败')))}><Hash className="size-3.5" />{t('复制 Hash')}</ContextMenuItem>
              <ContextMenuItem onSelect={() => void copyMessage(commit)}><Copy className="size-3.5" />{t('复制提交信息')}</ContextMenuItem>
              <ContextMenuItem disabled={busy} onSelect={() => onCompareHead?.(commit)}><GitCompareArrows className="size-3.5" />{t('与 HEAD 比较')}</ContextMenuItem>
              <ContextMenuSeparator />
              {(['cherry-pick', 'revert'] as const).map(action => <ContextMenuItem key={action} disabled={busy} onSelect={() => execute({ action, ref: commit.hash, mainline: rowMainline }, action === 'revert' ? t('创建反向提交（Revert）') : t('应用此提交（Cherry-pick）'))}>{action === 'revert' ? <Undo2 className="size-3.5" /> : <GitCommitHorizontal className="size-3.5" />}{action === 'revert' ? t('创建反向提交（Revert）') : t('应用此提交（Cherry-pick）')}</ContextMenuItem>)}
              <ContextMenuItem disabled={busy} onSelect={() => execute({ action: 'checkout', ref: commit.hash }, t('检出此提交（分离 HEAD）'))}><GitBranch className="size-3.5" />{t('检出')}</ContextMenuItem>
              <ContextMenuSeparator />
              {(['soft', 'mixed', 'hard'] as const).map(mode => <ContextMenuItem key={mode} disabled={busy} onSelect={() => execute({ action: 'reset', ref: commit.hash, mode }, `${t('重置分支')} · ${mode}`)}>{mode === 'soft' ? <RotateCcw className="size-3.5" /> : mode === 'mixed' ? <RefreshCw className="size-3.5" /> : <TriangleAlert className="size-3.5" />}{mode === 'soft' ? t('软重置') : mode === 'mixed' ? t('混合重置') : t('硬重置（丢弃改动）')}</ContextMenuItem>)}
            </ContextMenuContent>
          </ContextMenu>
          <HoverCardContent
            side="right"
            align="start"
            sideOffset={10}
            className={cn('w-80 rounded-xl', GLASS_PANEL_CLASS, 'animate-none!')}
          >
            <CommitHoverCard commit={commit} detail={null} />
          </HoverCardContent>
        </HoverCard>
      }} />
      {hasMore && <div className="px-2 pb-1 pt-0.5"><Button variant="ghost" size="sm" className="h-6 w-full justify-center text-xs text-muted-foreground" disabled={loading || loadingMore} onClick={() => void loadMore()}>{loadingMore && <Spinner className="size-3" aria-hidden="true" />}{t('加载更多')}</Button></div>}
    </GitDisclosure>
  </GitSection>
}

/**
 * 贮藏分区：创建贮藏 + 贮藏列表（应用 / 弹出 / 删除）；点某条贮藏由外层在右侧预览区展示变更文件（与提交历史同一套详情）。
 */
export function GitStashesSection({ status, execute, busy, selectedStash, onSelectStash, open, onOpenChange }: {
  status: GitStatusResult | null
  execute: (action: GitActionInput, description: string) => void; busy: boolean
  selectedStash?: string
  onSelectStash: (stash: GitStashEntry) => void
  open: boolean; onOpenChange: (open: boolean) => void
}) {
  const t = useT()
  const [stashOpen, setStashOpen] = useState(false)
  const [stashMessage, setStashMessage] = useState('')
  const [includeUntracked, setIncludeUntracked] = useState(false)
  function openStashDialog() {
    setStashMessage('')
    setIncludeUntracked(false)
    setStashOpen(true)
  }
  function submitStash() {
    setStashOpen(false)
    onOpenChange(true)
    execute({ action: 'stash-push', message: stashMessage.trim() || undefined, includeUntracked }, t('贮藏当前改动并清理工作区'))
  }
  const stashes = status?.stashes ?? []
  const noChanges = !status?.changes.length

  return <GitSection id="stashes" open={open}>
    <SectionHeader
      section="stashes"
      label={t('贮藏')}
      open={open}
      onToggle={() => onOpenChange(!open)}
      actions={
        <IconTip label={noChanges ? t('没有可贮藏的改动') : t('贮藏当前更改')}>
          <Button
            type="button"
            variant="ghost"
            className="size-5! shrink-0 p-0! text-muted-foreground"
            aria-label={t('贮藏当前更改')}
            disabled={busy || noChanges}
            onClick={openStashDialog}
          >
            <Archive className="size-3.5" />
          </Button>
        </IconTip>
      }
    />
    <GitDisclosure open={open}>
      {stashes.length > 0 && (
        <div>
          {stashes.map(stash => {
            const selected = selectedStash === stash.ref
            return (
              <ContextMenu key={stash.ref}>
                <ContextMenuTrigger asChild>
                  <div className={cn('flex h-8 items-center gap-1.5 pr-2 text-sm hover:bg-foreground/10', selected && 'bg-primary/10')}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      className="flex min-w-0 flex-1 items-center gap-1.5 pl-[15px] text-left"
                      onClick={() => onSelectStash(stash)}
                    >
                      <span className="shrink-0 font-mono text-xs text-muted-foreground">{stash.ref}</span>
                      <span className="min-w-0 flex-1 truncate" title={stash.message}>{stash.message}</span>
                    </button>
                  </div>
                </ContextMenuTrigger>
                <ContextMenuContent className="w-56">
                  <ContextMenuItem disabled={busy} onSelect={() => execute({ action: 'stash-pop', ref: stash.ref }, t('应用并删除贮藏'))}>
                    <ArchiveRestore className="size-3.5" />
                    {t('弹出（应用并从栈里删除）')}
                  </ContextMenuItem>
                  <ContextMenuItem disabled={busy} onSelect={() => execute({ action: 'stash-apply', ref: stash.ref }, t('应用贮藏'))}>
                    {t('应用（保留在栈里）')}
                  </ContextMenuItem>
                  <ContextMenuSeparator />
                  <ContextMenuItem className="text-destructive" disabled={busy} onSelect={() => execute({ action: 'stash-drop', ref: stash.ref }, t('删除贮藏（不可恢复）'))}>
                    <Trash2 className="size-3.5" />
                    {t('删除这次贮藏…')}
                  </ContextMenuItem>
                </ContextMenuContent>
              </ContextMenu>
            )
          })}
        </div>
      )}
    </GitDisclosure>
    {/* 贮藏当前更改：说明可空（git 会自动补 `WIP on <分支>`），可选连未跟踪文件一起收 */}
    <Dialog open={stashOpen} onOpenChange={setStashOpen}>
      <DialogContent className="sm:max-w-[420px]">
        <DialogHeader>
          <DialogTitle>{t('贮藏当前更改')}</DialogTitle>
          <DialogDescription>{t('改动收进贮藏栈，工作区回到干净状态。')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Input
            variant="muted"
            aria-label={t('贮藏说明')}
            placeholder={t('说明（可空，如：调一半的登录页）')}
            value={stashMessage}
            onChange={event => setStashMessage(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !busy && !noChanges) {
                event.preventDefault()
                submitStash()
              }
            }}
            autoFocus
          />
          <Label className="flex items-start gap-2 text-xs font-normal text-muted-foreground">
            <Checkbox
              className="mt-px"
              checked={includeUntracked}
              onCheckedChange={checked => setIncludeUntracked(checked === true)}
            />
            <span>
              {t('连未跟踪文件一起收（')}<code>git stash -u</code>{t('）；不勾则留在工作区')}
            </span>
          </Label>
        </div>
        <DialogFooter>
          <Button data-dialog-dismiss="" variant="ghost" className="h-8!" onClick={() => setStashOpen(false)}>
            {t('取消')}
          </Button>
          <Button className="h-8!" disabled={busy || noChanges} onClick={submitStash}>
            {t('创建贮藏')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </GitSection>
}
