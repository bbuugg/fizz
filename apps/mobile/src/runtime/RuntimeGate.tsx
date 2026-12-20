import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { App as CapacitorApp } from '@capacitor/app'
import type { PluginListenerHandle } from '@capacitor/core'
import { Cloud, Cpu, Loader2 } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { hydrateConnection } from '@fizz/agent-kit'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { getAgentHost, setServerBase } from '@fizz/agent-client/host'
import { clearPanelSessionStorage } from '@fizz/agent-kit/shared/lib/panel-persistence'
import { clearBrowserPanelsStorage } from '@fizz/agent-kit/shared/lib/panel-browser-storage'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import logoSrc from '@fizz/agent-kit/shared/assets/logo.png'
import { getLocalRuntimeConnection, hasLocalRuntime, nativeRuntime, setLocalRuntimeConnection, type RuntimeStatus } from './bridge'
import { createRuntimeConnection } from './connection'
import { loadMobileRuntimeMode, saveMobileRuntimeMode, type MobileRuntimeMode } from './mode'
import { MobileRuntimeModeContext, type MobileRuntimeModeController } from './mode-context'
import { createRuntimeModeSwitcher } from './mode-switch'

const INITIAL: RuntimeStatus = { phase: 'stopped', progress: 0, logs: [] }

/** 原生 APK 先选环境；选择后只激活一个连接，远程身份与本地运行时身份互不覆盖。 */
export function RuntimeGate({ children }: { children: ReactNode }) {
  const [mode] = useState<MobileRuntimeMode | null>(() => loadMobileRuntimeMode(hasLocalRuntime))
  const [status, setStatus] = useState<RuntimeStatus>(INITIAL)
  const [connected, setConnected] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState<string>()
  const [connectionEpoch, setConnectionEpoch] = useState(0)
  const accept = useRef<(value: RuntimeStatus) => void>(() => {})
  const switchingRef = useRef(false)

  const switchMode = useMemo(() => createRuntimeModeSwitcher({
    mode,
    stopLocal: () => nativeRuntime.stop(),
    resetClient: () => {
      clearPanelSessionStorage()
      clearBrowserPanelsStorage()
      getAgentHost().saveActiveWorkspaceId?.(null)
      getAgentHost().saveActiveConversationId?.(null)
    },
    saveMode: saveMobileRuntimeMode,
    reload: () => location.reload(),
    onSwitching: (value) => {
      switchingRef.current = value
      setSwitching(value)
      if (value) setSwitchError(undefined)
    },
    onError: (error) => {
      setSwitchError(error instanceof Error ? error.message : String(error))
      setConnected(false)
      setStatus((current) => ({ ...current, phase: 'error', error: error instanceof Error ? error.message : String(error) }))
      if (mode === 'local') setConnectionEpoch((value) => value + 1)
    }
  }), [mode])

  useEffect(() => {
    if (!hasLocalRuntime || mode !== 'local') return
    let disposed = false
    const handles: PluginListenerHandle[] = []
    const disconnect = (): void => {
      if (switchingRef.current) return
      if (getLocalRuntimeConnection()) useAgentStore.getState().disconnect()
      setLocalRuntimeConnection(null)
      setConnected(false)
    }
    const fail = (error: unknown): void => {
      if (disposed || switchingRef.current) return
      disconnect()
      setStatus((current) => ({ ...current, phase: 'error', error: error instanceof Error ? error.message : String(error) }))
    }
    const controller = createRuntimeConnection({
      readStatus: () => nativeRuntime.status(),
      onStatus: (next) => { if (!switchingRef.current) setStatus(next) },
      onDisconnect: disconnect,
      onError: fail,
      onConnect: (connection) => {
        if (switchingRef.current) return
        setLocalRuntimeConnection(connection)
        setServerBase(connection.serverBase ?? null)
        hydrateConnection()
        setConnected(true)
      }
    })
    const { apply } = controller
    accept.current = apply
    const keepHandle = async (promise: Promise<PluginListenerHandle>): Promise<void> => {
      const handle = await promise
      if (disposed) await handle.remove()
      else handles.push(handle)
    }
    void (async () => {
      await keepHandle(nativeRuntime.addListener('status', apply))
      await keepHandle(CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) void nativeRuntime.status().then(apply).catch(fail)
      }))
      if (disposed) return
      const current = await nativeRuntime.status()
      apply(current)
      if (current.phase === 'stopped') {
        await nativeRuntime.start()
        if (!disposed) apply(await nativeRuntime.status())
      }
    })().catch(fail)
    return () => {
      disposed = true
      controller.dispose()
      for (const handle of handles) void handle.remove()
    }
  }, [mode, connectionEpoch])

  const controller: MobileRuntimeModeController = { mode: mode ?? 'remote', switching, switchMode, error: switchError, localAvailable: hasLocalRuntime }
  if (!hasLocalRuntime) {
    return <MobileRuntimeModeContext.Provider value={controller}>{children}</MobileRuntimeModeContext.Provider>
  }

  if (mode === null) {
    return (
      <StartupChoice switching={switching} error={status.error} onSelect={(next) => void switchMode(next)} />
    )
  }
  if (mode === 'remote' && !switching) {
    return <MobileRuntimeModeContext.Provider value={controller}>{children}</MobileRuntimeModeContext.Provider>
  }
  if (mode === 'local' && connected && !switching) {
    return <MobileRuntimeModeContext.Provider value={controller}>{children}</MobileRuntimeModeContext.Provider>
  }

  return (
    <LocalRuntimeStatus
      status={status}
      switching={switching}
      onSwitchRemote={() => void switchMode('remote')}
      onStart={() => {
        setStatus((current) => ({ ...current, phase: 'starting', error: undefined }))
        void nativeRuntime.start().then((next) => accept.current(next)).catch((error: unknown) => {
          setStatus((current) => ({ ...current, phase: 'error', error: error instanceof Error ? error.message : String(error) }))
        })
      }}
    />
  )
}

function StartupChoice({ onSelect, switching, error }: { onSelect: (mode: MobileRuntimeMode) => void; switching: boolean; error?: string }) {
  const t = useT()
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-6 py-10 text-foreground"
      style={{ paddingTop: 'max(2.5rem, var(--safe-area-inset-top, 0px))', paddingBottom: 'max(2.5rem, var(--safe-area-inset-bottom, 0px))' }}>
      <div className="w-full max-w-sm space-y-6">
        <img src={logoSrc} alt="Fizz" className="mx-auto size-20" />
        <h1 className="text-center text-xl font-semibold">{t('选择运行方式')}</h1>
        <p className="text-center text-sm text-muted-foreground">{t('连接已有服务端，或在手机上安装并运行本机引擎。')}</p>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button variant="outline" disabled={switching} className="h-auto w-full justify-start gap-3 p-4 text-left" onClick={() => onSelect('remote')}>
          <Cloud className="size-5 shrink-0" />
          <span className="flex min-w-0 flex-col items-start gap-1 whitespace-normal">
            <span>{t('连接已有服务端')}</span>
            <span className="text-xs font-normal text-muted-foreground">{t('输入服务端地址并使用已有登录身份')}</span>
          </span>
        </Button>
        <Button variant="outline" disabled={switching} className="h-auto w-full justify-start gap-3 p-4 text-left" onClick={() => onSelect('local')}>
          <Cpu className="size-5 shrink-0" />
          <span className="flex min-w-0 flex-col items-start gap-1 whitespace-normal">
            <span>{t('使用本机引擎')}</span>
            <span className="text-xs font-normal text-muted-foreground">{t('首次使用时从 GitHub 下载运行环境')}</span>
          </span>
        </Button>
      </div>
    </main>
  )
}

function LocalRuntimeStatus({
  status,
  switching,
  onSwitchRemote,
  onStart
}: {
  status: RuntimeStatus
  switching: boolean
  onSwitchRemote: () => void
  onStart: () => void
}) {
  const t = useT()
  const busy = status.phase === 'installing' || status.phase === 'starting' || status.phase === 'stopping' || status.phase === 'running'
  const label = switching ? t('正在切换运行环境…') : {
    installing: t('正在下载并安装本机环境…'),
    starting: t('正在启动本机引擎…'),
    running: t('正在连接本机引擎…'),
    stopping: t('正在停止本机引擎…'),
    stopped: t('本机引擎已停止'),
    error: t('本机引擎启动失败')
  }[status.phase]
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-background px-6 py-10 text-foreground"
      style={{ paddingTop: 'max(2.5rem, var(--safe-area-inset-top, 0px))', paddingBottom: 'max(2.5rem, var(--safe-area-inset-bottom, 0px))' }}>
      <div className="w-full max-w-sm space-y-6">
        <img src={logoSrc} alt="Fizz" className="mx-auto size-20" />
        <h1 className="text-center text-xl font-semibold">{t('Fizz 在手机上运行')}</h1>
        <div role="status" aria-live="polite" className="flex items-center justify-center gap-2 text-sm">
          {busy && <Loader2 className="size-4 animate-spin" />}
          {label}{status.phase === 'installing' ? ` ${status.progress}%` : ''}
        </div>
        {status.error && <p role="alert" className="break-words text-sm text-destructive">{t(status.error)}</p>}
        <Button className="w-full" disabled={switching || busy} onClick={onStart}>
          {t('重试本机引擎')}
        </Button>
        <Button variant="ghost" className="w-full" disabled={switching} onClick={onSwitchRemote}>
          {t('改为连接已有服务端')}
        </Button>
        {status.logs.length > 0 && <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">{t('运行日志')}</summary>
          <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-md border border-border p-3 text-xs text-muted-foreground">{status.logs.join('\n')}</pre>
        </details>}
      </div>
    </main>
  )
}
