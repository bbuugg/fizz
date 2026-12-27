import { useEffect, useRef, useState } from 'react'
import type { PluginClientRenderContext as Context } from '@fizz/plugin-sdk/client'
import { Gamepad2, FolderOpen, Library, Maximize2, Minimize2, RotateCcw } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { acceptsEmulatorOrigin, getEmulatorHtml } from './emulator-html'
import { getDosHtml } from './dos-html'
import { getFlashHtml } from './flash-html'
import { getJ2meHtml } from './j2me-html'
import { base64ToBytes, validateRomFile } from './rom'
import { saveRom } from './upload-rom'
import { RomLibrary } from './library'
import { loadCurrentRuntime } from './load-current-runtime'
import { messages, type MessageKey } from './messages'
import { ALL_ROM_EXTENSIONS, DEFAULT_J2ME_SIZE, DEFAULT_SYSTEM, J2ME_SIZES, SYSTEMS, getSystem, isSystemId, resolveRomSystem, type RuntimeId, type SystemId } from '../systems'
import './multi-emulator.css'

export { messages }
type Translate = (key: MessageKey) => string
type Rom = { id?: string; name: string; bytes: ArrayBuffer; system: SystemId }
type CoreData = { system: SystemId; kind: 'emulatorjs'; core: string; report: string; bytes: ArrayBuffer }
type RuntimeData = { system: SystemId; kind: RuntimeId; files: Record<string, ArrayBuffer> }
type LoadedData = CoreData | RuntimeData
type CoreResponse = { system: SystemId; core: string; report: string; base64: string }
type RuntimeResponse = { runtime: RuntimeId; files: Record<string, string> }

function frameHtml(system: SystemId): string {
  switch (getSystem(system).kind) {
    case 'dos': return getDosHtml()
    case 'flash': return getFlashHtml()
    case 'j2me': return getJ2meHtml()
    default: return getEmulatorHtml()
  }
}

function NesEmulator({ ctx }: { ctx: Context }) {
  const tr = ctx.i18n.t as Translate
  const stageRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const readId = useRef(0)
  const busyRef = useRef(false)
  const runtimeCache = useRef<Map<SystemId, Promise<LoadedData>>>(new Map())
  const [selectedSystem, setSelectedSystem] = useState<SystemId>(DEFAULT_SYSTEM)
  const [j2meSize, setJ2meSize] = useState<string>(DEFAULT_J2ME_SIZE)
  const [rom, setRom] = useState<Rom | null>(null)
  const [loaded, setLoaded] = useState<LoadedData | null>(null)
  const [replay, setReplay] = useState(0)
  const [error, setError] = useState('')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [reading, setReading] = useState(false)
  const [loadingCore, setLoadingCore] = useState(false)
  const busy = reading || loadingCore

  useEffect(() => {
    ctx.setTitle?.(tr('多平台模拟器'))
    // ctx 是渲染快照，不放进 effect 依赖。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const update = () => setIsFullscreen(document.fullscreenElement === stageRef.current)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])

  useEffect(() => () => { readId.current++ }, [])

  useEffect(() => {
    if (!rom || !loaded) return
    let sent = false
    const listener = (event: MessageEvent) => {
      // srcdoc 使用同源以支持核心 worker / IndexedDB，同时锁定具体窗口与消息协议。
      // 桌面端是 file:// 页面，事件 origin 可能是 "null" 或 "file://"，按宿主来源判断。
      if (event.source !== frameRef.current?.contentWindow || !acceptsEmulatorOrigin(event.origin, window.location.origin)) return
      const data = event.data
      if (!data || data.source !== 'multi-emulator-frame') return
      if (data.type === 'frame-ready' && !sent) {
        sent = true
        const hostOrigin = window.location.origin
        const boot = loaded.kind === 'emulatorjs'
          ? {
              source: 'multi-emulator-parent', type: 'boot', rom: rom.bytes, name: rom.name, system: rom.system,
              core: loaded.core, report: loaded.report, coreBytes: loaded.bytes, language: ctx.i18n.language
            }
          : {
              source: 'multi-emulator-parent', type: 'boot', rom: rom.bytes, name: rom.name, system: rom.system,
              runtime: loaded.kind, files: loaded.files, gameId: rom.id, canvasSize: j2meSize, language: ctx.i18n.language
            }
        frameRef.current?.contentWindow?.postMessage(boot, hostOrigin === 'null' || hostOrigin === 'file://' ? '*' : hostOrigin)
      } else if (data.type === 'error') {
        setError(typeof data.message === 'string' ? data.message.slice(0, 1000) : 'Emulator error')
      }
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [rom, loaded, replay, j2meSize, ctx.i18n.language])

  function loadRuntime(system: SystemId): Promise<LoadedData> {
    const cached = runtimeCache.current.get(system)
    if (cached) return cached
    const def = getSystem(system)
    const pending = def.kind === 'emulatorjs'
      ? ctx.rpc<CoreResponse>('core.load', { system }).then(result => ({
          system, kind: 'emulatorjs' as const, core: result.core, report: result.report, bytes: base64ToBytes(result.base64)
        }))
      : ctx.rpc<RuntimeResponse>('runtime.load', { runtime: def.kind }).then(result => {
          const files: Record<string, ArrayBuffer> = {}
          for (const [path, base64] of Object.entries(result.files)) files[path] = base64ToBytes(base64)
          return { system, kind: def.kind as RuntimeId, files }
        })
    runtimeCache.current.set(system, pending)
    pending.catch(() => {
      if (runtimeCache.current.get(system) === pending) runtimeCache.current.delete(system)
    })
    return pending
  }

  async function openRom(next: Rom, id: number) {
    setError('')
    setLoadingCore(true)
    const result = await loadCurrentRuntime(() => loadRuntime(next.system), () => id === readId.current)
    if (result.status === 'stale') return
    setLoadingCore(false)
    if (result.status === 'error') {
      ctx.notify.error(tr(getSystem(next.system).kind === 'emulatorjs' ? '加载模拟器核心失败，请重试' : '加载运行时失败，请重试'))
      return
    }
    setSelectedSystem(next.system)
    setLoaded(result.data)
    setRom(next)
    setReplay(value => value + 1)
  }

  const loadFile = async (file: File) => {
    if (busyRef.current) return
    const id = ++readId.current
    const system = resolveRomSystem(file.name, selectedSystem)
    const problem = validateRomFile(file, system)
    if (problem) { ctx.notify.error(tr(problem)); return }
    busyRef.current = true
    setReading(true)
    try {
      const bytes = await file.arrayBuffer()
      if (id !== readId.current) return
      let gameId: string | undefined
      try {
        const saved = await saveRom(ctx.rpc, { name: file.name, bytes, system }, () => id === readId.current)
        gameId = saved.id
        if (id === readId.current) ctx.notify.success(tr('ROM 已保存到游戏库'))
      } catch {
        if (id === readId.current) ctx.notify.error(tr('ROM 保存失败（库满或网络异常），本次仍可游玩；请稍后重新导入。'))
      }
      if (id !== readId.current) return
      await openRom({ id: gameId, name: file.name, bytes, system }, id)
    } catch {
      if (id === readId.current) ctx.notify.error(tr('读取 ROM 失败'))
    } finally {
      busyRef.current = false
      if (id === readId.current) setReading(false)
    }
  }

  const playSaved = (saved: Rom) => {
    if (busyRef.current) return
    const id = ++readId.current
    busyRef.current = true
    void openRom(saved, id).finally(() => { busyRef.current = false })
  }

  const restart = () => { setError(''); setReplay(value => value + 1) }
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await stageRef.current?.requestFullscreen()
    } catch { ctx.notify.error(tr('全屏失败')) }
  }

  const currentSystem = rom?.system ?? selectedSystem
  const currentExtensions = getSystem(selectedSystem).extensions.map(ext => `.${ext}`).join(' / ')

  return (
    <div className="multi-emulator-root">
      <div className="flex shrink-0 items-center gap-2 border-b border-border bg-card/60 px-2 py-2 sm:px-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Gamepad2 className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-foreground">{rom?.name || tr('多平台模拟器')}</div>
          <div className="hidden truncate text-xs text-muted-foreground sm:block">{tr('WASM 模拟器')} · {tr(getSystem(currentSystem).labelKey)}</div>
        </div>
        <span className="hidden truncate text-xs text-muted-foreground lg:block">{tr('支持键盘、触屏与手柄操作')}</span>
        <Button variant="ghost" size="sm" disabled={busy} title={tr('游戏库')} aria-label={tr('游戏库')} onClick={() => { setRom(null); setLoaded(null); setError('') }}>
          <Library aria-hidden="true" /><span className="hidden md:inline">{tr('游戏库')}</span>
        </Button>
        <Button variant="ghost" size="sm" disabled={busy} title={tr('更换 ROM')} aria-label={tr('更换 ROM')} onClick={() => inputRef.current?.click()}>
          <FolderOpen aria-hidden="true" /><span className="hidden md:inline">{tr('更换 ROM')}</span>
        </Button>
        <Button variant="ghost" size="sm" disabled={!rom} title={tr('重新开始')} aria-label={tr('重新开始')} onClick={restart}>
          <RotateCcw aria-hidden="true" /><span className="hidden md:inline">{tr('重新开始')}</span>
        </Button>
        <Button variant="ghost" size="sm" title={isFullscreen ? tr('退出全屏') : tr('全屏')} aria-label={isFullscreen ? tr('退出全屏') : tr('全屏')} onClick={() => void toggleFullscreen()}>
          {isFullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
        </Button>
      </div>
      <input ref={inputRef} type="file" accept={ALL_ROM_EXTENSIONS.map(ext => `.${ext}`).join(',')} hidden onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void loadFile(file)
      }} />
      <div ref={stageRef} className="multi-emulator-stage" onDragOver={event => event.preventDefault()} onDrop={event => {
        event.preventDefault()
        const file = event.dataTransfer.files[0]
        if (file) void loadFile(file)
      }}>
        {rom && loaded ? <iframe key={replay} ref={frameRef} title={tr('多平台模拟器')} srcDoc={frameHtml(rom.system)}
          sandbox="allow-scripts allow-same-origin allow-pointer-lock allow-downloads"
          allow="autoplay *; fullscreen *; gamepad *" allowFullScreen /> : (
          <div className="multi-emulator-empty">
            <div className="multi-emulator-home-header">
              <div className="min-w-0 space-y-1 text-left">
                <h2 className="text-base font-semibold">{tr('游戏库')}</h2>
                <p className="text-xs text-muted-foreground">{tr('选择已上传的游戏开始玩，也可以下载原始 ROM 文件。')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Select value={selectedSystem} onValueChange={value => { if (isSystemId(value)) setSelectedSystem(value) }}>
                  <SelectTrigger variant="muted" className="h-9 w-40" aria-label={tr('平台')}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SYSTEMS.map(def => <SelectItem key={def.id} value={def.id}>{tr(def.labelKey)}</SelectItem>)}
                  </SelectContent>
                </Select>
                {getSystem(selectedSystem).kind === 'j2me' && (
                  <Select value={j2meSize} onValueChange={setJ2meSize}>
                    <SelectTrigger variant="muted" className="h-9 w-36" aria-label={tr('J2ME 显示尺寸')}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {J2ME_SIZES.map(size => <SelectItem key={size} value={size}>{size.replace('size-', '')}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
                <Button disabled={busy} onClick={() => inputRef.current?.click()}>
                  <FolderOpen aria-hidden="true" />
                  {reading ? tr('正在读取并保存 ROM…') : loadingCore ? tr(getSystem(selectedSystem).kind === 'emulatorjs' ? '正在加载模拟器核心…' : '正在加载运行时…') : tr('上传 ROM')}
                </Button>
              </div>
            </div>
            <div className="multi-emulator-home-help space-y-1 text-left">
              <p className="text-xs text-muted-foreground" role="status">
                {loadingCore ? tr(getSystem(selectedSystem).kind === 'emulatorjs' ? '正在加载模拟器核心…' : '正在加载运行时…') : `${tr(getSystem(selectedSystem).labelKey)} · ${currentExtensions}`}
              </p>
              {getSystem(selectedSystem).kind !== 'emulatorjs' && (
                <p className="text-xs text-muted-foreground">{tr('支持 DOS、Flash 与 J2ME 游戏文件；DOS 需为包含可执行文件的压缩包（.zip / .jsdos），Flash 为 .swf，J2ME 为 .jar。')}</p>
              )}
              <p className="text-xs text-muted-foreground">{tr('支持 FC / NES、SFC / SNES、GBA、GB / GBC、MD / Genesis、街机（FBNeo）、DOS、Flash 与 J2ME；单文件最大 32 MiB；导入后自动上传并保存到服务端游戏库。')}</p>
              <p className="text-xs text-muted-foreground">{tr('也可以把 ROM 文件拖到这里')}</p>
            </div>
            <RomLibrary ctx={ctx} busy={busy} onLoad={playSaved} />
          </div>
        )}
        {error && <div className="multi-emulator-error" role="alert"><strong>{tr('启动失败')}</strong><p>{error}</p><Button size="sm" onClick={restart}>{tr('重试')}</Button></div>}
      </div>
    </div>
  )
}

export function render(surfaceId: string, ctx: Context) {
  return surfaceId === 'main' ? <NesEmulator ctx={ctx} /> : null
}
