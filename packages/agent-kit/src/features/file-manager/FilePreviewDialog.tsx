/**
 * 文件预览弹窗：图片 / 视频 / 音频 / PDF / 压缩包 / 文本。
 *
 * ## 文本与 markdown / html 走公共内容组件
 *
 * 文本（源码 / markdown / html）和媒体统一交给 `FileContentView` —— 与工作区文件面板
 * 同一份实现。于是 markdown 在这里是**渲染后**的样子、html 是沙箱 iframe、源码用 Monaco
 * 只读展示，而不是以前那个 `<pre>`。编辑不在这里做：右键「编辑」/ 这里的「编辑」按钮
 * 都打开 `FileEditorDialog`（Monaco 可写 + 保存）。
 *
 * ## 为什么媒体走 blob 而不是直接把 URL 塞进 `<img src>`
 *
 * `/api/files/content` 要鉴权，而 `<img>` / `<video>` **带不了 Authorization 头**：
 * - web 上只能用 `?token=`（token 会进浏览器历史 / 代理日志）；
 * - desktop 压根没有对外的 HTTP 口（服务端在进程内，走 IPC 桥）。
 *
 * 所以统一「带鉴权 fetch → blob → objectURL」（与工作区文件的 `fetchWorkspaceMedia` 同一条路），
 * 代价是整块进内存 —— 因此视频只适合中短视频，几个 G 的电影请下载后本机看。
 *
 * ## Office 不预览
 *
 * docx / xlsx / pptx 要做服务端转码（LibreOffice 那一套，镜像会胖一大圈），第一版不做：
 * 这类文件提示回列表下载后用本机应用打开，预览区不重复放列表已有的下载入口。
 */
import type { PluginFileOpenerView } from '@fizz/contracts/agent-api'
import { useEffect, useMemo, useRef, useState } from 'react'
import { FileArchive, Loader2, Pencil } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@fizz/ui/dialog'
import type { FmArchiveEntry } from '@fizz/contracts/agent-api'
import type { BrowserEntry, BrowserPreviewSource } from '@fizz/agent-kit/features/file-browser/browser-types'
import { useAppContext } from '@fizz/agent-kit/shared/hooks/use-app-context'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import {
  setWordWrap,
  useLineNumbers,
  useWordWrap
} from '@fizz/agent-kit/shared/lib/editor-view-prefs'
import { findFilePreview, useFileOpeners } from '@fizz/agent-kit/shared/lib/file-openers'
import { previewKindOf } from '@fizz/agent-kit/shared/lib/preview'
import { FileContentView } from '@fizz/agent-kit/features/files/FileContentView'
import {
  canEditText,
  formatSize,
  kindOf
} from '@fizz/agent-kit/features/file-browser/file-kind'
import { htmlPreviewTargetFor } from '@fizz/agent-kit/features/file-manager/fm-html-preview'

export function FilePreviewDialog({
  selectedOpener,
  entry,
  source,
  onClose,
  onEdit
}: {
  selectedOpener?: PluginFileOpenerView
  entry: BrowserEntry | null
  /** 缺省使用本地文件 API；远端传独立数据源，绝不把远端路径交给本地 API。 */
  source?: BrowserPreviewSource
  onClose: () => void
  /** 打开「编辑」（没有可编辑文本时不传 / 不显示按钮） */
  onEdit?: (entry: BrowserEntry) => void
}): React.JSX.Element {
  const { app } = useAppContext()
  const t = useT()
  /** api 的最新值（不进依赖数组，见 use-file-browser 文件头） */
  const apiRef = useRef(app.api)
  apiRef.current = app.api

  /** 取文件管理接口（未连接服务端时抛一句人能读懂的话） */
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
  const fileOpeners = useFileOpeners()
  const pluginPreview = entry ? findFilePreview(entry.name, fileOpeners.filter(o => o.preview), selectedOpener) : undefined
  const isMedia = !!pluginPreview || kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'pdf'
  const lineNumbers = useLineNumbers()
  const wordWrap = useWordWrap()

  const [mediaUrl, setMediaUrl] = useState<string | null>(null)
  const [text, setText] = useState<string | null>(null)
  const [archive, setArchive] = useState<FmArchiveEntry[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** HTML 相对资源也绑定这一份读取生命周期，切文件后旧回调不能借用新 signal。 */
  const [contentSignal, setContentSignal] = useState<AbortSignal | null>(null)

  /** HTML 预览的相对资源解析源（绝对路径 → 当前文件所在目录） */
  const htmlTarget = useMemo(() => {
    if (!entry || previewKind !== 'html') return undefined
    return htmlPreviewTargetFor(entry, (path) => {
      if (source) {
        return source.mediaUrl(path, contentSignal ?? AbortSignal.abort())
      }
      const api = apiRef.current
      if (!api) return Promise.reject(new Error('还没连上服务端，稍后再试'))
      return api.files.mediaUrl(path)
    })
  }, [entry, previewKind, source, contentSignal])

  // 换文件 / 关闭：把上一份状态清干净（objectURL 必须 revoke，否则每看一张图漏一份内存）
  useEffect(() => {
    setMediaUrl(null)
    setText(null)
    setArchive(null)
    setError(null)
    setLoading(false)
    setContentSignal(null)
    if (!entry || entry.isDir) return

    let revoked: string | null = null
    let cancelled = false
    const controller = new AbortController()
    setContentSignal(controller.signal)
    const path = entry.path

    void (async () => {
      setLoading(true)
      try {
        if (isMedia) {
          const url = source
            ? await source.mediaUrl(path, controller.signal, entry.size)
            : await files().mediaUrl(path)
          if (cancelled) {
            URL.revokeObjectURL(url)
            return
          }
          revoked = url
          setMediaUrl(url)
          return
        }
        if (kind === 'archive') {
          if (source && !source.archive) return
          const result = await (source ? source.archive!(path) : files().archive(path))
          if (!cancelled) setArchive(result.entries)
          return
        }
        if (editable) {
          const result = await (source ? source.read(path, controller.signal) : files().read(path))
          if (cancelled) return
          if (result.encoding === 'base64') {
            setError('这个文件看起来是二进制，不能用文本方式预览')
            return
          }
          setText(result.content)
          if (result.truncated) setError('文件较大，只显示了前 2MB')
          return
        }
        // 其余类型：没有内建预览，下面给「下载」的出口
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
      controller.abort()
      if (revoked) URL.revokeObjectURL(revoked)
    }
  }, [entry, kind, isMedia, editable, source])

  const hasContent = text !== null || mediaUrl !== null || archive !== null

  return (
    <Dialog open={!!entry} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="flex h-[min(46rem,88dvh)] flex-col gap-3 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="truncate">{entry?.name}</DialogTitle>
          <DialogDescription className="truncate font-mono text-xs">
            {entry?.path} · {entry?.isDir ? '文件夹' : formatSize(entry?.size ?? 0)}
          </DialogDescription>
        </DialogHeader>

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-md bg-secondary/40">
          {loading ? (
            <div className="flex h-full items-center justify-center">
              <Loader2 className="size-5 animate-spin text-muted-foreground" />
            </div>
          ) : error && !hasContent ? (
            <div className="flex h-full items-center justify-center px-6">
              <p className="text-center text-sm text-destructive">{error}</p>
            </div>
          ) : kind === 'pdf' && mediaUrl && !pluginPreview ? (
            <iframe src={mediaUrl} title={entry?.name ?? 'PDF'} allow="fullscreen *" allowFullScreen className="h-full w-full" />
          ) : archive ? (
            <div className="h-full w-full overflow-auto p-2">
              <div className="mb-2 flex items-center gap-2 px-1 text-xs text-muted-foreground">
                <FileArchive className="size-3.5" />
                共 {archive.length} 项（名称 / 解压后大小）
              </div>
              <ul className="space-y-0.5 font-mono text-xs">
                {archive.map((item) => (
                  <li key={item.name} className="flex items-center gap-3 px-1 py-0.5">
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {item.isDir ? '-' : formatSize(item.size)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ) : hasContent ? (
            <FileContentView
              selectedOpener={pluginPreview}
              fileName={entry?.name ?? ''}
              path={htmlTarget?.path ?? entry?.path}
              kind={previewKind}
              viewMode="preview"
              content={text ?? ''}
              mediaUrl={mediaUrl}
              htmlSource={htmlTarget?.source}
              wordWrap={wordWrap}
              onWordWrapChange={setWordWrap}
              lineNumbers={lineNumbers}
              readOnly
            />
          ) : (
            <div className="flex h-full items-center justify-center px-6 py-10 text-center text-sm text-muted-foreground">
              <div>
                这类文件没有内建预览。
                <br />
                {t('请返回文件列表下载后用本机应用打开。')}
              </div>
            </div>
          )}
        </div>

        {error && hasContent ? (
          <p className="shrink-0 text-xs text-amber-600">{error}</p>
        ) : null}

        <DialogFooter className="shrink-0">
          {editable && entry && onEdit ? (
            <Button variant="outline" onClick={() => onEdit(entry)}>
              <Pencil className="size-4" />
              编辑
            </Button>
          ) : null}
          <Button data-dialog-dismiss="" variant="ghost" onClick={onClose}>
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
