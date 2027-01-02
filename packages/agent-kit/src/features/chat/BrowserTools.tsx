import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { NumberField } from '@fizz/ui/number-field'
import { Popover, PopoverContent, PopoverTrigger } from '@fizz/ui/popover'
import { Progress } from '@fizz/ui/progress'
import { Slider } from '@fizz/ui/slider'
import { Download, File as FileIcon, Folder, FolderDown, FolderOpen, Monitor, RotateCw, Smartphone, Upload, X } from 'lucide-react'
import { IconAction } from './BrowserToolbar'
import { fileToBase64 } from '@fizz/agent-client'
import { BROWSER_UPLOAD_MAX_BYTES, type BrowserDisplay, type BrowserDownload, type BrowserLog, type BrowserSessionState } from '@fizz/workspace/browser-types'
import type { AgentFsEntry } from '@fizz/workspace/message-types'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { ResizeGrip } from '@fizz/agent-kit/shared/components/ResizeGrip'
import { useDragResize } from '@fizz/agent-kit/shared/components/ResizeHandle'
import { saveBlob } from './browser-utils'
import type { RequestBrowser } from './use-browser-session'
import { uploadBrowserFile } from './browser-upload'
import { downloadBrowserFile } from './browser-download'
import { BrowserNetwork } from './BrowserNetwork'
import { browserDisplayPatch } from './browser-display'

const presets = [
  ['iPhone SE', 375, 667, 2],
  ['iPhone 14', 390, 844, 2],
  ['Pro Max', 430, 932, 3],
  ['Android', 360, 800, 2],
  ['iPad', 768, 1024, 2],
  ['PC', 1280, 800, 1],
  ['Laptop', 1366, 768, 1],
  ['Full HD', 1920, 1080, 1]
] as const

export function DisplayTools({ display, request, onApplied }: { display: BrowserDisplay; request: RequestBrowser; onApplied?: () => void }) {
  const tr = useT()
  const [draft, set] = useState<Partial<BrowserDisplay>>({})
  const [applying, setApplying] = useState(false)
  const d = { ...display, ...draft }
  const change = (patch: Partial<BrowserDisplay>) => set(previous => ({ ...previous, ...patch }))
  const invalid = d.width * d.height * d.dpr * d.dpr > 10000000
  const fields = [
    ['width', tr('宽度'), 240, 2560], ['height', tr('高度'), 240, 2560],
    ['dpr', 'DPR', 1, 3], ['quality', tr('画质'), 30, 95],
    ['fps', 'FPS', 1, 30], ['idleMinutes', tr('休眠分钟（0 关闭）'), 0, 240]
  ] as const
  return (
    <form
      className="space-y-3 p-3 text-xs"
      onSubmit={(e) => {
        e.preventDefault()
        if (applying || invalid) return
        const patch = browserDisplayPatch(display, draft)
        if (!Object.keys(patch).length) { onApplied?.(); return }
        setApplying(true)
        void request({ op: 'display', display: patch }).then(result => {
          if (!result.display) return
          set({})
          onApplied?.()
        }).finally(() => setApplying(false))
      }}
    >
      <fieldset disabled={applying} className="min-w-0 space-y-3">
      <div className="flex flex-wrap gap-1" role="group" aria-label={tr('预设')}>
        {presets.map(([name, width, height, dpr]) => (
          <Button
            key={name}
            type="button"
            size="xs"
            variant="outline"
            aria-pressed={d.width === width && d.height === height}
            className="h-7 aria-pressed:bg-primary/10 aria-pressed:text-primary"
            onClick={() =>
              change({
                width,
                height,
                dpr,
                mode: width < 1000 ? 'mobile' : 'desktop',
                touch: width < 1000
              })
            }
          >
            {name}
          </Button>
        ))}
      </div>
      <div className="grid grid-cols-2 items-end gap-2 @sm:grid-cols-3 @3xl:grid-cols-6">
        {fields.map(([key, label, min, max]) => (
          <div key={key} className="min-w-0 space-y-1">
            <span className="text-muted-foreground">{label}</span>
            <NumberField
              variant="muted"
              aria-label={label}
              required={key !== 'idleMinutes'}
              min={min}
              max={max}
              value={d[key]}
              onValueChange={(value) => change({ [key]: value ?? min })}
            />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <span className="text-muted-foreground">{tr('拖动调整宽度')}</span>
        <Slider
          className="min-w-0 flex-1"
          thumbProps={{ 'aria-label': tr('拖动调整宽度') }}
          value={[d.width]}
          min={240}
          max={2560}
          onValueChange={([width]) => change({ width })}
        />
        <IconAction title={tr('旋转')} onClick={() => change({ width: d.height, height: d.width })}>
          <RotateCw />
        </IconAction>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={invalid}>
          {tr('应用')}
        </Button>
      </div>
      {invalid && <p role="alert" className="text-destructive">{tr('请降低尺寸或 DPR（上限 1000 万像素）')}</p>}
      </fieldset>
    </form>
  )
}

export function DisplayMenu({
  display,
  request,
  disabled,
  onOpen
}: {
  display: BrowserDisplay
  request: RequestBrowser
  disabled?: boolean
  onOpen?: () => void
}) {
  const tr = useT()
  const [open, setOpen] = useState(false)
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        if (next) onOpen?.()
      }}
    >
      <PopoverTrigger asChild>
        <Button size="xs" variant="ghost" className="h-7 tabular-nums" disabled={disabled}>
          {display.mode === 'mobile' ? <Smartphone className="size-3.5" /> : <Monitor className="size-3.5" />}
          {display.width} × {display.height}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="start" className="w-80 gap-0 p-0">
        {open && !disabled && (
          <DisplayTools
            display={display}
            request={request}
            onApplied={() => setOpen(false)}
          />
        )}
      </PopoverContent>
    </Popover>
  )
}

export function BrowserFiles({
  state,
  workspaceId,
  request
}: {
  state: BrowserSessionState
  workspaceId?: string
  request: RequestBrowser
}) {
  const tr = useT()
  const api = useAgentStore.getState().getApi()
  const [entries, setEntries] = useState<AgentFsEntry[]>([])
  const [folder, setFolder] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ name: string; sent: number; total: number } | null>(null)
  const [downloading, setDownloading] = useState<{ name: string; received: number; total: number } | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const busyRef = useRef(false)
  const downloadingRef = useRef(false)
  const uploadId = state.uploadId
  const maxMiB = Math.round(BROWSER_UPLOAD_MAX_BYTES / 1024 / 1024)
  async function job(run: () => Promise<void>) {
    if (busyRef.current || downloadingRef.current) return
    busyRef.current = true
    setBusy(true)
    try {
      await run()
    } catch (error) {
      toast.error(String(error))
    } finally {
      busyRef.current = false
      setBusy(false)
    }
  }
  const list = (path: string) =>
    job(async () => {
      if (!api || !workspaceId) return
      const res = await api.listWorkspaceFiles(workspaceId, path)
      setFolder(path)
      setEntries(res.entries)
    })
  async function upload(file: File) {
    if (uploadId === undefined) return
    if (file.size > BROWSER_UPLOAD_MAX_BYTES) {
      throw new Error(tr('文件不能超过 {size} MiB', { size: maxMiB }))
    }
    setProgress({ name: file.name, sent: 0, total: file.size })
    try {
      await uploadBrowserFile({
        id: uploadId,
        name: file.name,
        mime: file.type || 'application/octet-stream',
        size: file.size,
        readChunk: (start, end) => fileToBase64(file.slice(start, end)),
        request,
        onProgress: (sent) => setProgress({ name: file.name, sent, total: file.size })
      })
    } finally {
      setProgress(null)
    }
  }
  async function workspaceFile(entry: AgentFsEntry) {
    if (!api || !workspaceId) return
    const url = await api.fetchWorkspaceMedia(workspaceId, entry.path)
    try {
      const blob = await (await fetch(url)).blob()
      await upload(new File([blob], entry.name, { type: blob.type }))
    } finally {
      URL.revokeObjectURL(url)
    }
  }
  // 下载单独走一套互斥标记，不动 busy：下载时整张列表的按钮不能被禁用态闪一下
  async function saveDownload(item: BrowserDownload, workspace: boolean) {
    if (busyRef.current || downloadingRef.current) return
    if (workspace && (!api || !workspaceId)) return
    downloadingRef.current = true
    setDownloading({ name: item.name, received: 0, total: item.total ?? 0 })
    try {
      const file = await downloadBrowserFile({
        id: item.id,
        request,
        onProgress: (received, total) => setDownloading({ name: item.name, received, total })
      })
      if (!file) return
      const name = file.name.replace(/[^\p{L}\p{N} ._-]/gu, '_').replace(/^\.+/, '') || 'download'
      const buffer = new ArrayBuffer(file.bytes.byteLength)
      new Uint8Array(buffer).set(file.bytes)
      const output = new File([buffer], name, { type: 'application/octet-stream' })
      if (!workspace) saveBlob(output, name)
      else if (api && workspaceId) {
        await api.uploadWorkspaceFile(workspaceId, name, output)
        toast.success(tr('已保存到工作区'))
      }
    } catch (error) {
      toast.error(String(error))
    } finally {
      downloadingRef.current = false
      setDownloading(null)
    }
  }
  return (
    <div className="min-w-0 space-y-2 p-3 text-xs">
      <p className="text-muted-foreground">{tr('在网页中点击上传后选择文件。传输上限 {size} MiB。', { size: maxMiB })}</p>
      {uploadId !== undefined && (
        <>
          <div className="flex flex-wrap gap-2">
            <Input
              ref={fileInput}
              type="file"
              className="hidden"
              aria-label={tr('上传本地文件')}
              onChange={(e) => {
                const f = e.target.files?.[0]
                e.target.value = ''
                if (f) void job(() => upload(f))
              }}
            />
            <Button size="sm" disabled={busy} onClick={() => fileInput.current?.click()}>
              <Upload />{tr('上传本地文件')}
            </Button>
            {workspaceId && (
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void list('')}>
                <FolderOpen />{tr('从工作区选择')}
              </Button>
            )}
          </div>
          {progress && (
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate">{progress.name}</span>
              <Progress
                className="h-1.5 w-20"
                aria-label={tr('上传中')}
                value={progress.total ? Math.min(100, (progress.sent / progress.total) * 100) : null}
              />
              <span className="shrink-0 text-muted-foreground">
                {Math.round(progress.sent / 1024)} / {Math.round(progress.total / 1024)} KiB
              </span>
            </div>
          )}
          {folder && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              className="max-w-full"
              onClick={() => void list(folder.split('/').slice(0, -1).join('/'))}
            >
              <FolderOpen /><span className="truncate">.. / {folder}</span>
            </Button>
          )}
          {entries.map((entry) => (
            <Button
              key={entry.path}
              variant="ghost"
              size="sm"
              disabled={busy}
              className="flex w-full justify-start text-xs"
              onClick={() =>
                entry.type === 'dir' ? void list(entry.path) : void job(() => workspaceFile(entry))
              }
            >
              {entry.type === 'dir' ? <Folder /> : <FileIcon />}
              <span className="truncate">{entry.name}</span>
            </Button>
          ))}
        </>
      )}
      {state.downloads.length > 0 && (
        <div className="flex items-center justify-between border-t pt-1 text-muted-foreground">
          <span>{tr('下载记录')}</span>
          <Button
            variant="ghost"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={() => void request({ op: 'clearDownloads' })}
          >
            {tr('清空下载列表')}
          </Button>
        </div>
      )}
      {state.downloads.map((item) => (
        <div key={item.id} className="flex flex-wrap items-center gap-1 border-t pt-1">
          <span className="min-w-0 flex-1 truncate">{item.name}</span>
          {item.status === 'pending' ? (
            <>
              <Progress
                className={cn('h-1.5 w-20', !item.total && 'motion-safe:animate-pulse')}
                aria-label={tr('下载中')}
                value={item.total ? Math.min(100, ((item.received ?? 0) / item.total) * 100) : null}
              />
              {item.received !== undefined && <span>{Math.round(item.received / 1024)} KiB</span>}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void request({ op: 'cancelDownload', id: item.id })}
              >
                {tr('取消')}
              </Button>
            </>
          ) : item.status === 'failed' ? (
            tr('下载失败')
          ) : (
            [false, true].map((workspace) =>
              workspace && !workspaceId ? null : (
                <IconAction
                  key={String(workspace)}
                  title={workspace ? tr('保存到工作区') : tr('下载')}
                  variant="bare"
                  onClick={() => void saveDownload(item, workspace)}
                >
                  {workspace ? <FolderDown /> : <Download />}
                </IconAction>
              )
            )
          )}
        </div>
      ))}
      {downloading && (
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate">{downloading.name}</span>
          <Progress
            className={cn('h-1.5 w-20', !downloading.total && 'motion-safe:animate-pulse')}
            aria-label={tr('下载中')}
            value={downloading.total ? Math.min(100, (downloading.received / downloading.total) * 100) : null}
          />
          <span className="shrink-0 text-muted-foreground">
            {Math.round(downloading.received / 1024)}
            {downloading.total ? ` / ${Math.round(downloading.total / 1024)}` : ''} KiB
          </span>
        </div>
      )}
    </div>
  )
}

const DEBUG_MIN_HEIGHT = 96
/** 给上方工具栏、网页画布和底部状态栏留出的高度 */
const DEBUG_RESERVED_HEIGHT = 180

/**
 * 调试栏外壳：顶边一条可上下拖拽的分隔条，拖动改高度、上方画布吃掉剩余空间。
 * 高度状态留在本组件里，拖拽时只重渲染这层，不带着整张日志列表一起重绘。
 */
function ResizableDebugPanel({
  heightClass,
  children
}: {
  heightClass: string
  children: React.ReactNode
}) {
  const tr = useT()
  const [height, setHeight] = useState<number>()
  const [dragging, setDragging] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const onResizePointerDown = useDragResize<{ startHeight: number; maxHeight: number }>({
    axis: 'y',
    onStart: () => {
      const box = boxRef.current
      const parent = box?.parentElement
      if (!box || !parent) return null
      const startHeight = box.getBoundingClientRect().height
      setDragging(true)
      return {
        startHeight,
        // 小面板上起点本身可能已经超过上限，别让第一次移动先跳矮
        maxHeight: Math.max(
          startHeight,
          DEBUG_MIN_HEIGHT,
          parent.clientHeight - DEBUG_RESERVED_HEIGHT
        )
      }
    },
    onMove: (delta, ctx) => {
      // 分隔条在调试栏顶边：往上拖（delta < 0）变高
      const next = Math.round(
        Math.max(DEBUG_MIN_HEIGHT, Math.min(ctx.maxHeight, ctx.startHeight - delta))
      )
      setHeight(next)
    },
    onEnd: () => setDragging(false)
  })
  return (
    <div
      ref={boxRef}
      className={cn(
        'relative flex shrink-0 flex-col border-t',
        height === undefined && heightClass
      )}
      style={height !== undefined ? { height: `${height}px` } : undefined}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={tr('调整调试栏高度')}
        title={tr('拖动调整高度')}
        onPointerDown={onResizePointerDown}
        className="group/resize absolute inset-x-0 -top-2 z-20 flex h-4 cursor-row-resize touch-none select-none items-center justify-center [-webkit-touch-callout:none] sm:-top-1.5 sm:h-3"
      >
        <ResizeGrip axis="y" dragging={dragging} />
      </div>
      {children}
    </div>
  )
}

export function BrowserLogs({
  request,
  copy,
  logs,
  page,
  open,
  close,
  quote,
  clear,
  element,
  inspect
}: {
  logs: BrowserLog[]
  request: RequestBrowser
  copy: (text: string) => void
  page: string
  open: (tab: string) => void
  close: () => void
  quote: (text: string) => void
  clear: () => void
  element?: React.ReactNode
  inspect: () => void
}) {
  const tr = useT()
  const initialPage = useRef(page)
  const [filter, setFilter] = useState('')
  const rows = logs.filter(
    (l) =>
      (page === 'Issues'
        ? l.level !== 'info'
        : page === 'AI'
          ? l.kind === 'agent'
          : l.kind === page.toLowerCase()) && l.text.toLowerCase().includes(filter.toLowerCase())
  )
  return (
    <ResizableDebugPanel heightClass={initialPage.current === 'Network' ? 'h-80 max-h-1/2' : 'h-56'}>
    <div className="flex min-h-0 flex-1 flex-col text-xs">
      <div className="flex shrink-0 items-center gap-1 p-0.5">
        <div
          role="tablist"
          aria-label={tr('开发者工具')}
          className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto overflow-y-hidden px-1"
        >
          {['Console', 'Network', 'Elements', 'Issues', 'AI'].map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={page === p}
              className={cn(
                'shrink-0 cursor-pointer bg-transparent px-1 py-0.5 text-xs transition-colors',
                page === p ? 'text-primary' : 'text-muted-foreground hover:text-foreground'
              )}
              onClick={() => open(p)}
            >
              {p}
            </button>
          ))}
        </div>
        <IconAction title={tr('关闭')} onClick={close}><X /></IconAction>
      </div>
      <div key={page} className="flex min-h-0 flex-1 flex-col text-xs">
      {page === 'Network' ? (
        <BrowserNetwork logs={logs} request={request} copy={copy} quote={quote} clear={clear} />
      ) : page === 'Elements' ? (
        <div className="overflow-auto p-2">
          {element ?? (
            <Button size="sm" onClick={inspect}>
              {tr('选择元素')}
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="flex shrink-0 items-center gap-1 px-2 py-1">
            <Input variant="muted"
              aria-label={tr('过滤')}
              placeholder={tr('过滤')}
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="h-7 min-w-0 flex-1 text-xs"
            />
            <Button variant="ghost" size="sm" className="h-7 text-xs" onClick={clear}>
              {tr('清空')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              className="h-7 text-xs"
              disabled={!rows.length}
              onClick={() =>
                quote(
                  rows
                    .map((r) => r.text)
                    .join('\n')
                    .slice(-16000)
                )
              }
            >
              {tr('添加到对话')}
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-auto font-mono">
            {rows
              .slice()
              .reverse()
              .map((r, i) => (
                <Button
                  type="button"
                  variant="ghost"
                  key={i}
                  onClick={() => quote(r.text)}
                  className={cn(
                    'block h-auto min-h-7 w-full rounded-none border-b px-2 py-1 text-left text-xs font-normal whitespace-pre-wrap break-all hover:bg-muted',
                    r.level === 'error' && 'text-destructive'
                  )}
                >
                  <span className="text-muted-foreground">{new Date(r.time).toLocaleTimeString()} </span>
                  {r.level !== 'info' && `[${r.level}] `}
                  {r.text}
                </Button>
              ))}
            {!rows.length && <p className="p-5 text-center font-sans text-muted-foreground">{tr('暂无记录')}</p>}
          </div>
        </>
      )}
      </div>
    </div>
    </ResizableDebugPanel>
  )
}
