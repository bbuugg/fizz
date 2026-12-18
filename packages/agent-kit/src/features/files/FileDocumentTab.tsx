/**
 * 一颗文件 / diff 标签的内容区。
 *
 * SidePanel 把每个打开的文件/diff 挂成一颗独立标签（见 `ConversationTab`），本组件就是
 * 那颗标签的内容：文件预览 / Monaco 编辑 / git diff + 顶部工具条（刷新 / 定位 / 下载 /
 * 行号 / 换行 / 保存 / 视图切换）。
 *
 * ## 状态归属
 *
 * 内容是**受控**的：`tab`（`FilePanelTab`）从 `PanelSession.fileTabs` 读进来，改动经
 * `patch` 写回。之所以不放组件内部：重命名 / 删除 / 关闭守卫 / 树高亮都要按 path 从
 * 外部寻址，而 open-file 入口在消息流深处、与各标签组件没有父子关系。
 *
 * 只有「加载中 / 图片放大 / 刷新确认」这类瞬时 state 留在组件里 —— 它们不参与寻址。
 *
 * 常挂载：SidePanel 把非活动标签 `hidden` 而非卸载（见 `SidePanel` 文件头），所以
 * `visible` 只是「正被看着」，切走不丢 Monaco 的撤销栈 / 滚动位置。
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { toast } from 'sonner'
import {
  Download,
  Eye,
  FolderSearch,
  Hash,
  Loader2,
  Pencil,
  RefreshCw,
  Save,
  WrapText
} from 'lucide-react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { t } from '@fizz/i18n'
import { Button } from '@fizz/ui/button'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { SegmentedToggle } from '@fizz/agent-kit/shared/components/SegmentedToggle'
import { useConfirm } from '@fizz/agent-kit/shared/components/ConfirmProvider'
import { registerTabCloseGuard } from '@fizz/agent-kit/shared/lib/tab-close'
import {
  setLineNumbers,
  setWordWrap,
  useLineNumbers,
  useWordWrap
} from '@fizz/agent-kit/shared/lib/editor-view-prefs'
import {
  previewKindOf,
  isEditable,
  isMediaKind,
  hasDualView
} from '@fizz/agent-kit/shared/lib/preview'
import { parseUnifiedDiff } from '@fizz/agent-kit/shared/lib/diff'
import { diffRefreshIsNoop } from '@fizz/agent-kit/features/files/git-diff-tab'
import type { DiffHunk } from '@fizz/agent-kit/shared/lib/diff'
import type { FilePanelTab } from '@fizz/agent-kit/shared/lib/panel-session'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { FilesPanelFileBody } from '@fizz/agent-kit/features/files/FilesPanelFileBody'
import { FilesPanelOverlays } from '@fizz/agent-kit/features/files/FilesPanelOverlays'
import { refreshDiffsChannel } from '@fizz/agent-kit/features/files/file-preview-bridge'
import { fileRevealChannel, type FileRevealTarget } from '@fizz/agent-kit/features/files/file-reveal-channel'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import { workspaceSource, type FilesSource } from '@fizz/agent-kit/features/files/files-source'
import { documentReloadTarget, fileTransferActions } from '@fizz/agent-kit/features/files/file-document-actions'
import {
  SaveFileDialog,
  type SaveFileDirSource,
  type SaveFileResult
} from '@fizz/agent-kit/features/file-manager/SaveFileDialog'

export function FileDocumentTab({
  panelKey,
  tabKey,
  tab,
  patch,
  visible,
  app,
  workspaceId,
  reloadNonce = 0,
  source,
  onOpenInFiles,
  onInsertSnippet,
  onDraftSaved
}: {
  panelKey?: string
  tabKey: string
  tab: FilePanelTab
  patch: (patch: Partial<FilePanelTab>) => void
  visible: boolean
  app?: AgentApp
  workspaceId?: string
  /** SidePanel 请求刷新时递增；复用文件自身未保存保护与重新读取逻辑 */
  reloadNonce?: number
  source?: FilesSource
  onOpenInFiles?: () => void
  /** 右键「添加文本 / 选区到会话」（会话标签传；文件管理器等宿主不传） */
  onInsertSnippet?: (snippet: EditorSnippet) => void
  /** 临时文件草稿保存成功：把当前标签落成真实路径 */
  onDraftSaved?: (path: string, content: string) => void
}) {
  const tr = useT()
  const confirm = useConfirm()
  const appRef = useRef(app)
  appRef.current = app
  const fsSource = useMemo(
    () => source ?? (workspaceId ? workspaceSource(() => appRef.current, workspaceId) : null),
    [source, workspaceId]
  )

  const lineNumbers = useLineNumbers()
  const wordWrap = useWordWrap()
  const [imageZoomSrc, setImageZoomSrc] = useState<string | null>(null)
  const [pendingReload, setPendingReload] = useState<string | null>(null)
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)
  const reloadRef = useRef<() => void>(() => {})
  const diffSeqRef = useRef(0)
  /** GitPanel 轮询发来的刷新命令（nonce 变化时重拉 diff） */
  const [diffRefreshNonce, setDiffRefreshNonce] = useState(0)
  const refreshCmd = refreshDiffsChannel.use(panelKey)
  /** 正文搜索点中某一行发来的定位请求（按本标签的 tabKey 认领） */
  const revealCmd = fileRevealChannel.use(tabKey)

  const isDiff = !!tab.diff
  const draft = isDiff ? undefined : tab.draft
  const isDraft = !!draft
  const fileName = draft ? draft.name : (tab.path.split('/').pop() ?? tab.path)
  const kind = isDiff ? null : previewKindOf(fileName)
  /**
   * 纯源码（kind=null）没有预览形态，一律按编辑态处理。
   * 兼容早期把这类标签的 viewMode 初始化成 'preview' 的现场 —— 否则 Monaco 的 header
   * （语言选择器 / 行号 / 换行 / 保存）永远藏着（用户报的「打开 sh 脚本没有语言选择」）。
   */
  const viewMode = !isDiff && !hasDualView(kind) ? 'edit' : tab.viewMode
  const dirty = !isDiff && tab.content !== tab.savedContent
  /** 草稿在整颗标签生命周期里都算未保存（即使还没输入内容，也还没落盘） */
  const unsaved = isDraft || dirty
  const editable = !isDiff && (isDraft || isEditable(kind))

  /** 首次挂载读一次文件内容 / 媒体 URL；diff 的内容走下面的 loadGitDiff */
  useEffect(() => {
    if (isDiff || isDraft || !fsSource) return
    if (tab.path.split('/').length === 0) return
    let cancelled = false
    if (isMediaKind(kind)) {
      patch({ mediaLoading: true })
      void fsSource.mediaUrl(tab.path).then((url) => {
        if (!cancelled) patch({ mediaUrl: url, mediaLoading: false })
      })
    } else if (tab.content === '' && tab.savedContent === '' && !tab.error) {
      patch({ loading: true })
      void fsSource.read(tab.path).then((file) => {
        if (cancelled) return
        const content = file?.content ?? ''
        patch({ content, savedContent: content, loading: false })
      }).catch((err: unknown) => {
        if (!cancelled) patch({ loading: false, error: err instanceof Error ? err.message : String(err) })
      })
    }
    return () => { cancelled = true }
    // 只在挂载 / 换 path 时读一次；patch 每次渲染都是新引用，进依赖会每帧重读
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.path, fsSource, isDiff, isDraft])

  useEffect(() => {
    if (!refreshCmd || !isDiff) return
    refreshDiffsChannel.clear(refreshCmd.nonce)
    setDiffRefreshNonce((n) => n + 1)
  }, [refreshCmd, isDiff])

  /** 工作区 git diff：序号丢弃过期响应，原文没变就不动 state（轮询静默刷新） */
  useEffect(() => {
    const currentApp = appRef.current
    if (!isDiff || tab.diff?.commit || !currentApp || !workspaceId) return
    const seq = ++diffSeqRef.current
    void currentApp.gitDiff(workspaceId, tab.path, tab.diff?.staged ?? false, tab.diff?.repo).then((result) => {
      if (diffSeqRef.current !== seq) return
      if (diffRefreshIsNoop(
        { diffText: tab.diff?.diffText ?? null, hunks: (tab.diff?.hunks as DiffHunk[] | null) ?? null, deleted: tab.diff?.deleted ?? false, loading: tab.loading, error: tab.error },
        result.diff,
        tab.diff?.deleted ?? false
      )) return
      const hunks = parseUnifiedDiff(result.diff) as unknown[]
      patch({ loading: false, error: null, diff: { ...tab.diff!, hunks, diffText: result.diff } })
    }).catch((err: unknown) => {
      if (diffSeqRef.current !== seq) return
      patch({ loading: false, error: err instanceof Error ? err.message : String(err) })
    })
    return () => { diffSeqRef.current += 1 }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab.path, tab.diff?.staged, tab.diff?.commit, tab.diff?.repo, isDiff, workspaceId, diffRefreshNonce])

  /** 脏文件关标签先确认（登记到通用关闭守卫表，SidePanel 的 × 会 await 它）；临时文件草稿直接关闭 */
  useEffect(() => {
    if (isDiff) return
    return registerTabCloseGuard(tabKey, {
      beforeClose: () => {
        if (isDraft || tab.content === tab.savedContent) return 'close'
        return confirm({
          title: tr('丢弃未保存的改动？'),
          description: tr('「{name}」有未保存的改动，关掉后这些改动会丢失。', { name: fileName }),
          confirmLabel: tr('丢弃并关闭'),
          destructive: true
        }).then((ok) => (ok ? 'close' : 'cancel'))
      }
    })
  }, [tabKey, isDiff, isDraft, tab.content, tab.savedContent, fileName, confirm, tr])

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
            isDir: entry.type === 'dir'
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

  /** 草稿另存：重名检测交给服务端独占创建；列表只用于浏览，不能据它判断文件不存在。 */
  const saveDraftAs = async (
    dir: string,
    name: string,
    overwrite: boolean
  ): Promise<SaveFileResult> => {
    if (!fsSource?.saveAs) return { ok: false, error: tr('当前文件来源不可用') }
    const normalizedDir = dir
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '')
      .replace(/\/{2,}/g, '/')
    const path = normalizedDir ? `${normalizedDir}/${name}` : name
    const result = await fsSource.saveAs(path, tab.content, overwrite)
    if (!result.ok) return result
    return { ok: true, path }
  }

  const save = async (): Promise<void> => {
    if (isDraft) {
      if (tab.saving) return
      setSaveDialogOpen(true)
      return
    }
    if (!fsSource || isDiff || tab.content === tab.savedContent || tab.saving) return
    const { path, content } = tab
    patch({ saving: true, error: null })
    const err = await fsSource.write(path, content)
    // 写盘期间可能又改了：只把基线推到这次写出去的内容
    if (err === null) patch({ saving: false, savedContent: content })
    else patch({ saving: false, error: err })
  }

  const handleKeyDown = (e: KeyboardEvent): void => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      e.stopPropagation()
      void save()
      return
    }
    /*
      Alt+Z：切自动换行（VS Code 同一颗键）。
      挂在本标签的**捕获**阶段，而不是只交给 Monaco 的 keybinding：Monaco 只在自己
      聚焦时才收得到键，焦点落在标签条 / 工具栏按钮上时按了也该生效。捕获先于编辑器
      自己的监听器，这里拦下并 `stopPropagation`，编辑器那颗同名快捷键不会再收一次
      （否则切两下等于没切）。
    */
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      e.stopPropagation()
      setWordWrap(wordWrap === 'on' ? 'off' : 'on')
    }
  }

  const reload = async (): Promise<void> => {
    const target = documentReloadTarget(tab.diff)
    if (target === null) return
    if (target === 'diff') {
      setDiffRefreshNonce((n) => n + 1)
      return
    }
    if (!fsSource) return
    if (isMediaKind(kind)) {
      patch({ mediaLoading: true })
      const url = await fsSource.mediaUrl(tab.path)
      patch({ mediaUrl: url, mediaLoading: false })
      return
    }
    patch({ loading: true, error: null })
    try {
      const file = await fsSource.read(tab.path)
      const content = file?.content ?? ''
      patch({ content, savedContent: content, loading: false })
      toast.success(tr('已刷新 {name}', { name: fileName }))
    } catch (err) {
      patch({ loading: false, error: err instanceof Error ? err.message : String(err) })
    }
  }

  const requestReload = (): void => {
    if (isDiff || isDraft) return
    if (tab.content !== tab.savedContent) setPendingReload(tab.path)
    else void reload()
  }
  reloadRef.current = requestReload

  useEffect(() => {
    if (reloadNonce > 0) reloadRef.current()
  }, [reloadNonce])

  const remoteWorkspace = !!workspaceId && !!app?.workspaces.find((w) => w.id === workspaceId)?.remote
  const { reveal: canReveal, download: canDownload } = fileTransferActions({
    reveal: !!fsSource?.revealInFileManager,
    download: !!fsSource?.download,
    hostReveal: !!getAgentHostOrNull()?.revealInFileManager
  }, remoteWorkspace)
  const panelError = tab.error

  const viewModeToggle =
    !isDiff && !isDraft && hasDualView(kind) ? (
      <SegmentedToggle
        value={viewMode}
        onChange={(next) => patch({ viewMode: next })}
        options={[
          { value: 'preview', label: tr('预览'), icon: <Eye className="size-4" /> },
          { value: 'edit', label: tr('编辑源码'), icon: <Pencil className="size-4" /> }
        ]}
      />
    ) : null

  /**
   * 正文搜索的定位请求：等标签可见、内容落地后再交给 Monaco。
   *
   * 隐藏标签在 SidePanel 里是 `display:none`，此时 reveal 的滚动位置会算错；新标签的
   * 内容也是异步读的。条件不满足就先攥着，等 `visible` / `content` 变化后自然补上。
   */
  const reveal: FileRevealTarget | undefined =
    revealCmd && !isDiff && visible && !tab.loading && tab.content !== ''
      ? { line: revealCmd.payload.line, query: revealCmd.payload.query, nonce: revealCmd.nonce }
      : undefined

  const openTab = isDiff ? null : {
    path: tab.path,
    kind,
    viewMode: viewMode,
    content: tab.content,
    savedContent: tab.savedContent,
    loading: tab.loading,
    saving: tab.saving,
    mediaUrl: tab.mediaUrl,
    mediaLoading: tab.mediaLoading,
    error: tab.error
  }
  const diffTab = tab.diff ? {
    key: tabKey,
    path: tab.path,
    staged: tab.diff.staged,
    deleted: tab.diff.deleted,
    hunks: (tab.diff.hunks as DiffHunk[] | null) ?? null,
    diffText: tab.diff.diffText,
    loading: tab.loading,
    error: tab.error,
    commit: tab.diff.commit
  } : null

  const reloadButton = !isDraft && documentReloadTarget(tab.diff) !== null ? (
    <IconTip label={tr('刷新')}>
      <Button
        size="icon-sm"
        variant="ghost"
        className="size-7! text-muted-foreground"
        aria-label={tr('刷新')}
        onClick={requestReload}
      >
        <RefreshCw />
      </Button>
    </IconTip>
  ) : null

  // diff 的刷新并入文件头；普通文件仍保留原有工具条，无操作时不留空白行。
  const showToolbar = !isDiff && (
    reloadButton !== null ||
    canReveal || canDownload ||
    (editable && viewMode === 'edit') ||
    viewModeToggle !== null
  )

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col" onKeyDownCapture={handleKeyDown}>
      {/* 工具条分两组：刷新 / 定位 / 下载靠左（「把文件交给外面」），
          行号 / 换行 / 保存 / 视图切换靠右（「怎么显示与编辑这个文件」）。 */}
      {showToolbar && <div className="flex h-10 shrink-0 items-center gap-0.5 overflow-x-auto px-2 no-scrollbar">
        {reloadButton}
        {!isDiff && !isDraft && canReveal && (
          <IconTip label={tr('在文件管理器中显示')}>
            <Button
              size="icon-sm"
              variant="ghost"
              className="size-7! text-muted-foreground"
              aria-label={tr('在文件管理器中显示')}
              onClick={() => void fsSource?.revealInFileManager?.(tab.path)}
            >
              <FolderSearch />
            </Button>
          </IconTip>
        )}
        {!isDiff && !isDraft && canDownload && (
          <IconTip label={tr('下载')}>
            <Button
              size="icon-sm"
              variant="ghost"
              className="size-7! text-muted-foreground"
              aria-label={tr('下载')}
              onClick={() => void fsSource?.download?.(tab.path, fileName)}
            >
              <Download />
            </Button>
          </IconTip>
        )}
        {/* 把剩下的按钮推到右边 */}
        <div className="ml-auto" />
        {editable && viewMode === 'edit' && (
          <>
            <IconTip label={lineNumbers ? tr('隐藏行号') : tr('显示行号')}>
              <Button
                size="icon-sm"
                variant="ghost"
                className={cn('size-7!', lineNumbers ? 'text-primary' : 'text-muted-foreground')}
                aria-label={tr('切换行号')}
                aria-pressed={lineNumbers}
                onClick={() => setLineNumbers(!lineNumbers)}
              >
                <Hash />
              </Button>
            </IconTip>
            <IconTip label={wordWrap === 'on' ? tr('关闭自动换行（Alt+Z）') : tr('开启自动换行（Alt+Z）')}>
              <Button
                size="icon-sm"
                variant="ghost"
                className={cn('size-7!', wordWrap === 'on' ? 'text-primary' : 'text-muted-foreground')}
                aria-label={tr('切换自动换行')}
                aria-pressed={wordWrap === 'on'}
                onClick={() => setWordWrap(wordWrap === 'on' ? 'off' : 'on')}
              >
                <WrapText />
              </Button>
            </IconTip>
            <IconTip label={getAgentHostOrNull()?.platform === 'web' ? tr('保存') : tr('保存（Ctrl+S）')}>
              <Button
                size="icon-sm"
                variant="ghost"
                className={cn('size-7!', unsaved ? 'text-primary' : 'text-muted-foreground')}
                aria-label={tr('保存')}
                disabled={(!unsaved && !isDraft) || tab.saving}
                onClick={() => void save()}
              >
                {tab.saving ? <Loader2 className="animate-spin" /> : <Save />}
              </Button>
            </IconTip>
          </>
        )}
        {viewModeToggle}
      </div>}

      {/*
        `FilesPanelFileBody` 根节点自带 `min-h-0 flex-1 overflow-auto`，必须直接挂在
        flex-col 容器下才能吃到剩余高度 —— 外面再包一层普通 div 会让 flex-1 失效、
        编辑区高度塌陷（用户报的「文件预览高度不对」就是这么来的）。
      */}
      <FilesPanelFileBody
        activeTab={openTab}
        diffTab={diffTab}
        diffHeaderStart={isDiff ? reloadButton : undefined}
        onOpenInFiles={isDiff && !tab.diff?.deleted ? onOpenInFiles : undefined}
        panelError={panelError}
        fileName={fileName}
        source={fsSource ?? undefined}
        wordWrap={wordWrap}
        onWordWrapChange={setWordWrap}
        lineNumbers={lineNumbers}
        reveal={reveal}
        onInsertSnippet={onInsertSnippet}
        onChange={(content) => !isDiff && patch({ content })}
        onZoom={setImageZoomSrc}
      />

      <FilesPanelOverlays
        pendingReload={pendingReload}
        onCloseReload={() => setPendingReload(null)}
        onConfirmReload={() => { setPendingReload(null); void reload() }}
        imageZoomSrc={imageZoomSrc}
        fileName={fileName}
        onImageZoomOpenChange={(open) => { if (!open) setImageZoomSrc(null) }}
      />

      <SaveFileDialog
        open={saveDialogOpen}
        initialDir={draft?.dir ?? ''}
        defaultName={draft?.name ?? '未命名.txt'}
        dirSource={saveDirSource}
        onOpenChange={setSaveDialogOpen}
        onSave={saveDraftAs}
        onSaved={(path) => {
          toast.success(tr('已保存'))
          onDraftSaved?.(path, tab.content)
        }}
      />
    </div>
  )
}
