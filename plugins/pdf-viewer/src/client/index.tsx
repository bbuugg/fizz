/**
 * PDF 预览 —— 插件前端半（PDF.js canvas 渲染，不依赖浏览器内置 PDF 阅读器）。
 *
 * 入口有两条路：
 * 1. `plugin.json` 的 `fileOpeners`：用户在工作区打开 `.pdf`（文件树 / @点名 / 工具卡文件名等），
 *    宿主在原文件预览区渲染 `pdf-viewer`，传 `ctx.params = { path, fileUrl }`（URL 归宿主管理）；
 * 2. 用户从「插件」列表手动点开：没有 `params.path`，给空态页，可直接 `pickFiles` 选本机 PDF 预览。
 *
 * 文件内容用 `ctx.fetchWorkspaceFileUrl(path, workspaceId)` 拉成带鉴权的 blob URL，再读出字节
 * 交给 `pdfjs-dist`（打包进本插件单文件 bundle）在 `<canvas>` 上分页渲染：
 * - worker 源码、CMap（CJK 等字符映射）与标准字体全部内联（见 `pdf-assets-plugin.mjs`），
 *   运行时不需要任何外部资源 URL，也不依赖 Edge/Electron 是否启用内置 PDF 查看器；
 * - 支持单页 / 纵向连续阅读、上一页 / 下一页 / 页码跳转、缩放、适应宽度、重新读取与下载。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  FolderOpen,
  Loader2,
  Maximize2,
  RefreshCw,
  ZoomIn,
  ZoomOut
} from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs'
import type {
  PDFDocumentLoadingTask,
  PDFDocumentProxy
} from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerCode from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?raw'
import { cmaps, standardFonts } from 'virtual:pdfjs-assets'
import type { PluginClientRenderContext } from '@fizz/agent-kit/features/plugins/plugin-client'
import { messages } from '../locales'
import { PdfPage } from './PdfPage'
import { pageAtOffset } from './page-layout'

/** 前端 bundle 导出词典：宿主据此按 pluginId 注入 `ctx.i18n` */
export { messages }

const ZOOM_MIN = 0.4
const ZOOM_MAX = 4
const ZOOM_STEP = 0.25
/** 画布左右留白（px）：适应宽度时从容器宽度里扣掉 */
const CANVAS_PADDING = 24

/** 把内联的 worker 源码变成 blob URL（同一插件模块只建一次；每个文档各开一个 worker） */
let workerBlobUrl: string | null = null

function ensureWorkerSrc(): void {
  if (workerBlobUrl) return
  workerBlobUrl = URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' }))
  GlobalWorkerOptions.workerSrc = workerBlobUrl
}

/** 插件卸载 / 换版本时回收 worker blob URL */
export function dispose(): void {
  if (workerBlobUrl) {
    URL.revokeObjectURL(workerBlobUrl)
    workerBlobUrl = null
  }
}

function basenameOf(path: string): string {
  return path.split(/[\\/]/).pop() || path
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function decodeBase64(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

const cMapCache = new Map<string, Uint8Array>()
const fontCache = new Map<string, Uint8Array>()

function cachedAsset(
  map: Record<string, string>,
  cache: Map<string, Uint8Array>,
  name: string
): Uint8Array | null {
  const hit = cache.get(name)
  if (hit) return hit
  const raw = map[name]
  if (!raw) return null
  const bytes = decodeBase64(raw)
  cache.set(name, bytes)
  return bytes
}

/**
 * 自定义 CMap / 标准字体工厂：从内联资源表取字节。
 * PDF.js 4.10 在**主线程**调用这两个工厂（worker 发 FetchBuiltInCMap / FetchStandardFontData
 * 消息回来），所以工厂实例不需要可结构化克隆。
 */
class InlineCMapReaderFactory {
  async fetch({
    name
  }: {
    name: string
  }): Promise<{ cMapData: Uint8Array; isCompressed: boolean }> {
    const bytes = cachedAsset(cmaps, cMapCache, name)
    if (!bytes) throw new Error(`Missing CMap: ${name}`)
    return { cMapData: bytes, isCompressed: true }
  }
}

class InlineStandardFontDataFactory {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const bytes = cachedAsset(standardFonts, fontCache, filename)
    if (!bytes) throw new Error(`Missing standard font: ${filename}`)
    return bytes
  }
}

function PdfViewerSurface(ctx: PluginClientRenderContext) {
  /** 插件自己的命名空间词典（不查宿主字典）：中文为源、缺英文回落中文 */
  const tr = ctx.i18n.t
  const { fetchWorkspaceFileUrl, setTitle, saveFile, pickFiles, notify } = ctx
  const params = ctx.params ?? {}
  const path = typeof params.path === 'string' ? params.path : ''
  // 嵌入模式只使用宿主读取的 blob，绝不把文件管理器 / SFTP 的绝对路径发给工作区 API。
  const fileUrl = typeof params.fileUrl === 'string' && params.fileUrl.startsWith('blob:') ? params.fileUrl : null
  const workspaceId =
    typeof params.workspaceId === 'string' && params.workspaceId ? params.workspaceId : undefined

  /** 工作区文件拉到的 blob URL（清理时负责 revoke） */
  const [wsUrl, setWsUrl] = useState<string | null>(null)
  /** 用户手动选的本机 PDF（覆盖当前展示；离开或替换时 revoke） */
  const [localDoc, setLocalDoc] = useState<{ name: string; url: string } | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [saving, setSaving] = useState(false)

  /** PDF.js 文档与渲染状态 */
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null)
  const [numPages, setNumPages] = useState(0)
  const [pageNo, setPageNo] = useState(1)
  const [pageDraft, setPageDraft] = useState('1')
  const [zoom, setZoom] = useState<number | 'fit'>('fit')
  const [fitPercent, setFitPercent] = useState(100)
  const [docLoading, setDocLoading] = useState(false)
  const [docFailed, setDocFailed] = useState(false)
  const [continuous, setContinuous] = useState(false)
  const [containerWidth, setContainerWidth] = useState(0)

  const pagesRef = useRef<HTMLDivElement | null>(null)
  const pendingPageRef = useRef<number | null>(null)
  const scrollFrameRef = useRef<number | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const effectiveScaleRef = useRef(1)
  const pageNoRef = useRef(pageNo)
  useEffect(() => { pageNoRef.current = pageNo }, [pageNo])

  useEffect(() => {
    if (fileUrl || !path) {
      setWsUrl(null)
      setLoading(false)
      return
    }
    let cancelled = false
    let created: string | null = null
    setLoading(true)
    setLoadFailed(false)
    void (async () => {
      try {
        const url = await fetchWorkspaceFileUrl(path, workspaceId)
        created = url
        if (cancelled) {
          URL.revokeObjectURL(url)
          return
        }
        setWsUrl(url)
        setLoading(false)
      } catch (err) {
        if (cancelled) return
        setWsUrl(null)
        setLoadFailed(true)
        notify.error(err instanceof Error ? err.message : String(err))
        setLoading(false)
      }
    })()
    return () => {
      cancelled = true
      if (created) URL.revokeObjectURL(created)
    }
  }, [fetchWorkspaceFileUrl, path, workspaceId, reloadNonce, fileUrl])

  // 本地文件 object URL 的回收：替换或组件卸载时释放上一份
  useEffect(() => {
    return () => {
      if (localDoc) URL.revokeObjectURL(localDoc.url)
    }
  }, [localDoc])

  const activeUrl = localDoc ? localDoc.url : fileUrl ?? wsUrl
  const activeName = localDoc ? localDoc.name : path ? basenameOf(path) : ''
  const fileName = activeName || 'PDF'

  useEffect(() => {
    if (activeName) setTitle(activeName)
  }, [activeName, setTitle])

  /** 加载 PDF 文档：读 blob 字节 → PDF.js getDocument（worker / 字体 / CMap 全部内联） */
  useEffect(() => {
    if (!activeUrl) {
      setPdf(null)
      setNumPages(0)
      setDocFailed(false)
      setDocLoading(false)
      return
    }
    let cancelled = false
    let loadingTask: PDFDocumentLoadingTask | null = null
    let loadedDoc: PDFDocumentProxy | null = null
    setPdf(null)
    setNumPages(0)
    setPageNo(1)
    pendingPageRef.current = null
    setDocFailed(false)
    setDocLoading(true)
    setZoom('fit')
    ensureWorkerSrc()
    void (async () => {
      try {
        const res = await fetch(activeUrl)
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const data = new Uint8Array(await res.arrayBuffer())
        if (cancelled) return
        const init = {
          data,
          CMapReaderFactory: InlineCMapReaderFactory,
          StandardFontDataFactory: InlineStandardFontDataFactory
        } as unknown as Parameters<typeof getDocument>[0]
        loadingTask = getDocument(init)
        const doc = await loadingTask.promise
        if (cancelled) {
          void doc.destroy()
          return
        }
        loadedDoc = doc
        setPdf(doc)
        setNumPages(doc.numPages)
        setDocLoading(false)
      } catch (err) {
        if (cancelled) return
        setDocFailed(true)
        notify.error(err instanceof Error ? err.message : String(err))
        setDocLoading(false)
      }
    })()
    return () => {
      cancelled = true
      if (loadedDoc) void loadedDoc.destroy()
      else if (loadingTask) void loadingTask.destroy()
    }
  }, [activeUrl, reloadNonce])

  /** 记录画布容器宽度（适应宽度 & 窗口缩放时重排） */
  useEffect(() => {
    const el = viewportRef.current
    if (!el) return
    let previousWidth = el.clientWidth
    const update = (): void => {
      const width = el.clientWidth
      if (width !== previousWidth) pendingPageRef.current = pageNoRef.current
      previousWidth = width
      setContainerWidth(width)
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [activeUrl])

  const renderError = useCallback((err: unknown) => {
    setDocFailed(true)
    notify.error(err instanceof Error ? err.message : String(err))
  }, [notify])

  const updateCurrentPage = useCallback(() => {
    const root = viewportRef.current
    const pages = pagesRef.current
    if (!root || !pages || !pdf) return
    const current = continuous
      ? pageAtOffset(pages.children.length, (i) => (pages.children[i] as HTMLElement).offsetTop, root.scrollTop + 24)
      : pageNoRef.current
    if (continuous) setPageNo(current)
    const baseWidth = Number((pages.querySelector(`[data-page="${current}"]`) as HTMLElement | null)?.dataset.pageWidth) || 612
    const scale = zoom === 'fit' ? Math.max(0.1, (containerWidth - CANVAS_PADDING) / baseWidth) : zoom
    effectiveScaleRef.current = scale
    setFitPercent(Math.round(scale * 100))
  }, [continuous, pdf, zoom, containerWidth])

  const queueScrollUpdate = useCallback(() => {
    if (scrollFrameRef.current !== null) return
    scrollFrameRef.current = requestAnimationFrame(() => {
      scrollFrameRef.current = null
      updateCurrentPage()
    })
  }, [updateCurrentPage])

  const goToPage = useCallback((next: number) => {
    pageNoRef.current = next
    setPageNo(next)
    if (continuous) {
      const el = pagesRef.current?.querySelector(`[data-page="${next}"]`) as HTMLElement | null
      if (el && viewportRef.current) viewportRef.current.scrollTop = Math.max(0, el.offsetTop - 12)
    } else if (viewportRef.current) viewportRef.current.scrollTop = 0
  }, [continuous])

  // 切换模式与缩放后定位当前页；普通滚动更新页码不反向触发跳转。
  useEffect(() => {
    if (!pdf) return
    if (pendingPageRef.current !== null) {
      goToPage(pendingPageRef.current)
      pendingPageRef.current = null
    }
    updateCurrentPage()
  }, [continuous, zoom, containerWidth, pdf, goToPage, updateCurrentPage])

  const observedSinglePage = continuous ? 0 : pageNo
  useEffect(() => {
    const pages = pagesRef.current
    if (!pages) return
    queueScrollUpdate()
    const observer = new ResizeObserver(queueScrollUpdate)
    for (const el of pages.children) observer.observe(el)
    return () => observer.disconnect()
  }, [pdf, continuous, observedSinglePage, queueScrollUpdate])

  useEffect(() => () => {
    if (scrollFrameRef.current !== null) cancelAnimationFrame(scrollFrameRef.current)
  }, [])

  // 页码输入框跟随当前页（翻页后重置草稿）
  useEffect(() => {
    setPageDraft(String(pageNo))
  }, [pageNo])

  const commitPageDraft = useCallback(() => {
    const parsed = Number.parseInt(pageDraft, 10)
    if (!Number.isFinite(parsed)) {
      setPageDraft(String(pageNo))
      return
    }
    const next = clamp(parsed, 1, Math.max(1, numPages))
    goToPage(next)
    setPageDraft(String(next))
  }, [pageDraft, numPages, pageNo, goToPage])

  const zoomIn = useCallback(() => {
    pendingPageRef.current = pageNoRef.current
    setZoom(
      clamp(Math.round((effectiveScaleRef.current + ZOOM_STEP) * 100) / 100, ZOOM_MIN, ZOOM_MAX)
    )
  }, [])
  const zoomOut = useCallback(() => {
    pendingPageRef.current = pageNoRef.current
    setZoom(
      clamp(Math.round((effectiveScaleRef.current - ZOOM_STEP) * 100) / 100, ZOOM_MIN, ZOOM_MAX)
    )
  }, [])

  const pickLocal = useCallback(async () => {
    try {
      const files = await pickFiles()
      const file = files.find((f) => f.name.toLowerCase().endsWith('.pdf'))
      if (!file) {
        if (files.length > 0) notify.warning(tr('empty.pickNonPdfWarning'))
        return
      }
      // 复制一份独立 Uint8Array，确保底层是标准 ArrayBuffer（满足 BlobPart 类型）
      const bytes = new Uint8Array(file.data.byteLength)
      bytes.set(file.data)
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      setLoadFailed(false)
      setLocalDoc({ name: file.name, url })
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    }
  }, [pickFiles, notify, tr])

  const download = useCallback(async () => {
    if (!activeUrl || saving) return
    setSaving(true)
    try {
      const res = await fetch(activeUrl)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const buf = new Uint8Array(await res.arrayBuffer())
      await saveFile(fileName, buf)
    } catch (err) {
      notify.error(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }, [activeUrl, saving, fileName, saveFile, notify])

  const failed = loadFailed || docFailed
  const showEmpty = !activeUrl && !loading
  const zoomText = zoom === 'fit' ? `${fitPercent}%` : `${Math.round(zoom * 100)}%`

  if (showEmpty) {
    return (
      <div className="flex h-full min-h-0 flex-col items-center justify-center gap-3 p-6 text-center">
        <FileText className="size-8 text-muted-foreground" />
        <p className="text-sm font-medium text-foreground">
          {failed ? tr('error.title') : tr('empty.title')}
        </p>
        {!failed && <p className="max-w-md text-xs break-all text-muted-foreground">{tr('empty.hint')}</p>}
        <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
          {failed && path ? (
            <Button size="sm" variant="outline" onClick={() => setReloadNonce((n) => n + 1)}>
              <RefreshCw className="size-3.5" />
              {tr('action.retry')}
            </Button>
          ) : null}
          <Button size="sm" variant="outline" onClick={() => void pickLocal()}>
            <FolderOpen className="size-3.5" />
            {tr('action.pickLocal')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border px-3 py-1.5">
        <div className="flex min-w-0 items-center gap-2" title={path || fileName}>
          <FileText className="size-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-sm text-foreground">{fileName}</span>
          {localDoc && path ? (
            <Button size="sm" variant="ghost" onClick={() => setLocalDoc(null)}>
              {tr('action.backToWorkspace')}
            </Button>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {pdf && numPages > 0 ? (
            <>
              <Button
                size="sm"
                variant={continuous ? 'secondary' : 'outline'}
                aria-pressed={continuous}
                title={tr('toolbar.switchMode')}
                onClick={() => {
                  pendingPageRef.current = pageNo
                  setContinuous((value) => !value)
                }}
              >
                {continuous ? tr('toolbar.continuous') : tr('toolbar.single')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                title={tr('toolbar.prev')}
                disabled={pageNo <= 1}
                onClick={() => goToPage(Math.max(1, pageNo - 1))}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <Input
                variant="muted"
                inputMode="numeric"
                aria-label={tr('toolbar.pageInput')}
                className="h-7 w-14 px-1 text-center text-xs tabular-nums"
                value={pageDraft}
                onChange={(event) => setPageDraft(event.target.value)}
                onBlur={commitPageDraft}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') commitPageDraft()
                }}
              />
              <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                / {numPages}
              </span>
              <Button
                size="sm"
                variant="outline"
                title={tr('toolbar.next')}
                disabled={pageNo >= numPages}
                onClick={() => goToPage(Math.min(numPages, pageNo + 1))}
              >
                <ChevronRight className="size-3.5" />
              </Button>
              <Button size="sm" variant="outline" title={tr('toolbar.zoomOut')} onClick={zoomOut}>
                <ZoomOut className="size-3.5" />
              </Button>
              <span className="min-w-10 text-center text-xs text-muted-foreground tabular-nums">
                {zoomText}
              </span>
              <Button size="sm" variant="outline" title={tr('toolbar.zoomIn')} onClick={zoomIn}>
                <ZoomIn className="size-3.5" />
              </Button>
              <Button
                size="sm"
                variant={zoom === 'fit' ? 'secondary' : 'outline'}
                title={tr('toolbar.fitWidth')}
                onClick={() => {
                  pendingPageRef.current = pageNo
                  setZoom('fit')
                }}
              >
                <Maximize2 className="size-3.5" />
              </Button>
            </>
          ) : null}
          {path && !localDoc ? (
            <Button
              size="sm"
              variant="outline"
              title={tr('action.reloadTitle')}
              disabled={loading}
              onClick={() => setReloadNonce((n) => n + 1)}
            >
              <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} />
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="outline"
            title={tr('action.downloadTitle')}
            disabled={!activeUrl || saving}
            onClick={() => void download()}
          >
            <Download className="size-3.5" />
          </Button>
        </div>
      </div>
      <div ref={viewportRef} onScroll={queueScrollUpdate} tabIndex={0} aria-label={tr('toolbar.document')} className="relative min-h-0 flex-1 overflow-auto bg-muted">
        {failed ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
            <FileText className="size-7 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">{tr('error.title')}</p>
            <Button size="sm" variant="outline" onClick={() => setReloadNonce((n) => n + 1)}>
              <RefreshCw className="size-3.5" />
              {tr('action.retry')}
            </Button>
          </div>
        ) : (
          <div ref={pagesRef} className="flex min-h-full w-max min-w-full flex-col gap-3 p-3">
            {pdf && (continuous ? Array.from({ length: numPages }, (_, i) => i + 1) : [pageNo]).map((n) => (
              <PdfPage key={`${reloadNonce}:${n}`} pdf={pdf} pageNo={n} width={containerWidth}
                zoom={zoom} continuous={continuous} root={viewportRef}
                label={`${tr('toolbar.pageInput')} ${n}`} onError={renderError} onMeasure={queueScrollUpdate} />
            ))}
          </div>
        )}
        {docLoading || loading ? (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-background/70 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            {tr('status.loading')}
          </div>
        ) : null}
      </div>
    </div>
  )
}

export function render(surfaceId: string, ctx: PluginClientRenderContext) {
  if (surfaceId === 'pdf-viewer') return <PdfViewerSurface {...ctx} />
  return null
}
