import React, { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, FileText, Loader2, RotateCw, Upload } from 'lucide-react'
import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui'
import type { PluginClientRenderContext } from '@fizz/agent-kit/features/plugins/plugin-client'
import renderer from 'virtual:office-renderer'
import { MAX_FILE_BYTES, officeFormat, type OfficeFormat } from '../shared/office'
import { messages, translator, type MessageKey } from '../locales'
import { officeSandboxDocument } from './sandbox-document'
import { createSandboxSession } from './sandbox-session'
import { readNavigationState, type NavigationCommand, type NavigationState } from '../shared/navigation'

export { messages }
type DocumentData = { name: string; bytes: Uint8Array; format: OfficeFormat }
function errorKey(value: unknown, fallback: MessageKey): MessageKey {
  return typeof value === 'string' && Object.hasOwn(messages.zh, value) && /^(error\.|limit\.)/.test(value) ? value as MessageKey : fallback
}

type NavigationSnapshot = { doc: DocumentData; language: string; state: NavigationState }
function HeaderNavigation({ state, language, send }: { state: NavigationState; language: string; send: (command: NavigationCommand) => void }) {
  const tr = translator(language)
  const previousDisabled = state.page <= 1
  const nextDisabled = state.page >= state.totalPages
  return <div className="flex shrink-0 items-center gap-1">
    {state.sheets.length > 0 && <Select value={String(state.sheetIndex)} onValueChange={(value) => send({ type: 'sheet', index: Number(value) })}>
      <SelectTrigger variant="muted" className="h-8 w-28 text-xs" aria-label={tr('sheet.caption')} title={tr('sheet.limit')}><SelectValue /></SelectTrigger>
      <SelectContent>{state.sheets.map((name, index) => <SelectItem key={index} value={String(index)}>{name}</SelectItem>)}</SelectContent>
    </Select>}
    <Button variant="ghost" size="icon" title={tr('previous')} aria-label={tr('previous')} aria-disabled={previousDisabled} onClick={() => { if (!previousDisabled) send({ type: 'page', direction: -1 }) }}><ChevronLeft className="size-4" aria-hidden="true" /></Button>
    <span className="whitespace-nowrap text-xs tabular-nums text-muted-foreground" aria-live="polite" aria-atomic="true"><span className="sr-only">{tr('page')} </span>{state.page} / {state.totalPages}</span>
    <Button variant="ghost" size="icon" title={tr('next')} aria-label={tr('next')} aria-disabled={nextDisabled} onClick={() => { if (!nextDisabled) send({ type: 'page', direction: 1 }) }}><ChevronRight className="size-4" aria-hidden="true" /></Button>
  </div>
}

function Sandbox({ document: doc, language, retry, onNavigation, commandRef }: {
  document: DocumentData
  language: string
  retry: number
  onNavigation: (snapshot: NavigationSnapshot | null) => void
  commandRef: React.RefObject<((command: NavigationCommand) => void) | null>
}) {
  const container = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | MessageKey>('loading')
  const tr = translator(language)
  useEffect(() => {
    const host = container.current
    if (!host) return
    setStatus('loading')
    onNavigation(null)
    commandRef.current = null
    const frame = document.createElement('iframe')
    frame.title = tr('title')
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.setAttribute('referrerpolicy', 'no-referrer')
    frame.setAttribute('allow', "camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'")
    frame.style.cssText = 'width:100%;height:100%;border:0;display:block'
    const nonce = Array.from(crypto.getRandomValues(new Uint8Array(18)), (n) => n.toString(16).padStart(2, '0')).join('')
    frame.srcdoc = officeSandboxDocument(renderer, nonce, window.location.origin)
    const channel = new MessageChannel()
    let disposed = false
    let ready = false
    let navigation: NavigationState | null = null
    const clearNavigation = (): void => {
      commandRef.current = null
      onNavigation(null)
    }
    const publishNavigation = (): void => {
      if (ready && navigation) onNavigation({ doc, language, state: navigation })
    }
    const session = createSandboxSession(() => {
      const copy = doc.bytes.slice().buffer
      channel.port1.postMessage({ bytes: copy, format: doc.format, language }, [copy])
    }, (key) => {
      if (disposed) return
      setStatus(key)
      clearNavigation()
      channel.port1.close()
      frame.remove()
    })
    channel.port1.onmessage = (event: MessageEvent) => {
      if (disposed || !session.accept(event.data?.type)) return
      if (event.data?.type === 'navigation') {
        navigation = readNavigationState(event.data.state)
        publishNavigation()
      } else if (event.data?.type === 'ready') {
        ready = true
        commandRef.current = (command) => channel.port1.postMessage(command)
        setStatus('ready')
        publishNavigation()
      } else if (event.data?.type === 'error') {
        clearNavigation()
        setStatus(errorKey(event.data.key, 'error.parse'))
        channel.port1.close()
        frame.remove()
      }
    }
    frame.onload = () => {
      frame.onload = null
      if (disposed || !frame.contentWindow) return
      // sandbox 不透明源只能以 * 交接无内容的端口；敏感字节仅走私有 MessagePort。
      frame.contentWindow.postMessage({ type: 'office:connect', token: nonce }, '*', [channel.port2])
    }
    host.replaceChildren(frame)
    return () => {
      disposed = true
      session.dispose()
      frame.onload = null
      channel.port1.close()
      channel.port2.close()
      clearNavigation()
      frame.remove()
    }
  }, [doc, language, retry, onNavigation, commandRef])
  return <div className="relative h-full min-h-0">
    <div ref={container} className="h-full min-h-0" />
    {status === 'loading' && <div role="status" className="absolute inset-0 flex items-center justify-center gap-2 bg-background text-muted-foreground"><Loader2 className="size-5 animate-spin" />{tr('loading')}</div>}
    {status !== 'loading' && status !== 'ready' && <div role="alert" className="absolute inset-0 flex items-center justify-center bg-background p-6 text-sm text-muted-foreground">{tr(status)}</div>}
  </div>
}

function OfficeViewer(ctx: PluginClientRenderContext) {
  const { fetchWorkspaceFileUrl, pickFiles, saveFile, setTitle, notify } = ctx
  const language = ctx.i18n.language
  const tr = translator(language)
  const path = typeof ctx.params?.path === 'string' ? ctx.params.path : ''
  const fileUrl = typeof ctx.params?.fileUrl === 'string' ? ctx.params.fileUrl : ''
  const workspaceId = typeof ctx.params?.workspaceId === 'string' ? ctx.params.workspaceId : undefined
  const [doc, setDoc] = useState<DocumentData | null>(null)
  const [error, setError] = useState<MessageKey | null>(null)
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [picking, setPicking] = useState(false)
  const [retry, setRetry] = useState(0)
  const pickGeneration = useRef(0)
  const [navigation, setNavigation] = useState<NavigationSnapshot | null>(null)
  const commandRef = useRef<((command: NavigationCommand) => void) | null>(null)
  const activeNavigation = !loading && !error && navigation?.doc === doc && navigation.language === language ? navigation.state : null

  useEffect(() => {
    let cancelled = false
    let ownedUrl: string | null = null
    const controller = new AbortController()
    pickGeneration.current++
    setDoc(null)
    setError(null)
    setPicking(false)
    setLoading(!!path)
    if (!path) return () => { pickGeneration.current++; controller.abort() }
    const name = path.split(/[\\/]/).pop() || path
    const format = officeFormat(name)
    if (!format) { setError('error.format'); setLoading(false); return }
    void (async () => {
      try {
        // 嵌入的 URL 必须是宿主 blob，非法 URL 不得退回按路径读取。
        if (fileUrl && !fileUrl.startsWith('blob:')) throw new Error('error.load')
        const url = fileUrl || await fetchWorkspaceFileUrl(path, workspaceId)
        if (!fileUrl) ownedUrl = url
        if (cancelled) return
        const response = await fetch(url, { signal: controller.signal })
        if (!response.ok) throw new Error('error.load')
        const blob = await response.blob()
        if (blob.size > MAX_FILE_BYTES) throw new Error('limit.file')
        const bytes = new Uint8Array(await blob.arrayBuffer())
        if (!cancelled) setDoc({ name, bytes, format })
      } catch (err) {
        if (!cancelled) setError(errorKey(err instanceof Error ? err.message : '', 'error.load'))
      } finally {
        if (ownedUrl) { URL.revokeObjectURL(ownedUrl); ownedUrl = null }
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
      pickGeneration.current++
      controller.abort()
      if (ownedUrl) URL.revokeObjectURL(ownedUrl)
    }
  }, [path, fileUrl, workspaceId, fetchWorkspaceFileUrl, retry])

  useEffect(() => { if (doc) setTitle(doc.name) }, [doc, setTitle])
  const choose = async (): Promise<void> => {
    const generation = ++pickGeneration.current
    setPicking(true)
    try {
      const [file] = await pickFiles()
      if (!file || generation !== pickGeneration.current) return
      const format = officeFormat(file.name)
      if (!format) { notify.error(tr('error.format')); return }
      if (file.size > MAX_FILE_BYTES || file.data.byteLength > MAX_FILE_BYTES) { notify.error(tr('limit.file')); return }
      setError(null)
      setDoc({ name: file.name, bytes: file.data, format })
    } catch { if (generation === pickGeneration.current) notify.error(tr('error.load')) }
    finally { if (generation === pickGeneration.current) setPicking(false) }
  }
  const download = async (): Promise<void> => {
    if (!doc || saving) return
    setSaving(true)
    try { await saveFile(doc.name, doc.bytes) }
    catch { notify.error(tr('error.load')) }
    finally { setSaving(false) }
  }
  return <div className="flex h-full min-h-0 flex-col bg-background text-foreground">
    <header className="flex shrink-0 flex-wrap items-center gap-2 px-3 py-2">
      <FileText className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-sm" title={doc?.name}>{doc?.name || tr('title')}</span>
      {activeNavigation && <HeaderNavigation state={activeNavigation} language={language} send={(command) => commandRef.current?.(command)} />}
      {!path && <Button variant="ghost" size="sm" onClick={() => void choose()} disabled={picking}><Upload className="mr-1 size-4" />{tr('pick')}</Button>}
      {path && <Button variant="ghost" size="icon" title={tr('retry')} aria-label={tr('retry')} disabled={loading} onClick={() => setRetry((n) => n + 1)}><RotateCw className="size-4" /></Button>}
      {doc && <Button variant="ghost" size="icon" title={tr('download')} aria-label={tr('download')} disabled={saving} onClick={() => void download()}><Download className="size-4" /></Button>}
    </header>
    <div className="min-h-0 flex-1">
      {loading ? <div role="status" className="flex h-full items-center justify-center gap-2 text-muted-foreground"><Loader2 className="size-5 animate-spin" />{tr('loading')}</div>
        : error ? <div role="alert" className="flex h-full items-center justify-center p-6 text-sm text-muted-foreground">{tr(error)}</div>
        : doc ? <Sandbox document={doc} language={language} retry={retry} onNavigation={setNavigation} commandRef={commandRef} />
        : <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center"><FileText className="size-10 text-muted-foreground" /><h2 className="text-sm font-medium">{tr('empty')}</h2><p className="max-w-md text-sm text-muted-foreground">{tr('empty.hint')}</p><Button variant="outline" onClick={() => void choose()} disabled={picking}>{tr('pick')}</Button></div>}
    </div>
  </div>
}

export function render(surfaceId: string, ctx: PluginClientRenderContext) {
  if (surfaceId !== 'office-viewer') return null
  return <OfficeViewer {...ctx} />
}
