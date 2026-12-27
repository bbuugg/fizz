import { useCallback, useEffect, useRef, useState } from 'react'
import type { PluginClientRenderContext as Context, PluginPanelActionItem } from '@fizz/plugin-sdk/client'
import { Check, Loader2, Maximize2, Minimize2, Monitor, RotateCcw } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { acceptsEmulatorOrigin, getEmulatorHtml } from './emulator-html'
import { getDosHtml } from './dos-html'
import { getFlashHtml } from './flash-html'
import { getJ2meHtml } from './j2me-html'
import { base64ToBytes } from './rom'
import { LibrarySidebar } from './library'
import { loadCurrentRuntime } from './load-current-runtime'
import { messages, type MessageKey } from './messages'
import { ControlsSettingsView } from './settings'
import {
  prepareBootEntries,
  readFrameStorage,
  sanitizeFrameEntries,
  isFrameStorageCustomized,
  writeFrameStorage
} from './frame-storage'
import {
  DEFAULT_CONTROL_BINDINGS,
  normalizeDefaultControls,
  toEmulatorControllers,
  type DefaultControlMap,
  type EmulatorControllers
} from '../controls'
import type { StoredRom } from '../library'
import { DEFAULT_J2ME_SIZE, DEFAULT_SYSTEM, J2ME_SIZES, getSystem, type RuntimeId, type SystemId } from '../systems'
import './multi-emulator.css'

export { messages }
type Translate = (key: MessageKey) => string
type Rom = { id?: string; name: string; bytes: ArrayBuffer; system: SystemId }
type CoreData = { system: SystemId; kind: 'emulatorjs'; core: string; report: string; bytes: ArrayBuffer }
type RuntimeData = { system: SystemId; kind: RuntimeId; files: Record<string, ArrayBuffer> }
type LoadedData = CoreData | RuntimeData
type CoreResponse = { system: SystemId; core: string; report: string; base64: string }
type RuntimeResponse = { runtime: RuntimeId; files: Record<string, string> }

function hostStorage(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

function frameHtml(system: SystemId): string {
  switch (getSystem(system).kind) {
    case 'dos': return getDosHtml()
    case 'flash': return getFlashHtml()
    case 'j2me': return getJ2meHtml()
    default: return getEmulatorHtml()
  }
}

/** 一局游戏一个标签页：`params.gameId` 指向服务端游戏库里的 ROM。 */
function GameSurface({ ctx }: { ctx: Context }) {
  const tr = ctx.i18n.t as Translate
  const stageRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const readId = useRef(0)
  const runtimeCache = useRef<Map<SystemId, Promise<LoadedData>>>(new Map())
  const defaultsRef = useRef<DefaultControlMap | null>(null)
  const appliedControllersRef = useRef<EmulatorControllers>(toEmulatorControllers(DEFAULT_CONTROL_BINDINGS))
  const gameId = typeof ctx.params?.gameId === 'string' ? ctx.params.gameId : ''
  const [pendingSystem, setPendingSystem] = useState<SystemId>(DEFAULT_SYSTEM)
  const [j2meSize, setJ2meSize] = useState<string>(DEFAULT_J2ME_SIZE)
  const [rom, setRom] = useState<Rom | null>(null)
  const [loaded, setLoaded] = useState<LoadedData | null>(null)
  const [replay, setReplay] = useState(0)
  const [reloadKey, setReloadKey] = useState(0)
  const [error, setError] = useState('')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [loadingGame, setLoadingGame] = useState(true)
  const [loadingCore, setLoadingCore] = useState(false)
  const busy = loadingGame || loadingCore

  useEffect(() => {
    const update = () => setIsFullscreen(document.fullscreenElement === stageRef.current)
    document.addEventListener('fullscreenchange', update)
    return () => document.removeEventListener('fullscreenchange', update)
  }, [])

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
        const storageId = rom.id ?? gameId
        const defaults = defaultsRef.current
        const controllers = defaults ? toEmulatorControllers(defaults) : undefined
        appliedControllersRef.current = controllers ?? toEmulatorControllers(DEFAULT_CONTROL_BINDINGS)
        const record = readFrameStorage(hostStorage(), storageId)
        const entries = prepareBootEntries(record, appliedControllersRef.current)
        const boot = loaded.kind === 'emulatorjs'
          ? {
              source: 'multi-emulator-parent', type: 'boot', rom: rom.bytes, name: rom.name, system: rom.system,
              core: loaded.core, report: loaded.report, coreBytes: loaded.bytes, language: ctx.i18n.language,
              storage: entries,
              ...(controllers ? { defaultControllers: controllers } : {})
            }
          : {
              source: 'multi-emulator-parent', type: 'boot', rom: rom.bytes, name: rom.name, system: rom.system,
              runtime: loaded.kind, files: loaded.files, gameId: rom.id, canvasSize: j2meSize, language: ctx.i18n.language
            }
        frameRef.current?.contentWindow?.postMessage(boot, hostOrigin === 'null' || hostOrigin === 'file://' ? '*' : hostOrigin)
      } else if (data.type === 'storage') {
        const entries = sanitizeFrameEntries(data.entries)
        const customized = isFrameStorageCustomized(entries, appliedControllersRef.current)
        writeFrameStorage(hostStorage(), rom.id ?? gameId, entries, customized)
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
    setPendingSystem(next.system)
    setLoadingCore(true)
    const result = await loadCurrentRuntime(() => loadRuntime(next.system), () => id === readId.current)
    if (result.status === 'stale') return
    setLoadingCore(false)
    if (result.status === 'error') {
      const message = tr(getSystem(next.system).kind === 'emulatorjs' ? '加载模拟器核心失败，请重试' : '加载运行时失败，请重试')
      ctx.notify.error(message)
      setError(message)
      return
    }
    setLoaded(result.data)
    setRom(next)
    setReplay(value => value + 1)
  }

  useEffect(() => {
    const id = ++readId.current
    let cancelled = false
    setRom(null)
    setLoaded(null)
    setError('')
    setLoadingCore(false)
    setLoadingGame(true)
    if (!gameId) {
      setLoadingGame(false)
      setError(tr('未指定游戏'))
      return () => { cancelled = true; readId.current++ }
    }
    void (async () => {
      try {
        const [stored, rawDefaults] = await Promise.all([
          ctx.rpc<StoredRom>('rom.load', { id: gameId }),
          ctx.rpc<DefaultControlMap | null>('controls.defaults').catch(() => null)
        ])
        if (cancelled || id !== readId.current) return
        defaultsRef.current = rawDefaults ? normalizeDefaultControls(rawDefaults) ?? null : null
        const next: Rom = { id: stored.id, name: stored.name, bytes: base64ToBytes(stored.base64), system: stored.system }
        ctx.setTitle?.(stored.name)
        setLoadingGame(false)
        await openRom(next, id)
      } catch {
        if (cancelled || id !== readId.current) return
        setLoadingGame(false)
        setError(tr('游戏加载失败，请重试'))
      }
    })()
    return () => {
      cancelled = true
      readId.current++
    }
    // ctx 是渲染快照，不放进依赖；重载只由 gameId / 重试按钮触发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId, reloadKey])

  const restart = useCallback(() => { setError(''); setReplay(value => value + 1) }, [])
  const retryLoad = () => {
    setError('')
    if (rom && loaded) setReplay(value => value + 1)
    else setReloadKey(value => value + 1)
  }
  const toggleFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await stageRef.current?.requestFullscreen()
    } catch { ctx.notify.error(tr('全屏失败')) }
  }, [ctx, tr])
  const chooseJ2meSize = useCallback((value: string) => {
    if (!J2ME_SIZES.includes(value as (typeof J2ME_SIZES)[number])) return
    setJ2meSize(value)
    setError('')
    setReplay(current => current + 1)
  }, [])

  const currentSystem = rom?.system ?? pendingSystem
  const currentSystemDef = getSystem(currentSystem)

  // 游戏画面不再画顶部标题栏，重新开始 / 全屏 / J2ME 尺寸等操作统一登记到面板操作菜单。
  useEffect(() => {
    const items: PluginPanelActionItem[] = [
      {
        id: 'emulator-restart',
        label: tr('重新开始'),
        icon: <RotateCcw />,
        disabled: busy || !rom || !loaded,
        onSelect: restart
      },
      {
        id: 'emulator-fullscreen',
        label: isFullscreen ? tr('退出全屏') : tr('全屏'),
        icon: isFullscreen ? <Minimize2 /> : <Maximize2 />,
        onSelect: () => void toggleFullscreen()
      }
    ]
    if (rom && currentSystemDef.kind === 'j2me') {
      items.push({
        id: 'emulator-j2me-size',
        label: tr('J2ME 显示尺寸'),
        icon: <Monitor />,
        trailing: j2meSize.replace('size-', ''),
        children: J2ME_SIZES.map(size => ({
          id: `emulator-j2me-size:${size}`,
          label: size.replace('size-', ''),
          trailing: j2meSize === size ? <Check /> : undefined,
          onSelect: () => chooseJ2meSize(size)
        }))
      })
    }
    ctx.setPanelActions(items)
    // ctx 是渲染快照，不放进依赖；面板操作随游戏状态更新重新登记。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, rom, loaded, isFullscreen, currentSystemDef.kind, j2meSize, restart, toggleFullscreen, chooseJ2meSize, tr])

  return (
    <div className="multi-emulator-root">
      <div ref={stageRef} className="multi-emulator-stage">
        {rom && loaded ? <iframe key={replay} ref={frameRef} title={rom.name} srcDoc={frameHtml(rom.system)}
          sandbox="allow-scripts allow-same-origin allow-pointer-lock allow-downloads"
          allow="autoplay *; fullscreen *; gamepad *" allowFullScreen /> : (
          <div className="multi-emulator-status" role="status">
            {busy && (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                <span>
                  {loadingGame
                    ? tr('正在加载游戏…')
                    : tr(currentSystemDef.kind === 'emulatorjs' ? '正在加载模拟器核心…' : '正在加载运行时…')}
                </span>
              </>
            )}
          </div>
        )}
        {error && (
          <div className="multi-emulator-error" role="alert">
            <strong>{tr('启动失败')}</strong>
            <p>{error}</p>
            {gameId && <Button size="sm" onClick={retryLoad}>{tr('重试')}</Button>}
          </div>
        )}
      </div>
    </div>
  )
}

export function render(surfaceId: string, ctx: Context) {
  if (surfaceId === 'settings') return <ControlsSettingsView ctx={ctx} />
  if (surfaceId === 'sidebar') return <LibrarySidebar ctx={ctx} />
  if (surfaceId === 'game') return <GameSurface ctx={ctx} />
  return null
}
