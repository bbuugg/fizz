import { useCallback, useEffect, useRef, useState } from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import type { RpcClient } from '@fizz/plugin-sdk/rpc'
import { openExternal } from '@fizz/plugin-sdk/utils'
import { Button } from '@fizz/ui/button'
import { Popover, PopoverContent, PopoverPanelHeader, PopoverTrigger } from '@fizz/ui/popover'
import { Loader2, Play, RefreshCw, RotateCcw, Settings, Square, ExternalLink } from 'lucide-react'
import type { Methods, StatusInfo } from '../shared/types'
import { statusBarState } from './status-bar-state'

type Control = 'start' | 'stop' | 'restart' | 'refreshModels'

export function StatusBar({ rpc, i18n, notify, openPluginSettings }: PluginClientRenderContext) {
  const t = i18n.t
  const call = rpc as RpcClient<Methods>
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<StatusInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const mounted = useRef(false)
  const controlling = useRef(false)
  const sequence = useRef(0)
  const generation = useRef(0)

  const reload = useCallback(async () => {
    if (!mounted.current || controlling.current) return
    const owner = generation.current
    const seq = ++sequence.current
    setRefreshing(true)
    try {
      const next = await call('status')
      if (mounted.current && owner === generation.current && seq === sequence.current) { setStatus(next); setError(null) }
    } catch (err) {
      if (mounted.current && owner === generation.current && seq === sequence.current) setError(err instanceof Error ? err.message : String(err))
    } finally {
      if (mounted.current && owner === generation.current && seq === sequence.current) setRefreshing(false)
    }
  }, [call])

  useEffect(() => {
    mounted.current = true
    const owner = ++generation.current
    controlling.current = false
    setBusy(false)
    // 旧工作区快照不能给新连接放行快捷操作。
    setStatus(null)
    setError(null)
    let disposed = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      await reload()
      // 上次查询结束后再计时，慢连接不会堆叠轮询。
      if (!disposed) timer = setTimeout(() => void poll(), 10_000)
    }
    void poll()
    return () => { disposed = true; mounted.current = false; generation.current = owner + 1; clearTimeout(timer) }
  }, [reload])

  const view = statusBarState(status, busy, error !== null)
  const control = async (method: Control) => {
    const allowed = method === 'refreshModels' ? view.models : view[method]
    if (controlling.current || !allowed) return
    controlling.current = true
    const owner = generation.current
    const seq = ++sequence.current
    setBusy(true)
    setRefreshing(false)
    try {
      const next = await call(method)
      // 操作前发出的轮询不能用旧状态覆盖此处的结果。
      if (mounted.current && owner === generation.current && seq === sequence.current) { setStatus(next); setError(null) }
    } catch (err) {
      if (mounted.current && owner === generation.current) notify.error(t(err instanceof Error ? err.message : String(err)))
    } finally {
      if (mounted.current && owner === generation.current) {
        controlling.current = false
        setBusy(false)
        void reload()
      }
    }
  }
  const label = t(view.label)
  const detailError = error || status?.lastError
  const summary = `Magpie · ${label}`
  const openSettings = () => { setOpen(false); openPluginSettings() }

  return (
    <Popover open={open} onOpenChange={next => { setOpen(next); if (next) void reload() }}>
      <PopoverTrigger
        aria-label={summary}
        title={summary}
        className="flex h-full items-center gap-1.5 rounded px-1.5 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
      >
        {busy || (!status && !error) ? <Loader2 aria-hidden className="size-3 animate-spin motion-reduce:animate-none" /> : (
          <span aria-hidden className={`size-2 shrink-0 rounded-full ${view.warning ? 'bg-amber-500' : view.running ? 'bg-emerald-500' : 'bg-muted-foreground'}`} />
        )}
        <span>Magpie</span>
        <span className="hidden sm:inline">{label}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" sideOffset={8} aria-label={t('Magpie 网关')} className="w-80 gap-0 p-0 motion-reduce:animate-none">
        <PopoverPanelHeader title={t('Magpie 网关')} icon={<span aria-hidden className={`size-2 rounded-full ${view.warning ? 'bg-amber-500' : view.running ? 'bg-emerald-500' : 'bg-muted-foreground'}`} />} actions={
          <>
            <Button variant="ghost" size="icon-xs" aria-label={t('刷新状态')} title={t('刷新状态')} disabled={busy || refreshing} onClick={() => void reload()}><RefreshCw aria-hidden className={refreshing ? 'animate-spin motion-reduce:animate-none' : ''} /></Button>
            <Button variant="ghost" size="icon-xs" aria-label={t('打开面板与设置')} title={t('打开面板与设置')} onClick={openSettings}><Settings aria-hidden /></Button>
          </>
        } />
        <div className="space-y-2 border-t border-border/60 px-3 py-3">
          <p className="text-sm font-medium text-foreground" role="status">{label}{status?.running && !error ? ` · ${t(status.managed ? '托管中' : '仅连接')}` : ''}</p>
          {status && !error && <>
            <p className="break-all font-mono text-xs text-muted-foreground">{status.baseURL}</p>
            <p className="text-xs text-muted-foreground">{t('已注册 {count} 个模型', { count: status.modelCount })}</p>
          </>}
          {detailError && <p role="alert" className="break-words text-xs text-destructive">{t(detailError)}</p>}
          <div className="flex flex-wrap gap-2 pt-1">
            <Button variant="outline" size="sm" disabled={!view.start} onClick={() => void control('start')}><Play aria-hidden className="size-3.5" />{t('启动')}</Button>
            <Button variant="outline" size="sm" disabled={!view.stop} onClick={() => void control('stop')}><Square aria-hidden className="size-3.5" />{t('停止')}</Button>
            <Button variant="outline" size="sm" disabled={!view.restart} onClick={() => void control('restart')}><RotateCcw aria-hidden className="size-3.5" />{t('重启')}</Button>
            <Button variant="outline" size="sm" disabled={!view.models} onClick={() => void control('refreshModels')}><RefreshCw aria-hidden className="size-3.5" />{t('刷新模型')}</Button>
            {status?.webURL && <Button variant="outline" size="sm" disabled={!view.web} onClick={() => void (async () => {
              try {
                const result = await openExternal(status.webURL!)
                if (!result.ok) throw new Error(result.error ?? t('无法打开 Web 管理界面'))
              } catch (err) { notify.error(err instanceof Error ? err.message : String(err)) }
            })()}><ExternalLink aria-hidden className="size-3.5" />{t('打开 Web 管理界面')}</Button>}
            {status?.running && !status.managed && <p className="text-xs text-muted-foreground">{t('仅连接外部网关，不可在此停止或重启。')}</p>}
          </div>
          <Button variant="ghost" size="sm" className="w-full" onClick={openSettings}><Settings aria-hidden className="size-3.5" />{t('打开面板与设置')}</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
