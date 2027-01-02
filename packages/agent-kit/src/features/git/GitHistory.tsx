/**
 * 「源代码管理」面板的**历史提交**区（从 GitPanel.tsx 抽出，含「就地展开看这次改了什么」）。
 *
 * 独立成文件的理由：它自带一套异步状态（展开了哪次 / 取到没 / 报什么错），
 * 而 GitPanel 已经有 30+ 个 state。再往里加三个，主组件的渲染函数就更没法读了。
 *
 * 数据流：`GitCommit[]`（log 接口，只要 subject 那一行）→ 用户点开某次 →
 * `app.gitCommit(id, hash)` 取文件清单 + unified 文本 → 文件清单按目录树展开（跟随面板
 * 的树状 / 平铺偏好），点文件在**右侧文件面板**打开这次提交的 diff（只读快照）。
 * 取回来的结果**按 hash 缓存**：反复展开同一次提交不再打网络。
 */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, ChevronRight, Copy, GitBranch, Loader2, RefreshCw, RotateCcw, TriangleAlert } from 'lucide-react'
import { toast } from 'sonner'
import type { GitCommit, GitCommitDiffResult, GitCommitFileStat } from '@fizz/workspace/git'
import { t } from '@fizz/i18n'
import { Button } from '@fizz/ui/button'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@fizz/ui/hover-card'
import { GLASS_PANEL_CLASS } from '@fizz/ui/liquid-glass'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from '@fizz/ui/context-menu'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import { FileDiffView } from '@fizz/agent-kit/features/git/FileDiffView'
import { ChangeTreeList } from '@fizz/agent-kit/features/git/GitChangeTree'
import type { CommitResetTarget } from '@fizz/agent-kit/features/git/reset-policy'
import { splitDiffByFile } from '@fizz/agent-kit/shared/lib/git-commit-diff'
import { changeTreeIndent } from '@fizz/agent-kit/shared/lib/git-change-tree'
import type { DiffHunk } from '@fizz/agent-kit/shared/lib/diff'
import { statusTone } from '@fizz/agent-kit/features/git/ChangeRow'
import { FileLineStat } from '@fizz/agent-kit/features/git/FileLineStat'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { writeClipboard } from '@fizz/agent-kit/shared/lib/clipboard'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { CommitHoverCard, CommitTime, commitIdentity } from '@fizz/agent-kit/features/git/CommitHoverCard'
import { commitMessageText } from './commit-message-text'
export { commitMessageText } from './commit-message-text'

/** 悬停详情卡首次弹出的延迟（与侧栏会话列表同一口径：扫过列表不闪卡）。 */
const HOVER_CARD_OPEN_DELAY = 450
/** 卡片收起后仍算「热」的余温：换行时旧卡先收、新卡立刻接上。 */
const HOVER_CARD_WARM_MS = 400

/** 历史提交里点一个文件、在右侧面板打开 diff 时交给调用方的东西 */
export interface CommitDiffOpenTarget {
  hash: string
  short: string
  path: string
  /** 工作区相对路径；打开当前文件编辑时使用。 */
  openPath?: string
  /** 重命名 / 复制时带旧名的完整 label（`old → new`），其余就是 path */
  label: string
  /** 从这次提交的 unified diff 里切出来的该文件片段（空 = 二进制 / 纯 mode 变更） */
  hunks: DiffHunk[]
}

/** 复制提交哈希后的提示文案（导出来单测，不让文案散在 JSX 里） */
export function copyHashToastLabel(kind: 'full' | 'short'): string {
  // 「完整」两个字要留着：拿到的是 40 位那个，而列表里显示的一直是短哈希
  return kind === 'full' ? t('已复制完整提交哈希') : t('已复制短哈希')
}

/** 复制并把结果告诉用户（剪贴板失败要报出来：静默失败的话用户以为复制过了） */
function copyHash(text: string, kind: 'full' | 'short'): void {
  if (!text) {
    toast.error(t('没有可复制的提交哈希'))
    return
  }
  // 走 promise 而不是 void 一把梭：clipboard 在非安全上下文 / 无焦点时会拒
  writeClipboard(text).then(
    () => toast.success(copyHashToastLabel(kind)),
    (err: unknown) =>
      toast.error(
        t('复制失败：{error}', { error: err instanceof Error ? err.message : String(err) })
      )
  )
}

/** 空提交信息与剪贴板失败都明确提示。 */
function copyCommitMessage(message: string): void {
  if (!message) {
    toast.error(t('没有可复制的提交信息'))
    return
  }
  writeClipboard(message).then(
    () => toast.success(t('已复制提交信息')),
    (err: unknown) =>
      toast.error(
        t('复制失败：{error}', { error: err instanceof Error ? err.message : String(err) })
      )
  )
}

/** 重命名 / 复制：树状视图下只显示文件名（目录名已在父目录行里） */
function commitFileLabel(file: GitCommitFileStat, treeView: boolean): string {
  if (!treeView) return file.oldPath ? `${file.oldPath} → ${file.path}` : file.path
  const base = (p: string): string => p.split('/').pop() ?? p
  return file.oldPath ? `${base(file.oldPath)} → ${base(file.path)}` : base(file.path)
}

function CommitMetadataRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="break-words">
      <dt className="inline">{label}</dt>{' '}
      <dd className="inline">{children}</dd>
    </div>
  )
}

/** 列表元信息立即可见，详情只补充当前提交；长文本换行，不改变文件树的布局。 */
function CommitMetadata({ commit, detail }: { commit: GitCommit; detail: GitCommitDiffResult | null }) {
  const t = useT()
  const meta = detail ?? commit
  const authorEmail = meta.authorEmail || commit.authorEmail
  const author = commitIdentity(meta.author, authorEmail)
  const committer = detail ? commitIdentity(detail.committer ?? '', detail.committerEmail) : ''
  const date = meta.committedDate || commit.committedDate || meta.date
  const differentAuthorDate = meta.date && date && meta.date !== date && Date.parse(meta.date) !== Date.parse(date)
  const files = detail?.files ?? []
  const textFiles = files.filter((file) => !file.binary)
  const binaryCount = files.length - textFiles.length
  const message = commitMessageText(meta)
  return (
    <dl className="select-text space-y-1 py-1 pl-10 pr-2 text-xs text-muted-foreground">
      {author && <CommitMetadataRow label={t('作者：')}>{author}</CommitMetadataRow>}
      {committer && committer !== author && (
        <CommitMetadataRow label={t('提交者：')}>{committer}</CommitMetadataRow>
      )}
      {date && (
        <CommitMetadataRow label={t('提交时间（本地）：')}>
          <span className="tabular-nums"><CommitTime date={date} /></span>
        </CommitMetadataRow>
      )}
      {differentAuthorDate && (
        <CommitMetadataRow label={t('作者时间（本地）：')}>
          <span className="tabular-nums"><CommitTime date={meta.date} /></span>
        </CommitMetadataRow>
      )}
      <CommitMetadataRow label={t('完整哈希：')}>
        <span className="break-all font-mono">{commit.hash}</span>
      </CommitMetadataRow>
      {message && (
        <CommitMetadataRow label={t('提交信息：')}>
          <span className="whitespace-pre-wrap text-foreground">{message}</span>
        </CommitMetadataRow>
      )}
      {files.length > 0 && (
        <div className="flex flex-wrap gap-x-2 gap-y-1 tabular-nums">
          <dt>{t('变更：{count} 个文件', { count: files.length })}</dt>
          <dd className="flex flex-wrap gap-x-2 gap-y-1">
            {textFiles.length > 0 && <>
              <span className="text-emerald-500">{t('新增 {count} 行', { count: textFiles.reduce((sum, file) => sum + file.insertions, 0) })}</span>
              <span className="text-red-500">{t('删除 {count} 行', { count: textFiles.reduce((sum, file) => sum + file.deletions, 0) })}</span>
            </>}
            {binaryCount > 0 && <span>{t('二进制文件：{count} 个', { count: binaryCount })}</span>}
          </dd>
        </div>
      )}
    </dl>
  )
}

/**
 * 一次提交的展开体：文件清单（树状 / 平铺，与「更改」组同一套）+ 点文件看 diff。
 *
 * 点击文件默认**在右侧面板打开 diff**（`onOpenDiff` 由 `FilesPanel` 接上）——
 * 历史提交里的文件大多是历史版本 / 已删除，在文件树里根本打不开，diff 标签才是唯一去处。
 *
 * 没给回调时（理论上只剩调试用）退回原来的就地展开，且一次只展开一个。
 *
 * diff 按文件切分的逻辑在 `lib/git-commit-diff.ts`（零依赖，可单测直跑）：
 * ⚠️ 不能整段喂 `parseUnifiedDiff` —— 它只认 `@@`，多文件的 hunk 会被扁平成
 * 一个数组，行与行的文件归属全丢，而 commit 的 diff 几乎总是多文件的。
 */
function CommitDetail({
  detail,
  treeView,
  onInsertSnippet,
  onOpenDiff
}: {
  detail: GitCommitDiffResult
  /** 树状还是平铺：跟随面板头部那颗「按目录树显示」的偏好 */
  treeView: boolean
  /** diff 选区气泡「添加到会话」 */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  /** 点文件 → 在右侧面板打开这次提交里该文件的 diff */
  onOpenDiff?: (target: CommitDiffOpenTarget) => void
}) {
  const t = useT()
  /** 没有右侧面板时用：这次提交里正在就地看哪个文件的 diff */
  const [openPath, setOpenPath] = useState<string | null>(null)
  /** 折叠中的目录（树状视图；按目录路径索引） */
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({})
  // 空提交 / 纯 merge：git 不给 diff。组内没有东西就什么都不画（不要再补一句「没有文件改动」）
  if (detail.files.length === 0) return null
  /*
   * 文件清单与 diff 段按路径对上：`splitDiffByFile` 的 path 取自 `diff --git a/x b/x`
   * （rename 时是 `-M` 归一化之后的新路径），与 `files` 里的 `path` 同源。
   * 对不上的（二进制 / 纯 mode 变更 / 被服务端截断的文件）给空 hunks ——
   * `FileDiffView` 会自己说「没有可展示的文本差异」，不用这里另造一套文案。
   */
  const hunksByPath = new Map(splitDiffByFile(detail.diff).map((seg) => [seg.path, seg.hunks]))

  const renderFile = (file: GitCommitFileStat, depth: number): ReactNode => {
    const expanded = !onOpenDiff && openPath === file.path
    const fullLabel = file.oldPath ? `${file.oldPath} → ${file.path}` : file.path
    const label = commitFileLabel(file, treeView)
    const hunks = hunksByPath.get(file.path) ?? []
    return (
      <div key={file.path}>
        <div className="relative flex h-7 items-center gap-1.5 pr-2 text-sm text-foreground hover:bg-foreground/10">
          <button
            type="button"
            aria-expanded={onOpenDiff ? undefined : expanded}
            aria-label={
              onOpenDiff
                ? t('在右侧查看 {path} 在这次提交里的改动', { path: fullLabel })
                : expanded
                  ? t('收起 {path} 的改动', { path: fullLabel })
                  : t('查看 {path} 在这次提交里的改动', { path: fullLabel })
            }
            onClick={() => {
              if (onOpenDiff) {
                onOpenDiff({
                  hash: detail.hash,
                  short: detail.short,
                  path: file.path,
                  label: fullLabel,
                  hunks
                })
                return
              }
              setOpenPath(expanded ? null : file.path)
            }}
            title={fullLabel}
            style={changeTreeIndent(treeView ? depth : 0)}
            className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
          >
            <span
              className={statusTone(file.status) + ' w-4 shrink-0 text-center font-mono text-xs font-semibold'}
              title={file.status}
            >
              {file.status}
            </span>
            <span className="min-w-0 flex-1 truncate font-mono" title={fullLabel}>
              {label}
            </span>
            <FileLineStat stat={file} />
          </button>
        </div>
        {expanded && (
          // pl-14 ≈ 文件行缩进 + 状态字母 w-4 + gap-1.5：diff 正文与文件名左对齐
          <div className="pl-14">
            <FileDiffView path={fullLabel} hunks={hunks} hideHeader highlightPath={file.path} onInsertSnippet={onInsertSnippet} />
          </div>
        )}
      </div>
    )
  }

  if (!treeView) {
    // 与树状同样的 pl-5 基准：两种视图切换时文件行的左边距不该跳一下（也等于原来的 pl-10）
    return (
      <div className="py-1 pl-5">{detail.files.map((file) => renderFile(file, 0))}</div>
    )
  }
  const collapsedSet = new Set(
    Object.entries(collapsed)
      .filter(([, value]) => value)
      .map(([path]) => path)
  )
  return (
    <div className="py-1 pl-5">
      <ChangeTreeList
        changes={detail.files}
        collapsed={collapsedSet}
        onToggleDir={(path) => setCollapsed((prev) => ({ ...prev, [path]: !prev[path] }))}
        renderFile={renderFile}
      />
    </div>
  )
}

/** 历史提交区：列表 + 就地展开 */
export function GitHistory({
  app,
  workspaceId,
  repo,
  commits,
  busy,
  hasMore,
  loadingMore,
  onLoadMore,
  onCheckout,
  onReset,
  treeView,
  onInsertSnippet,
  onOpenCommitDiff
}: {
  app: AgentApp
  workspaceId: string
  repo?: string
  commits: GitCommit[]
  /** 整个面板正在忙（提交 / 推送…）：禁用检出按钮，别在一次操作中途再发一次 */
  busy: boolean
  /** 还有下一页历史 */
  hasMore: boolean
  /** 正在取下一页 */
  loadingMore: boolean
  onLoadMore: () => void
  onCheckout: (hash: string) => void
  /**
   * 右键「重置到此提交」挑完档位后交给调用方（确认框与真正的 git 调用都在 GitPanel，
   * 那里才有 `run()` 的 busy / toast / 刷新）。**这里不直接发请求**：
   * hard 会丢未提交的改动，必须先过确认框。
   */
  onReset: (target: CommitResetTarget) => void
  /** 文件清单树状还是平铺（跟随面板头部那颗「按目录树显示」的偏好） */
  treeView: boolean
  /** diff 选区气泡「添加到会话」 */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  /** 点提交里的文件 → 在右侧文件面板打开它的 diff */
  onOpenCommitDiff?: (target: CommitDiffOpenTarget) => void
}) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const [openHash, setOpenHash] = useState<string | null>(null)
  const [detail, setDetail] = useState<GitCommitDiffResult | null>(null)
  const [loading, setLoading] = useState(false)
  /** 按 hash 缓存取回的结果（内存里，不落盘：一次会话内反复展开同一条是主要场景） */
  const [cache] = useState(() => new Map<string, GitCommitDiffResult>())
  /**
   * 悬停详情卡是否「热」着（弹出过、或刚收起来不久），口径与侧栏会话列表一致：
   * 热着时 `openDelay` 压到 0，换行时旧卡当场收、新卡当场开；凉下来才恢复 450ms。
   * 必须是 state：延迟是渲染期读的，ref 变了其它行不会重渲染。
   */
  const [hoverCardWarm, setHoverCardWarm] = useState(false)
  const hoverCardWarmTimer = useRef<number | null>(null)

  const handleHoverCardOpenChange = (open: boolean): void => {
    if (hoverCardWarmTimer.current !== null) {
      window.clearTimeout(hoverCardWarmTimer.current)
      hoverCardWarmTimer.current = null
    }
    if (open) {
      setHoverCardWarm(true)
      return
    }
    hoverCardWarmTimer.current = window.setTimeout(() => {
      hoverCardWarmTimer.current = null
      setHoverCardWarm(false)
    }, HOVER_CARD_WARM_MS)
  }

  /** 卸载时清掉「凉下来」计时器 */
  useEffect(
    () => () => {
      if (hoverCardWarmTimer.current !== null) window.clearTimeout(hoverCardWarmTimer.current)
    },
    []
  )

  /*
   * ⚠️ 依赖里用 `app.api`（稳定）而不是 `app`（每次渲染都是新对象）。
   *
   * `useAgentApp()` 每次调用都新建一个字面量（`agentAppFrom` 里 `return { … }`，无 memo），
   * 而流式期间每个 token 都会让上游重渲染 —— 把 `app` 写进依赖，展开一条提交详情后
   * **正文流式输出的每一帧都会重新拉一次 `gitCommit`**（与 `GitPanel` 那边同一类坑，
   * 那边的注释写了「直接进依赖会死循环」）。
   *
   * `app.api` 理论上可空（连接还没建好）；这里沿用调用方传入时的口径：拿不到就不拉，
   * 依赖值给 `null` 也是稳定的，不会造成多余重跑。
   */
  const gitApi = app.api
  useEffect(() => {
    if (!openHash || !gitApi) {
      setDetail(null)
      return
    }
    const hit = cache.get(openHash)
    if (hit) {
      setDetail(hit)
      return
    }
    let alive = true
    setLoading(true)
    setDetail(null)
    gitApi
      .gitCommit(workspaceId, openHash, repo)
      .then((res) => {
        if (!alive) return
        cache.set(openHash, res)
        setDetail(res)
      })
      .catch((err: unknown) => {
        if (!alive) return
        toast.error(t('读取失败：{error}', { error: err instanceof Error ? err.message : String(err) }))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [gitApi, workspaceId, openHash, cache, repo])

  return (
    <div>
      {/* 标题行 sticky：跟「更改」组同一套 —— 滚到这一段时标题钉在顶部。
          ⚠️ 不要再用 `-mx-1 + px-1` 铺满底色：整列已经没有左右 padding，负外边距只会让
          这一行比内容宽 8px，滚动容器上就多出一条横向滚动条 */}
      <div className="sticky top-0 z-10 bg-background">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center gap-1.5 rounded px-2 py-1 text-sm font-medium text-muted-foreground hover:bg-foreground/10"
        >
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          {t('历史提交')}
        </button>
      </div>
      {open && (
        // 不再给整列 `pl-*`：hover 底色要**贴到面板左缘**（内边距留给行内内容），
        // 否则灰底左侧会空出一截，和上面「更改」组的行对不齐
        <div>
          {commits.length > 0 && (
            <>
              {commits.map((c) => {
               const expanded = openHash === c.hash
               // 切换提交后 effect 尚未清空旧详情的那一帧，也不能显示上一条的作者 / 正文 / 文件。
               const currentDetail = expanded && !loading && detail?.hash === c.hash ? detail : null
               // 悬停卡也吃详情缓存：展开过的提交再把正文 / 变更统计显示出来，不发新请求。
               const hoverDetail = cache.get(c.hash) ?? currentDetail
              return (
                <div key={c.hash}>
                  {/*
                    右键菜单只裹住**这一行**（不是整个列表）：层层嵌套的 contextmenu 事件会
                    一路冒泡上去，裹住列表的话点孙子的菜单能把爷爷的菜单同时打开
                    （Radix 不判断 defaultPrevented）。同 FilesPanel 的处理。

                    手机版 `@fizz/ui/context-menu` 已统一渲染成底部动作抽屉，所以这里不用另做一套。
                  */}
                  <HoverCard
                    openDelay={hoverCardWarm ? 0 : HOVER_CARD_OPEN_DELAY}
                    closeDelay={0}
                    onOpenChange={handleHoverCardOpenChange}
                  >
                    <ContextMenu>
                      <HoverCardTrigger asChild>
                        <ContextMenuTrigger asChild>
                          <div className="flex items-center gap-1.5 py-1 pr-2 text-sm hover:bg-foreground/10">
                            {/* 展开开关：整行只有它一个按钮，点行内其它地方不触发展开（避免误触） */}
                            <button
                              type="button"
                              aria-label={expanded ? t('收起 {short} 的改动', { short: c.short }) : t('查看 {short} 改了什么', { short: c.short })}
                              aria-expanded={expanded}
                              onClick={() => setOpenHash(expanded ? null : c.hash)}
                              className="flex min-w-0 flex-1 items-center gap-1.5 pl-5 text-left"
                            >
                              {expanded ? (
                                <ChevronDown className="size-3.5 shrink-0" />
                              ) : (
                                <ChevronRight className="size-3.5 shrink-0" />
                              )}
                              <span className="shrink-0 font-mono text-muted-foreground">{c.short}</span>
                              <span className="min-w-0 flex-1 truncate">{c.subject}</span>
                            </button>
                          </div>
                        </ContextMenuTrigger>
                      </HoverCardTrigger>
                      <ContextMenuContent className="w-56">
                      {/*
                        两个都给了：完整哈希是 `git revert / cherry-pick / blame` 唯一可靠的
                        入口（短哈希有碰撞与失效问题），而列表里显示的一直是短哈希 ——
                        只给一个，用户迟早要在命令行里再 `git log` 一次查另一个。
                      */}
                      <ContextMenuItem onSelect={() => copyHash(c.hash, 'full')}>
                        <Copy className="size-3.5" />
                        {t('复制完整哈希')}
                      </ContextMenuItem>
                      <ContextMenuItem onSelect={() => copyHash(c.short, 'short')}>
                        <Copy className="size-3.5" />
                        {t('复制短哈希（{short}）', { short: c.short })}
                      </ContextMenuItem>
                      <ContextMenuItem onSelect={() => copyCommitMessage(commitMessageText(currentDetail ?? c))}>
                        <Copy className="size-3.5" />
                        {t('复制提交信息')}
                      </ContextMenuItem>
                      <ContextMenuSeparator />
                      <ContextMenuItem disabled={busy} onSelect={() => onCheckout(c.hash)}>
                        <GitBranch className="size-3.5" />
                        {t('检出这次提交（分离头指针）')}
                      </ContextMenuItem>
                      {                      /*
                        重置三档各自说清后果（文案在 reset-policy.ts，确认框也用同一份）：
                        soft 只挪 HEAD（改动留在暂存区）、mixed 连暂存区一起回到目标、
                        hard 连工作区一起丢 —— 代价差得很远，菜单里必须能看出区别。
                      */}
                      <ContextMenuSub>
                        <ContextMenuSubTrigger disabled={busy}>
                          <RotateCcw className="size-3.5" />
                          {t('重置到此提交')}
                        </ContextMenuSubTrigger>
                        <ContextMenuSubContent className="w-64">
                          <ContextMenuItem
                            disabled={busy}
                            onSelect={() => onReset({ hash: c.hash, short: c.short, subject: c.subject, mode: 'soft' })}
                          >
                            <RotateCcw className="size-3.5" />
                            {t('软重置（只移动 HEAD，改动保持已暂存）')}
                          </ContextMenuItem>
                          <ContextMenuItem
                            disabled={busy}
                            onSelect={() => onReset({ hash: c.hash, short: c.short, subject: c.subject, mode: 'mixed' })}
                          >
                            <RefreshCw className="size-3.5" />
                            {t('混合重置（保留工作区改动）')}
                          </ContextMenuItem>
                          <ContextMenuItem
                            variant="destructive"
                            disabled={busy}
                            onSelect={() => onReset({ hash: c.hash, short: c.short, subject: c.subject, mode: 'hard' })}
                          >
                            <TriangleAlert className="size-3.5" />
                            {t('硬重置（丢弃所有改动）')}
                          </ContextMenuItem>
                        </ContextMenuSubContent>
                      </ContextMenuSub>
                      </ContextMenuContent>
                    </ContextMenu>
                    {/*
                      悬停详情卡：从行右侧弹出（面板本身很窄，塞进行里会把 subject 挤没）。
                      外壳与侧栏会话行 / 模型选择那颗 Popover 同一套 `GLASS_PANEL_CLASS`；
                      不做进出动画，换行时旧卡必须当场消失、新卡当场出现。
                    */}
                    <HoverCardContent
                      side="right"
                      align="start"
                      sideOffset={10}
                      className={cn('w-80 rounded-xl', GLASS_PANEL_CLASS, 'animate-none!')}
                    >
                      <CommitHoverCard commit={c} detail={hoverDetail} />
                    </HoverCardContent>
                  </HoverCard>
                  {expanded && (
                    <>
                      <CommitMetadata commit={c} detail={currentDetail} />
                      {loading ? (
                        <div className="flex items-center gap-2 pl-10 pr-2 py-1.5 text-sm text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin" /> {t('读取这次提交…')}
                        </div>
                      ) : currentDetail ? (
                        <CommitDetail
                          detail={currentDetail}
                          treeView={treeView}
                          onInsertSnippet={onInsertSnippet}
                          onOpenDiff={onOpenCommitDiff}
                        />
                      ) : null}
                    </>
                  )}
                </div>
              )
            })}
            {hasMore && (
              <div className="px-2 pb-1 pt-0.5">
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 w-full justify-center text-xs text-muted-foreground"
                  disabled={loadingMore}
                  onClick={onLoadMore}
                >
                  {loadingMore ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <ChevronDown className="size-3.5" />
                  )}
                  {loadingMore ? t('加载中…') : t('加载更多')}
                </Button>
              </div>
            )}
            </>
          )}
        </div>
      )}
    </div>
  )
}
