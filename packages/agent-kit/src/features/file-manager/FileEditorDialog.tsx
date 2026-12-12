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
import { Eye, Loader2, Pencil, Save } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import type { BrowserEntry } from '@fizz/agent-kit/features/file-browser/browser-types'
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

export function FileEditorDialog({
  entry,
  onClose,
  onSaved
}: {
  entry: BrowserEntry | null
  onClose: () => void
  /** 保存成功后通知外面刷新目录 */
  onSaved?: () => void
}): React.JSX.Element {
  const { app } = useAppContext()
  const apiRef = useRef(app.api)
  apiRef.current = app.api

  const files = () => {
    const api = apiRef.current
    if (!api) throw new Error('还没连上服务端，稍后再试')
    return api.files
  }

  const kind = useMemo(() => (entry ? kindOf(entry.name, entry.isDir) : 'other'), [entry])
  const previewKind = useMemo(() => (entry ? previewKindOf(entry.name) : null), [entry])
  const editable = useMemo(
    () => (entry ? canEditText(entry.name, kind) : false),
    [entry, kind]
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
    if (!entry || previewKind !== 'html') return undefined
    return htmlPreviewTargetFor(entry, (path) => {
      const api = apiRef.current
      if (!api) return Promise.reject(new Error('还没连上服务端，稍后再试'))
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
    if (!entry || entry.isDir || !editable) {
      if (entry && !entry.isDir) setError('这个文件不能用文本方式编辑')
      return
    }

    let cancelled = false
    const path = entry.path
    setLoading(true)
    void (async () => {
      try {
        const result = await files().read(path)
        if (cancelled) return
        if (result.encoding === 'base64') {
          setError('这个文件看起来是二进制，不能用文本方式编辑')
          return
        }
        setContent(result.content)
        setSavedContent(result.content)
        if (result.truncated) setError('文件较大，只显示了前 2MB，保存会覆盖掉未显示的部分')
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [entry, editable])

  const save = async (): Promise<void> => {
    if (!entry || !dirty || saving) return
    setSaving(true)
    setError(null)
    const next = content
    try {
      await files().op({ op: 'write', path: entry.path, content: next })
      setSavedContent(next)
      toast.success('已保存')
      onSaved?.()
    } catch (err) {
      toast.error('保存失败：' + (err instanceof Error ? err.message : String(err)))
    } finally {
      setSaving(false)
    }
  }

  const requestClose = (): void => {
    if (saving) return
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
      <Dialog open={!!entry} onOpenChange={(open) => !open && requestClose()}>
        <DialogContent
          className="flex h-[min(46rem,88dvh)] flex-col gap-3 sm:max-w-5xl"
          onKeyDownCapture={handleKeyDown}
        >
          <DialogHeader>
            <DialogTitle className="flex min-w-0 items-center gap-2">
              <Pencil className="size-4 shrink-0" />
              <span className="truncate">编辑 {entry?.name}</span>
              {dirty ? (
                <span className="shrink-0 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-normal text-amber-600">
                  未保存
                </span>
              ) : null}
            </DialogTitle>
            <DialogDescription className="truncate font-mono text-xs">
              {entry?.path}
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
                fileName={entry?.name ?? ''}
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
                showMonacoHeader={viewMode === 'edit'}
                showLanguageSelector
                showCopyButton
              />
            )}
          </div>

          {error && content ? (
            <p className="shrink-0 text-xs text-amber-600">{error}</p>
          ) : null}

          <div className="flex shrink-0 items-center justify-between gap-2">
            {dualView ? (
              <div className="flex items-center gap-0.5 rounded border border-border/70 p-0.5">
                <Button
                  size="sm"
                  variant={viewMode === 'preview' ? 'secondary' : 'ghost'}
                  className="h-6 gap-1 px-2 text-xs"
                  aria-pressed={viewMode === 'preview'}
                  onClick={() => setViewMode('preview')}
                >
                  <Eye className="size-3.5" />
                  预览
                </Button>
                <Button
                  size="sm"
                  variant={viewMode === 'edit' ? 'secondary' : 'ghost'}
                  className="h-6 gap-1 px-2 text-xs"
                  aria-pressed={viewMode === 'edit'}
                  onClick={() => setViewMode('edit')}
                >
                  <Pencil className="size-3.5" />
                  源码
                </Button>
              </div>
            ) : (
              <span />
            )}
            <div className="flex items-center gap-2">
              <Button data-dialog-dismiss="" variant="ghost" onClick={requestClose} disabled={saving}>
                关闭
              </Button>
              <Button onClick={() => void save()} disabled={!dirty || saving || loading}>
                {saving ? <Loader2 className="size-4 animate-spin" /> : <Save className="size-4" />}
                保存
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirmDiscard}
        title="放弃未保存的修改？"
        description={`「${entry?.name ?? ''}」还有未保存的改动，关闭后这些改动会丢失。`}
        confirmText="放弃并关闭"
        onOpenChange={setConfirmDiscard}
        onConfirm={() => {
          setConfirmDiscard(false)
          onClose()
        }}
      />
    </>
  )
}
