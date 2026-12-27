import { useEffect, useRef, useState } from 'react'
import type { PluginClientRenderContext as Context } from '@fizz/plugin-sdk/client'
import { Gamepad2, FolderOpen, Library, Maximize2, Minimize2, RotateCcw } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { acceptsEmulatorOrigin, getEmulatorHtml } from './emulator-html'
import { bytesToBase64, validateRomFile } from './rom'
import { RomLibrary } from './library'
import { messages, type MessageKey } from './messages'
import './nes-emulator.css'

export { messages }
type Translate = (key: MessageKey) => string
type Rom = { name: string; bytes: ArrayBuffer }

function NesEmulator({ ctx }: { ctx: Context }) {
  const tr = ctx.i18n.t as Translate
  const stageRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const readId = useRef(0)
  const uploadInFlight = useRef(false)
  const [rom, setRom] = useState<Rom | null>(null)
  const [replay, setReplay] = useState(0)
  const [error, setError] = useState('')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [reading, setReading] = useState(false)

  useEffect(() => {
    ctx.setTitle?.(tr('FC 模拟器'))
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
    if (!rom) return
    let sent = false
    const listener = (event: MessageEvent) => {
      // srcdoc 使用同源以支持核心 worker / IndexedDB，同时锁定具体窗口与消息协议。
      // 桌面端是 file:// 页面，事件 origin 可能是 "null" 或 "file://"，按宿主来源判断。
      if (event.source !== frameRef.current?.contentWindow || !acceptsEmulatorOrigin(event.origin, window.location.origin)) return
      const data = event.data
      if (!data || data.source !== 'nes-emulator-frame') return
      if (data.type === 'frame-ready' && !sent) {
        sent = true
        const hostOrigin = window.location.origin
        frameRef.current?.contentWindow?.postMessage({
          source: 'nes-emulator-parent', type: 'boot', rom: rom.bytes, name: rom.name,
          language: ctx.i18n.language
        }, hostOrigin === 'null' || hostOrigin === 'file://' ? '*' : hostOrigin)
      } else if (data.type === 'error') {
        setError(typeof data.message === 'string' ? data.message.slice(0, 1000) : 'Emulator error')
      }
    }
    window.addEventListener('message', listener)
    return () => window.removeEventListener('message', listener)
  }, [rom, replay, ctx.i18n.language])

  const loadFile = async (file: File) => {
    if (uploadInFlight.current) return
    const id = ++readId.current
    const problem = validateRomFile(file)
    if (problem) { setReading(false); ctx.notify.error(tr(problem)); return }
    uploadInFlight.current = true
    setReading(true)
    try {
      const bytes = await file.arrayBuffer()
      if (id !== readId.current) return
      try {
        await ctx.rpc('rom.save', { name: file.name, base64: bytesToBase64(bytes) })
        if (id === readId.current) ctx.notify.success(tr('ROM 已保存到游戏库'))
      } catch {
        if (id === readId.current) ctx.notify.error(tr('ROM 保存失败（库满或网络异常），本次仍可游玩；请稍后重新导入。'))
      }
      if (id !== readId.current) return
      setError('')
      setRom({ name: file.name, bytes })
      setReplay(value => value + 1)
    } catch {
      if (id === readId.current) ctx.notify.error(tr('读取 ROM 失败'))
    } finally {
      uploadInFlight.current = false
      if (id === readId.current) setReading(false)
    }
  }

  const restart = () => { setError(''); setReplay(value => value + 1) }
  const toggleFullscreen = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await stageRef.current?.requestFullscreen()
    } catch { ctx.notify.error(tr('全屏失败')) }
  }

  return (
    <div className="nes-emulator-root">
      <div className="flex shrink-0 items-center gap-2 border-b border-border bg-card/60 px-2 py-2 sm:px-3">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
          <Gamepad2 className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold text-foreground">{rom?.name || tr('FC 模拟器')}</div>
          <div className="hidden truncate text-xs text-muted-foreground sm:block">{tr('WASM 模拟器 · FC / NES')}</div>
        </div>
        <span className="hidden truncate text-xs text-muted-foreground lg:block">{tr('方向键移动 · Z=A · X=B · Enter 开始')}</span>
        <Button variant="ghost" size="sm" disabled={reading} title={tr('游戏库')} aria-label={tr('游戏库')} onClick={() => { setRom(null); setError('') }}>
          <Library aria-hidden="true" /><span className="hidden md:inline">{tr('游戏库')}</span>
        </Button>
        <Button variant="ghost" size="sm" disabled={reading} title={tr('更换 ROM')} aria-label={tr('更换 ROM')} onClick={() => inputRef.current?.click()}>
          <FolderOpen aria-hidden="true" /><span className="hidden md:inline">{tr('更换 ROM')}</span>
        </Button>
        <Button variant="ghost" size="sm" disabled={!rom} title={tr('重新开始')} aria-label={tr('重新开始')} onClick={restart}>
          <RotateCcw aria-hidden="true" /><span className="hidden md:inline">{tr('重新开始')}</span>
        </Button>
        <Button variant="ghost" size="sm" title={isFullscreen ? tr('退出全屏') : tr('全屏')} aria-label={isFullscreen ? tr('退出全屏') : tr('全屏')} onClick={() => void toggleFullscreen()}>
          {isFullscreen ? <Minimize2 aria-hidden="true" /> : <Maximize2 aria-hidden="true" />}
        </Button>
      </div>
      <input ref={inputRef} type="file" accept=".nes,.unf,.zip" hidden onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void loadFile(file)
      }} />
      <div ref={stageRef} className="nes-emulator-stage" onDragOver={event => event.preventDefault()} onDrop={event => {
        event.preventDefault()
        const file = event.dataTransfer.files[0]
        if (file) void loadFile(file)
      }}>
        {rom ? <iframe key={replay} ref={frameRef} title={tr('FC 模拟器')} srcDoc={getEmulatorHtml()}
          sandbox="allow-scripts allow-same-origin allow-pointer-lock allow-downloads"
          allow="autoplay *; fullscreen *; gamepad *" allowFullScreen /> : (
          <div className="nes-emulator-empty">
            <div className="nes-emulator-home-header">
              <div className="min-w-0 space-y-1 text-left">
                <h2 className="text-base font-semibold">{tr('游戏库')}</h2>
                <p className="text-xs text-muted-foreground">{tr('选择已上传的游戏开始玩，也可以下载原始 ROM 文件。')}</p>
              </div>
              <Button disabled={reading} onClick={() => inputRef.current?.click()}><FolderOpen aria-hidden="true" />{reading ? tr('正在读取并保存 ROM…') : tr('上传 ROM')}</Button>
            </div>
            <div className="nes-emulator-home-help text-left">
              <p className="text-xs text-muted-foreground" role="status">{tr('支持 .nes / .unf / .zip，最大 32 MiB；导入后自动上传并保存到服务端游戏库。')}</p>
              <p className="text-xs text-muted-foreground">{tr('也可以把 ROM 文件拖到这里')}</p>
            </div>
            <RomLibrary ctx={ctx} busy={reading} onLoad={saved => {
              if (uploadInFlight.current) return
              setError(''); setRom(saved); setReplay(value => value + 1)
            }} />
          </div>
        )}
        {error && <div className="nes-emulator-error" role="alert"><strong>{tr('启动失败')}</strong><p>{error}</p><Button size="sm" onClick={restart}>{tr('重试')}</Button></div>}
      </div>
    </div>
  )
}

export function render(surfaceId: string, ctx: Context) {
  return surfaceId === 'main' ? <NesEmulator ctx={ctx} /> : null
}
