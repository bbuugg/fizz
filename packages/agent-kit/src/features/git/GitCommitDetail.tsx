/** 提交历史的右侧详情：提交信息、合并父节点选择与可展开的变更文件列表（展开就地看 diff）。 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { FilePenLine } from 'lucide-react'
import { GitChevron, GitDisclosure } from './GitDisclosure'
import { toast } from 'sonner'
import type { GitCommit, GitCommitFileStat } from '@fizz/workspace/git'
import { Alert, AlertDescription } from '@fizz/ui/alert'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { Spinner } from '@fizz/ui/spinner'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { AutoHideScrollbar } from '@fizz/agent-kit/shared/components/AutoHideScrollbar'
import { HoverRevealRow } from '@fizz/agent-kit/shared/components/HoverRevealRow'
import { diffRows, parseUnifiedDiff, type DiffHunk } from '@fizz/agent-kit/shared/lib/diff'
import { setWordWrap, useWordWrap } from '@fizz/agent-kit/shared/lib/editor-view-prefs'
import { setDiffSingleGutter, useDiffSingleGutter } from '@fizz/agent-kit/shared/lib/diff-prefs'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import { DiffToolbar, type DiffViewMode } from './DiffToolbar'
import { FileDiffView } from './FileDiffView'
import { FileLineStat } from './FileLineStat'
import { diffEditLocations } from './diff-edit-location'
import { isImageDiffPath } from './image-diff-state'
import type { GitImageDiffSource } from './GitImageDiffView'

/** 状态字母的色块：新增绿、修改蓝、删除红、重命名/复制琥珀、其余灰 */
function statusBadgeTone(status: string): string {
  if (status === 'A' || status === '?') return 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
  if (status === 'D') return 'bg-red-500/15 text-red-600 dark:text-red-400'
  if (status === 'M') return 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
  if (status === 'R' || status === 'C') return 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
  return 'bg-muted text-muted-foreground'
}

type CommitFileDiff = { diff: string; truncated?: boolean } | { error: string } | 'loading'

function isLoadedDiff(entry: CommitFileDiff | undefined): entry is { diff: string; truncated?: boolean } {
  return !!entry && typeof entry === 'object' && 'diff' in entry
}

function CommitFileRow({ file, open, onToggle, onOpenFile, data, error, hunks, viewMode, onViewModeChange, expandGaps, onInsertSnippet, imageSource }: {
  file: GitCommitFileStat; open: boolean; onToggle: () => void; onOpenFile?: (line?: number) => void
  data?: { diff: string; truncated?: boolean }; error?: string; hunks: DiffHunk[]
  viewMode: DiffViewMode; onViewModeChange: (mode: DiffViewMode) => void; expandGaps: boolean
  /** diff 选区气泡「添加到会话」 */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  imageSource?: GitImageDiffSource
}) {
  const t = useT()
  const fullLabel = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path
  return <div>
    <HoverRevealRow className="flex h-8 w-full items-center gap-1.5 px-2 text-sm hover:bg-foreground/10">
      <button type="button" aria-expanded={open} onClick={onToggle} title={fullLabel} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
        <GitChevron open={open} />
        <span className={cn('flex size-4 shrink-0 items-center justify-center rounded-sm font-mono text-[10px] font-semibold', statusBadgeTone(file.status))} title={file.status}>{file.status}</span>
        <span data-name-text className="min-w-0 flex-1 truncate font-mono text-xs">{fullLabel}</span>
        <FileLineStat stat={file} />
      </button>
      {onOpenFile && <IconTip label={t('在文件面板中打开并编辑')}>
        <Button type="button" variant="ghost" className="size-6! shrink-0 p-0! text-muted-foreground" aria-label={t('在文件面板中打开并编辑')} onClick={() => onOpenFile()}><FilePenLine className="size-3.5" /></Button>
      </IconTip>}
    </HoverRevealRow>
    <GitDisclosure open={open}><div className="border-y bg-muted/30">
      {isImageDiffPath(file.path) && imageSource ? <FileDiffView path={fullLabel} highlightPath={file.path} hunks={[]} hideHeader imageSource={imageSource} onOpenInFiles={onOpenFile} deleted={file.status === 'D'} />
        : error ? <Alert variant="destructive" className="m-2 w-auto p-2 text-xs"><AlertDescription className="break-words text-xs">{error}</AlertDescription></Alert>
        : !data ? <div role="status" className="flex items-center gap-1.5 px-3 py-2 text-xs text-muted-foreground"><Spinner className="size-3" aria-hidden="true" />{t('读取差异…')}</div>
        : data.truncated ? <Alert className="m-2 w-auto p-2 text-xs"><AlertDescription className="text-xs">{t('差异过大，请使用外部工具查看；块级操作已禁用。')}</AlertDescription></Alert>
        : <FileDiffView path={fullLabel} hunks={hunks} hideHeader toolbar highlightPath={file.path} deleted={file.status === 'D'} viewMode={viewMode} onViewModeChange={onViewModeChange} expandGaps={expandGaps} onInsertSnippet={onInsertSnippet} onOpenInFiles={onOpenFile} />}
    </div></GitDisclosure>
  </div>
}

export function GitCommitDetail({ api, workspaceId, repo, commit, from, onFromChange, mainline, onMainlineChange, refreshed, onInsertSnippet, onOpenFile, headerStart }: {
  api: NonNullable<AgentApp['api']>; workspaceId: string; repo?: string
  commit: GitCommit; from: string; onFromChange: (from: string) => void
  mainline: string; onMainlineChange: (value: string) => void
  refreshed: number
  /** diff 选区气泡「添加到会话」 */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  /** 提交里的文件 → 在工作区文件面板中打开（仓库相对路径） */
  onOpenFile?: (path: string, line?: number) => void
  /** 「变更文件 · N」左侧的操作（如提交历史的返回列表按钮），与标题同一行 */
  headerStart?: ReactNode
}) {
  const t = useT()
  // `app.api` 每次父渲染都是新对象，不能直接进 effect 依赖（会随父重渲反复拉 compare）
  const apiRef = useRef(api)
  apiRef.current = api
  const apiReady = Boolean(api)
  const [files, setFiles] = useState<GitCommitFileStat[]>([])
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [viewMode, setViewMode] = useState<DiffViewMode>('unified')
  const [expandGaps, setExpandGaps] = useState(false)
  const [openPaths, setOpenPaths] = useState<Set<string>>(new Set())
  const [diffs, setDiffs] = useState<Record<string, CommitFileDiff>>({})
  const wrap = useWordWrap() === 'on'
  const singleGutter = useDiffSingleGutter()
  const request = useRef(0)
  /** 当前已成功加载的提交 identity：刷新同一提交时静默更新，失败保留旧内容不叠加错误 */
  const loadedIdentity = useRef('')
  const identity = `${workspaceId}\0${repo ?? ''}\0${from}\0${commit.hash}`
  /** 每个文件上次拉 diff 的内容指纹与完整版本，刷新时用来判断是否静默更新 */
  const diffVersions = useRef(new Map<string, { content: string; version: string }>())
  useEffect(() => {
    if (!apiReady) return
    const api = apiRef.current
    if (!api) return
    const version = ++request.current
    // 刷新同一提交时静默更新文件列表，不切成「正在加载…」
    const silent = loadedIdentity.current === identity
    setError('')
    if (!silent) { setFiles([]); setTruncated(false); setLoading(true) }
    void api.gitWorkbench(workspaceId, { view: 'compare', from, to: commit.hash }, repo).then(value => {
      if (request.current !== version) return
      loadedIdentity.current = identity
      setFiles(value.files ?? []); setTruncated(!!value.truncated)
    }).catch(err => {
      if (request.current !== version) return
      // 已有当前提交内容时刷新失败保持静默；首次/切换目标失败才显示错误
      if (!silent) setError(String(err))
    }).finally(() => { if (request.current === version) setLoading(false) })
    return () => { request.current++ }
  }, [apiReady, workspaceId, repo, commit.hash, from, refreshed, identity])
  useEffect(() => {
    if (!apiReady || openPaths.size === 0) return
    const api = apiRef.current
    if (!api) return
    let disposed = false
    const content = `${from}|${commit.hash}`
    const version = `${content}|${refreshed}`
    for (const path of openPaths) {
      if (isImageDiffPath(path)) continue // 图片视图自己按需取二进制，不先请求一次文本 diff。
      const done = diffVersions.current.get(path)
      if (done?.version === version) continue
      // 刷新时保留已有内容静默更新；首次展开才显示读取中
      if (!done || done.content !== content) setDiffs(old => ({ ...old, [path]: 'loading' }))
      void api.gitWorkbench(workspaceId, { view: 'compare', path, from, to: commit.hash }, repo).then(value => {
        if (disposed) return
        diffVersions.current.set(path, { content, version })
        setDiffs(old => {
          const prev = old[path]
          // 静默刷新内容没变就保留旧条目：引用不变，FileDiffView 不会重算 / 重高亮而闪一下
          if (prev && typeof prev === 'object' && 'diff' in prev && prev.diff === (value.diff ?? '') && prev.truncated === value.truncated) return old
          return { ...old, [path]: { diff: value.diff ?? '', truncated: value.truncated } }
        })
      }).catch(err => {
        if (!disposed) setDiffs(old => {
          const prev = old[path]
          // 刷新失败且已有内容时保留正在看的 diff，不把整块换成报错
          if (prev && typeof prev === 'object' && 'diff' in prev) return old
          return { ...old, [path]: { error: String(err) } }
        })
      })
    }
    return () => { disposed = true }
  }, [openPaths, apiReady, workspaceId, repo, from, commit.hash, refreshed])
  const hunksByPath = useMemo(() => {
    const map = new Map<string, DiffHunk[]>()
    for (const path of openPaths) {
      const entry = diffs[path]
      if (isLoadedDiff(entry)) map.set(path, parseUnifiedDiff(entry.diff))
    }
    return map
  }, [openPaths, diffs])
  const gapCount = useMemo(() => {
    let count = 0
    for (const hunks of hunksByPath.values()) for (const hunkRows of diffRows(hunks)) for (const row of hunkRows) if (row.kind === 'gap') count++
    return count
  }, [hunksByPath])
  const rawText = useMemo(() => {
    const parts: string[] = []
    for (const path of openPaths) {
      const entry = diffs[path]
      if (isLoadedDiff(entry) && entry.diff) parts.push(entry.diff)
    }
    return parts.length ? parts.join('\n') : undefined
  }, [openPaths, diffs])
  function toggleFile(path: string) {
    const next = new Set(openPaths)
    if (next.has(path)) next.delete(path)
    else next.add(path)
    setOpenPaths(next)
  }
  async function openCommitFile(path: string, line?: number): Promise<void> {
    if (!onOpenFile) return
    if (isImageDiffPath(path)) { onOpenFile(path); return }
    if (line !== undefined) { onOpenFile(path, line); return }
    // 文件尚未展开时也要先取 diff，不能拿空 hunks 把「首处改动」误当成第 1 行。
    try {
      const cached = diffs[path]
      const data = isLoadedDiff(cached) ? cached : await apiRef.current.gitWorkbench(workspaceId, { view: 'compare', path, from, to: commit.hash }, repo)
      onOpenFile(path, diffEditLocations(parseUnifiedDiff(data.diff ?? '')).first)
    } catch (error) { toast.error(String(error)) }
  }
  const parents = commit.parents ?? []
  /** 合并提交的父提交选项文案：用序号 + 短哈希，避免下拉里只露出一串完整哈希。 */
  const parentLabel = (hash: string): string => {
    const index = parents.indexOf(hash)
    const short = hash.slice(0, 8)
    return index >= 0 ? `${t('父提交 {index}', { index: index + 1 })} · ${short}` : short
  }
  return <div className="flex min-h-0 flex-1 flex-col text-sm">
    {(parents.length > 1 || from === 'HEAD') && <div className="shrink-0 space-y-2 border-b p-2">
      {from === 'HEAD' && <p className="text-xs text-muted-foreground">HEAD → {commit.short}</p>}
      {parents.length > 1 && <>
        {from !== 'HEAD' && <div className="flex items-center gap-2">
          <span className="w-24 shrink-0 text-xs text-muted-foreground">{t('比较父提交')}</span>
          <Select value={from} onValueChange={value => { if (value) onFromChange(value) }}>
            <SelectTrigger variant="muted" aria-label={t('选择比较父提交')} className="h-7! min-w-0 flex-1 text-xs">
              <SelectValue>{(value) => parentLabel(String(value ?? from))}</SelectValue>
            </SelectTrigger>
            <SelectContent>{parents.map(hash => <SelectItem key={hash} value={hash}>{parentLabel(hash)}</SelectItem>)}</SelectContent>
          </Select>
        </div>}
        <div className="flex items-center gap-2">
          <span className="w-24 shrink-0 text-xs text-muted-foreground">{t('主线父提交')}</span>
          <Input variant="muted" type="number" min={1} max={parents.length} value={mainline} onChange={event => onMainlineChange(event.target.value)} aria-label={t('主线父提交序号')} className="h-7 w-16 text-xs" />
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{t('用于 Cherry-pick / Revert')}</span>
        </div>
        <p className="text-xs leading-4 text-muted-foreground">{t('比较父提交：查看本次合并相对该父提交的改动。主线父提交：Cherry-pick / Revert 时使用。')}</p>
      </>}
    </div>}
    {error && <Alert variant="destructive" className="m-2 w-auto p-2 text-xs"><AlertDescription className="break-words text-xs">{error}</AlertDescription></Alert>}
    {(!!files.length || headerStart) && <div className="flex shrink-0 flex-wrap items-center gap-2 px-2 py-1 text-xs text-muted-foreground">
      {headerStart}
      {!!files.length && <span className="shrink-0">{t('变更文件')} · {files.length}</span>}
      {!!files.length && <div className="ml-auto flex items-center gap-1">
        {/* 所有展开的文件 diff 共用这一条工具条：视图模式 / 行号列 / 折行 / 折叠块 / 复制统一生效 */}
        <DiffToolbar viewMode={viewMode} onViewModeChange={setViewMode} wrap={wrap} onToggleWrap={() => setWordWrap(wrap ? 'off' : 'on')} singleGutter={singleGutter} onToggleSingleGutter={() => setDiffSingleGutter(!singleGutter)} gapCount={gapCount} allExpanded={expandGaps} onToggleAll={() => setExpandGaps(value => !value)} rawText={rawText} />
      </div>}
    </div>}
    {loading && <div role="status" className="flex items-center gap-1.5 px-2 py-1 text-xs text-muted-foreground"><Spinner className="size-3" aria-hidden="true" />{t('正在加载…')}</div>}
    <AutoHideScrollbar data-git-commit-scroll className="min-h-0 flex-1 overflow-auto overscroll-contain">
      {!!files.length && files.map(file => {
        const open = openPaths.has(file.path)
        const entry = diffs[file.path]
        const hunks = hunksByPath.get(file.path) ?? []
        return <CommitFileRow key={file.path} file={file} open={open} onToggle={() => toggleFile(file.path)} onOpenFile={onOpenFile && file.status !== 'D' ? (line) => { void openCommitFile(file.path, line) } : undefined} data={isLoadedDiff(entry) ? entry : undefined} error={entry && typeof entry === 'object' && 'error' in entry ? entry.error : undefined} hunks={hunks} viewMode={viewMode} onViewModeChange={setViewMode} expandGaps={expandGaps} onInsertSnippet={onInsertSnippet}
          imageSource={{ api, workspaceId, repo, from, to: commit.hash, refreshKey: refreshed }} />
      })}
      {truncated && <p role="status" className="p-2 text-xs text-muted-foreground">{t('文件列表已截断，仅展示前 2000 项。')}</p>}
    </AutoHideScrollbar>
  </div>
}
