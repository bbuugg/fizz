/**
 * 文件管理器的「编辑」弹窗：Monaco 写源码 + markdown / html / svg 就地预览 + 保存。
 *
 * 与工作区文件面板共用 `FileContentView`（渲染方式）和 `MonacoEditor`（编辑器），
 * 这里只补文件管理器特有的三件事：
 *
 * 1. **数据源是绝对路径的 `/api/files/*`**（读 / 写都走 `op: 'write'`）；
 * 2. **保存前不覆盖外部改动**：每次打开重读，保存只写当前编辑内容；
 * 3. **关掉有未保存改动要先确认** —— 编辑弹窗比预览弹窗更容易误关。
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { toast } from 'sonner'
import { Eye, Loader2, Pencil } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import type {
  BrowserEntry,
  BrowserSource
} from '@fizz/agent-kit/features/file-browser/browser-types'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import {
  setWordWrap,
  useLineNumbers,
  useWordWrap
} from '@fizz/agent-kit/shared/lib/editor-view-prefs'
import {
  createSvgPreview,
  hasDualView,
  previewKindOf
} from '@fizz/agent-kit/shared/lib/preview'
import { FileContentView } from '@fizz/agent-kit/features/files/FileContentView'
import { ConfirmDialog } from '@fizz/agent-kit/features/file-browser/browser-dialogs'
import { canEditText, kindOf } from '@fizz/agent-kit/features/file-browser/file-kind'
import { htmlPreviewTargetFor } from '@fizz/agent-kit/features/file-manager/fm-html-preview'
import { FileTextActions } from '@fizz/agent-kit/features/files/FileTextActions'
import { SegmentedToggle } from '@fizz/agent-kit/shared/components/SegmentedToggle'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import {
  SaveFileDialog,
  type SaveFileResult
} from '@fizz/agent-kit/features/file-manager/SaveFileDialog'

/** 编辑器打开的目标：已落盘的文件，或还没保存的临时文件 */
export type FileEditorTarget =
  | { kind: 'file'; entry: BrowserEntry }
  | { kind: 'untitled'; id: number; name: string }

export function FileEditorDialog({
  target,
  source,
  initialDir,
  onClose,
  onSaved
}: {
  target: FileEditorTarget | null
  source: BrowserSource | null
  /** 临时文件另存为的默认目录（当前浏览器目录） */
  initialDir: string
  onClose: () => void
  /** 保存成功后通知外面刷新目录；临时文件另存为会带上最终路径 */
  onSaved?: (path?: string) => void
}): React.JSX.Element {
  const { app } = useAppContext()
  const t = useT()
  const [monacoHeaderHost, setMonacoHeaderHost] = useState<HTMLDivElement | null>(null)
  const apiRef = useRef(app.api)
  apiRef.current = app.api

  const files = () => {
    const api = apiRef.current
    if (!api) throw new Error(t('还没连上服务端，稍后再试'))
    return api.files
  }

  const entry = target?.kind === 'file' ? target.entry : null
  const untitled = target?.kind === 'untitled' ? target : null
  const fileName = untitled ? untitled.name : (entry?.name ?? '')
  const targetKey =
    target === null ? null : target.kind === 'untitled' ? `untitled:${target.id}` : `file:${target.entry.path}`

  const kind = useMemo(
    () => (entry ? kindOf(entry.name, entry.isDir) : untitled ? kindOf(untitled.name, false) : 'other'),
    [entry, untitled]
  )
  const previewKind = useMemo(
    () => (entry || untitled ? previewKindOf(fileName) : null),
    [entry, untitled, fileName]
  )
  const editable = useMemo(
    () => (entry ? canEditText(entry.name, kind) : untitled ? true : false),
    [entry, untitled, kind]
  )
  const dualView = hasDualView(previewKind)
  const lineNumbers = useLineNumbers()
  const wordWrap = useWordWrap()

  const [content, setContent] = useState('')
  const [savedContent, setSavedContent] = useState('')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [viewMode, setViewMode] = useState<'preview' | 'edit'>('edit')
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [svgUrl, setSvgUrl] = useState<string | null>(null)
  const [saveDialogOpen, setSaveDialogOpen] = useState(false)

  useEffect(() => {
    if (!entry || previewKind !== 'svg' || viewMode !== 'preview' || loading) {
      setSvgUrl(null)
      return
    }
    const preview = createSvgPreview(content)
    setSvgUrl(preview.url)
    return preview.dispose
  }, [entry, previewKind, viewMode, loading, content])

  const dirty = content !== savedContent

  const htmlTarget = useMemo(() => {
    if (!entry || (previewKind !== 'html' && previewKind !== 'markdown')) return undefined
    return htmlPreviewTargetFor(entry, (path) => {
      const api = apiRef.current
      if (!api) return Promise.reject(new Error(t('还没连上服务端，稍后再试')))
      return api.files.mediaUrl(path)
    })
  }, [entry, previewKind])

  useEffect(() => {
    setContent('')
    setSavedContent('')
    setError(null)
    setLoading(false)
    setSaving(false)
    setViewMode('edit')
    setConfirmDiscard(false)
    setSaveDialogOpen(false)
    if (target?.kind !== 'file' || target.entry.isDir || !editable) {
      if (target?.kind === 'file' && !target.entry.isDir) setError(t('这个文件不能用文本方式编辑'))
      return
    }

    let cancelled = false
    const path = target.entry.path
    setLoading(true)
    void (async () => {
      try {
        const result = await files().read(path)
        if (cancelled) return
        if (result.encoding === 'base64') {
          setError(t('这个文件看起来是二进制，不能用文本方式编辑'))
          return
        }
        setContent(result.content)
        setSavedContent(result.content)
        if (result.truncated) setError(t('文件较大，只显示了前 2MB，保存会覆盖掉未显示的部分'))
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, editable])

  const save = async (): Promise<void> => {
    if (target?.kind === 'untitled') {
      if (saving) return
      setSaveDialogOpen(true)
      return
    }
    if (!entry || !editable || !dirty || saving) return
    setSaving(true)
    setError(null)
    const next = content
    try {
      await files().op({ op: 'write', path: entry.path, content: next })
      setSavedContent(next)
      toast.success(t('已保存'))
      onSaved?.(entry.path)
    } catch (err) {
      toast.error(t('保存失败：{reason}', { reason: err instanceof Error ? err.message : String(err) }))
    } finally {
      setSaving(false)
    }
  }

  /** 临时文件另存：不覆盖时先用 `create` 原子占名（冲突由服务端拦），再写正文 */
  const saveUntitled = async (
    dir: string,
    name: string,
    overwrite: boolean
  ): Promise<SaveFileResult> => {
    if (!source) return { ok: false, error: t('当前文件来源不可用') }
    const path = source.join(dir, name)
    let created = false
    try {
      if (!overwrite) {
        if (!source.createFile) return { ok: false, error: t('当前文件来源不支持新建文件') }
        await source.createFile(dir, name)
        created = true
      }
      await files().op({ op: 'write', path, content })
      return { ok: true, path }
    } catch (err) {
      if (created) await source.remove?.(path, 'permanent').catch(() => undefined)
      return { ok: false, error: err instanceof Error ? err.message : String(err) }
    }
  }

  const requestClose = (): void => {
    if (saving || saveDialogOpen) return
    if (dirty) {
      setConfirmDiscard(true)
      return
    }
    onClose()
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      e.stopPropagation()
      void save()
    }
  }

  return (
    <>
      <Dialog open={!!target} onOpenChange={(open) => !open && requestClose()}>
        <DialogContent
          className="flex h-[min(46rem,88dvh)] flex-col gap-3 sm:max-w-5xl"
          onKeyDownCapture={handleKeyDown}
        >
          <DialogHeader>
            <DialogTitle className="flex min-w-0 items-center gap-2">
              <Pencil className="size-4 shrink-0" />
              <span className="truncate">{untitled ? t('新建 {name}', { name: fileName }) : t('编辑 {name}', { name: entry?.name ?? '' })}</span>
              {untitled || dirty ? (
                <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-normal text-amber-600">
                  {t('未保存')}
                </span>
              ) : null}
            </DialogTitle>
            <DialogDescription className="truncate font-mono text-xs">
              {untitled ? t('尚未保存 · 保存时选择保存位置和文件名') : entry?.path}
            </DialogDescription>
          </DialogHeader>

          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md border border-border/60 bg-background">
            {loading ? (
              <div className="flex h-full items-center justify-center">
                <Loader2 className="size-5 animate-spin text-muted-foreground" />
              </div>
            ) : error && !content ? (
              <div className="flex h-full items-center justify-center px-6">
                <p className="max-w-md text-center text-sm text-destructive">{error}</p>
              </div>
            ) : (
              <FileContentView
                fileName={fileName}
                path={htmlTarget?.path ?? entry?.path}
                kind={previewKind}
                viewMode={viewMode}
                content={content}
                mediaUrl={svgUrl}
                htmlSource={htmlTarget?.source}
                wordWrap={wordWrap}
                onWordWrapChange={setWordWrap}
                lineNumbers={lineNumbers}
                onChange={setContent}
                showMonacoHeader={Boolean(monacoHeaderHost)}
                monacoHeaderHost={monacoHeaderHost}
                showLanguageSelector
                showCopyButton
              />
            )}
          </div>

          {error && content ? (
            <p className="shrink-0 text-xs text-amber-600">{error}</p>
          ) : null}

          <div className="flex shrink-0 items-center gap-2">
            <Button data-dialog-dismiss="" variant="ghost" onClick={requestClose} disabled={saving}>
              {t('关闭')}
            </Button>
            {/* 语言 / 格式化 / 复制进入同一排，窄屏只横滚这组；右侧模式切换保持固定。 */}
            <div className="flex min-w-0 flex-1 items-center overflow-x-auto no-scrollbar">
              <div ref={setMonacoHeaderHost} className="ml-auto flex shrink-0 items-center" />
            </div>
            <FileTextActions kind={previewKind} viewMode={viewMode} editable={editable}
              lineNumbers={lineNumbers} wordWrap={wordWrap} saving={saving}
              saveDisabled={loading || !editable || (!dirty && !untitled)} onSave={() => void save()} />
            {dualView && (
              <SegmentedToggle value={viewMode} onChange={setViewMode} options={[
                { value: 'preview', label: t('预览'), icon: <Eye className="size-4" /> },
                { value: 'edit', label: t('编辑源码'), icon: <Pencil className="size-4" /> }
              ]} />
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmDiscard}
        title={t('放弃未保存的修改？')}
        description={t('「{name}」还有未保存的改动，关闭后这些改动会丢失。', { name: fileName })}
        confirmText={t('放弃并关闭')}
        onOpenChange={setConfirmDiscard}
        onConfirm={() => {
          setConfirmDiscard(false)
          onClose()
        }}
      />

      <SaveFileDialog
        open={saveDialogOpen}
        initialDir={initialDir}
        defaultName={untitled?.name ?? t('未命名.txt')}
        source={source}
        onOpenChange={setSaveDialogOpen}
        onSave={saveUntitled}
        onSaved={(path) => {
          toast.success(t('已保存'))
          onSaved?.(path)
          onClose()
        }}
      />
    </>
  )
}
