import { useCallback, useState } from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import type { RpcClient } from '@fizz/plugin-sdk/rpc'
import { Button } from '@fizz/ui/button'
import { Popover, PopoverContent, PopoverPanelHeader, PopoverTrigger } from '@fizz/ui/popover'
import { Loader2, Play, RefreshCw, RotateCcw, Settings, Square } from 'lucide-react'
import { ROLES, type Methods } from '../shared/types'
import { processControlState, statusBarState } from './status-bar-state'
import { useFrpStatus } from './use-status'

export function StatusBar({ rpc, i18n, notify, openPluginSettings }: PluginClientRenderContext) {
  const t = i18n.t
  const call = rpc as RpcClient<Methods>
  const [open, setOpen] = useState(false)
  const onControlError = useCallback((err: unknown) => notify.error(t(err instanceof Error ? err.message : String(err))), [notify, t])
  const { status, error, busy: processBusy, refreshing, reload, control } = useFrpStatus(call, onControlError)
  const busy = processBusy.frpc || processBusy.frps
  const view = statusBarState(status, busy, error !== null)
  const label = t(view.label)
  const summary = `FRP · ${label}`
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
        <span>FRP</span>
        <span className="hidden sm:inline">{label}</span>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" sideOffset={8} aria-label={t('FRP 面板')} className="w-80 gap-0 p-0 motion-reduce:animate-none">
        <PopoverPanelHeader title={t('FRP 面板')} icon={<span aria-hidden className={`size-2 rounded-full ${view.warning ? 'bg-amber-500' : view.running ? 'bg-emerald-500' : 'bg-muted-foreground'}`} />} actions={
          <>
            <Button variant="ghost" size="icon-xs" aria-label={t('刷新状态')} title={t('刷新状态')} disabled={busy || refreshing} onClick={() => void reload()}><RefreshCw aria-hidden className={refreshing ? 'animate-spin motion-reduce:animate-none' : ''} /></Button>
            <Button variant="ghost" size="icon-xs" aria-label={t('打开面板与设置')} title={t('打开面板与设置')} onClick={openSettings}><Settings aria-hidden /></Button>
          </>
        } />
        <div className="space-y-2 border-t border-border/60 px-3 py-3">
          {error && <p role="alert" className="break-words text-xs text-destructive">{t(error)}</p>}
          {ROLES.map(role => {
            const selected = status?.[role]
            const state = processControlState(selected ?? null, !!status?.installing, processBusy[role], !!error)
            return <div key={role} className="space-y-2">
              <p className="text-sm font-medium text-foreground" role="status">{role} · {t(state.label)}</p>
              {selected && !error && <>
                <p className="break-all font-mono text-xs text-muted-foreground">{selected.endpoint}</p>
                {role === 'frpc' && <p className="text-xs text-muted-foreground">{t('已配置 {count} 条映射', { count: selected.proxies.length })}</p>}
                {selected.lastError && <p role="alert" className="break-words text-xs text-destructive">{t(selected.lastError)}</p>}
              </>}
              <div className="flex flex-wrap gap-2 pt-1">
                <Button variant="outline" size="sm" aria-label={`${t('启动')} ${role}`} disabled={!state.start} onClick={() => void control(role, 'start')}><Play aria-hidden className="size-3.5" />{t('启动')}</Button>
                <Button variant="outline" size="sm" aria-label={`${t('停止')} ${role}`} disabled={!state.stop} onClick={() => void control(role, 'stop')}><Square aria-hidden className="size-3.5" />{t('停止')}</Button>
                <Button variant="outline" size="sm" aria-label={`${t('重启')} ${role}`} disabled={!state.restart} onClick={() => void control(role, 'restart')}><RotateCcw aria-hidden className="size-3.5" />{t('重启')}</Button>
              </div>
            </div>
          })}
          <p className="text-xs text-muted-foreground">{t('运行中仅表示本插件进程存活，不代表隧道已连通；请结合日志检查。')}</p>
          <Button variant="ghost" size="sm" className="w-full" onClick={openSettings}><Settings aria-hidden className="size-3.5" />{t('打开面板与设置')}</Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
