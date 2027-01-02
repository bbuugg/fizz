export { messages } from '../locales'

import { StatusBar } from './status-bar'

import { useCallback, useEffect, useState } from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import type { RpcClient } from '@fizz/plugin-sdk/rpc'
import { openExternal } from '@fizz/plugin-sdk/utils'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { Switch } from '@fizz/ui/switch'
import { SettingsGroup, SettingsPage, SettingsRow } from '@fizz/ui/settings-navigation'
import { Download, ExternalLink, Pencil, Play, Plus, RefreshCw, RotateCcw, Square, Trash2 } from 'lucide-react'
import { parseProxies } from '../shared/proxies'
import { ROLES, type InstallProgress, type Methods, type ProxyRule, type UpdateInfo } from '../shared/types'
import { ProxyEditor } from './proxy-editor'
import { useFrpStatus } from './use-status'
import { processControlState } from './status-bar-state'

const RELEASES_URL = 'https://github.com/fatedier/frp/releases/latest'
function Main({ rpc, notify, i18n, subscribe, pluginSettings, confirm }: PluginClientRenderContext) {
  const t = i18n.t
  const call = rpc as RpcClient<Methods>
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [progress, setProgress] = useState<InstallProgress | null>(null)
  const [busy, setBusy] = useState(false)
  const onControlError = useCallback((err: unknown) => notify.error(t(err instanceof Error ? err.message : String(err))), [notify, t])
  const { status, setStatus, error, busy: processBusy, reload, control } = useFrpStatus(call, onControlError, 5_000)
  const [logs, setLogs] = useState<string[]>([])
  const [editing, setEditing] = useState<{ index: number | null; rule: ProxyRule; baseline: ProxyRule[] } | null>(null)

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true)
    try { await action() }
    catch (err) { notify.error(t(err instanceof Error ? err.message : String(err))) }
    finally { setBusy(false) }
  }, [notify, t])

  useEffect(() => { setProgress(status?.installProgress ?? null) }, [status?.installProgress])
  useEffect(() => {
    let active = true
    void call('logs').then(lines => { if (active) setLogs(lines) }).catch(() => {})
    const unsubscribe = subscribe('log', line => { if (typeof line === 'string') setLogs(previous => [...previous, line].slice(-400)) })
    return () => { active = false; unsubscribe() }
  }, [call, subscribe])
  useEffect(() => subscribe('download', value => {
    const next = value as InstallProgress
    setProgress(next)
    if (['done', 'canceled', 'error'].includes(next.phase)) {
      setStatus(previous => previous ? { ...previous, installing: false } : previous)
      if (next.phase === 'done') {
        setUpdate(null)
        notify.success(t('安装完成，下次启动使用新版本；自定义路径不受影响。'))
      } else if (next.phase === 'error') notify.error(t(next.message ?? '安装失败'))
      else notify.info(t('已取消下载'))
      void reload().catch(() => {})
    }
  }), [subscribe, notify, reload, t])

  const installing = !!status?.installing || !!progress && !['done', 'canceled', 'error'].includes(progress.phase)
  const anyProcessBusy = processBusy.frpc || processBusy.frps
  const disabled = busy || installing
  const client = status?.frpc
  const percent = progress?.total ? Math.min(100, Math.floor(progress.bytes / progress.total * 100)) : null
  const saveProxies = async (next: ProxyRule[], baseline = status?.frpc.proxies) => {
    if (!pluginSettings || !status) throw new Error(t('设置桥不可用'))
    // 设置是一处真源；避免另一张面板刚保存后被本面板的旧列表静默覆盖。
    const items = await pluginSettings.load()
    const raw = items.find(item => item.id === 'proxies')
    const latest = parseProxies(String(raw?.value ?? raw?.default ?? '[]'))
    if (JSON.stringify(latest) !== JSON.stringify(baseline)) {
      await reload()
      throw new Error(t('映射已在其他面板修改，请刷新后重试'))
    }
    await pluginSettings.save({ proxies: JSON.stringify(parseProxies(JSON.stringify(next)), null, 2) })
    setStatus(previous => previous ? { ...previous, frpc: { ...previous.frpc, proxies: next } } : previous)
    notify.success(t('映射已保存'))
    await reload()
  }
  const Field = pluginSettings?.Field
  return (
    <SettingsPage>
      {error && <p role="alert" className="text-sm text-destructive">{t(error)}</p>}
      {ROLES.map(role => {
        const selected = status?.[role]
        const view = processControlState(selected ?? null, installing || busy, processBusy[role], !!error)
        return <SettingsGroup key={role} title={t(role === 'frpc' ? '客户端 frpc' : '服务端 frps')} footer={t('运行中仅表示本插件进程存活，不代表隧道已连通；请结合日志检查。')}>
          <SettingsRow title={t('运行状态')} value={<span className="flex flex-wrap items-center gap-2" role="status">
            <Badge variant={view.running ? 'default' : 'secondary'}>{t(view.label)}</Badge>
            {selected?.pid && <span className="text-xs text-muted-foreground">PID {selected.pid}</span>}
          </span>} />
          <div className="flex flex-wrap gap-2 px-3.5 py-3">
            <Button variant="outline" size="sm" aria-label={`${t('启动')} ${role}`} disabled={!view.start} onClick={() => void control(role, 'start')}><Play aria-hidden className="size-3.5" />{t('启动')}</Button>
            <Button variant="outline" size="sm" aria-label={`${t('停止')} ${role}`} disabled={!view.stop} onClick={() => void control(role, 'stop')}><Square aria-hidden className="size-3.5" />{t('停止')}</Button>
            <Button variant="outline" size="sm" aria-label={`${t('重启')} ${role}`} disabled={!view.restart} onClick={() => void control(role, 'restart')}><RotateCcw aria-hidden className="size-3.5" />{t('重启')}</Button>
            <Button variant="ghost" size="sm" aria-label={`${t('刷新')} ${role}`} disabled={anyProcessBusy || busy} onClick={() => void run(reload)}><RefreshCw aria-hidden className="size-3.5" />{t('刷新')}</Button>
          </div>
          <SettingsRow title={t('连接 / 监听地址')} value={<span className="break-all font-mono">{selected?.endpoint ?? '—'}</span>} />
          <SettingsRow title={t('二进制路径')} description={<span className="break-all font-mono">{selected?.binaryPath ?? t('未检测到')}</span>} />
          {selected && !selected.hasToken && <p className="px-3.5 py-3 text-sm text-muted-foreground">{t('请先在设置页配置认证 Token')}</p>}
          {selected?.lastError && <p role="alert" className="px-3.5 py-3 text-sm text-destructive">{t(selected.lastError)}</p>}
        </SettingsGroup>
      })}
      <SettingsGroup title={t('安装与更新')} footer={t('只在点击后下载官方发行版；SHA-256 校验成功才安装。更新不会停止当前进程，也不会覆盖自定义二进制。')}>
        {ROLES.map(role => <SettingsRow key={role} title={`${role} · ${t('当前版本')}`} value={update ? update.currentVersions[role] ?? t('未检测到') : t('点击检查更新以检测版本')} />)}
        {update && <SettingsRow title={t('最新版本')} value={update.latestVersion} description={update.asset ?? t('未找到当前平台的发布资产')} trailing={<Badge variant="secondary">{t(update.updateAvailable ? '可更新' : '已是最新版本')}</Badge>} />}
        <div className="flex flex-wrap gap-2 px-3.5 py-3">
          <Button variant="outline" size="sm" disabled={disabled} onClick={() => void run(async () => { setUpdate(await call('checkUpdate')) })}><RefreshCw className="size-3.5" />{t('检查更新')}</Button>
          {installing ? (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(async () => { await call('cancelInstall'); await reload() })}>{t('取消下载')}</Button>
          ) : (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void run(async () => {
              await call('install', { id: crypto.randomUUID() })
              await reload()
            })}><Download className="size-3.5" />{t('安装 / 更新 FRP')}</Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => void run(async () => {
            const result = await openExternal(RELEASES_URL)
            if (!result.ok) throw new Error(result.error ?? t('无法打开发布页'))
          })}><ExternalLink className="size-3.5" />{t('发布页')}</Button>
        </div>
        {installing && <div role="status" className="space-y-2 px-3.5 pb-3 text-sm text-muted-foreground">
          <p>{t(progress?.phase === 'verifying' ? '校验中…' : progress?.phase === 'installing' ? '安装中…' : '下载中…')}{percent !== null ? ` ${percent}%` : ''}</p>
          <progress className="h-2 w-full accent-primary" max={100} value={percent ?? undefined} aria-label={t('下载进度')} />
        </div>}
      </SettingsGroup>
      {Field && ROLES.map(role => <SettingsGroup key={role} title={`${t('进程配置')} · ${role}`} footer={t('保存配置会重载插件；自动启动关闭时需手动启动。')}>
        <SettingsRow title={t('自动启动')} description={t('独立控制此进程的自动启动；不会自动下载。')} trailing={
          <Switch aria-label={`${t('自动启动')} ${role}`} checked={status?.[role].autoStart ?? false} disabled={disabled || anyProcessBusy || !status || !!error} onCheckedChange={checked => void run(async () => {
            await pluginSettings?.save({ [`${role}AutoStart`]: checked })
            await reload()
          })} />
        } />
        <Field id={`${role}BinaryPath`} /><Field id={`${role}Token`} />
        {role === 'frpc' ? <>
          <Field id="serverAddr" /><Field id="serverPort" />
          <details className="px-3.5 py-3"><summary className="cursor-pointer text-sm text-muted-foreground">{t('高级：映射 JSON')}</summary><Field id="proxies" /></details>
        </> : <><Field id="bindAddr" /><Field id="bindPort" /><Field id="vhostHTTPPort" /><Field id="vhostHTTPSPort" /></>}
      </SettingsGroup>)}
      {status?.hasLegacySettings && <SettingsGroup title={t('旧版配置兼容')} footer={t('未设置的新路径和 Token 会回退到原角色的旧值；清除新值也会恢复此回退。')}>
        <p className="px-3.5 py-3 text-sm text-muted-foreground">{t('旧版配置仍用于原角色。请先保存需要保留的新路径、Token 和自动启动开关，再清除旧配置；另一端不会沿用旧凭据。')}</p>
        <div className="px-3.5 py-3"><Button variant="outline" size="sm" disabled={disabled || anyProcessBusy || !pluginSettings || !confirm} onClick={() => void run(async () => {
          if (!await confirm?.({ title: t('清除旧版配置'), description: t('仅清除旧版运行模式、自动启动、二进制路径和 Token；新配置、地址及映射保留。保存会重载插件并停止旧进程。'), destructive: true, confirmLabel: t('清除') })) return
          await pluginSettings?.save({ role: null, autoStart: null, binaryPath: null, token: null })
          await reload()
        })}>{t('清除旧版配置')}</Button></div>
      </SettingsGroup>}
      {client && <SettingsGroup title={t('端口映射')} footer={t('此处展示配置，不是在线状态。HTTP / HTTPS 需要域名及服务端虚拟主机端口。')}>
        {!client.proxies.length && <p className="px-3.5 py-3 text-sm text-muted-foreground">{t('暂无映射，添加一条本地服务的转发规则。')}</p>}
        {client.proxies.map((rule, index) => <SettingsRow key={rule.name} title={rule.name} description={
          <span className="break-all font-mono">{rule.type.toUpperCase()} · {rule.localIP}:{rule.localPort} → {rule.remotePort ?? rule.customDomains?.join(', ')}</span>
        } trailing={<span className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label={`${t('编辑映射')} ${rule.name}`} disabled={disabled || anyProcessBusy || !pluginSettings} onClick={() => setEditing({ index, rule, baseline: client.proxies })}><Pencil className="size-3.5" /></Button>
          <Button variant="ghost" size="icon" aria-label={`${t('删除映射')} ${rule.name}`} disabled={disabled || anyProcessBusy || !pluginSettings || !confirm} onClick={() => void run(async () => {
            if (await confirm?.({ title: t('删除映射'), description: rule.name, destructive: true, confirmLabel: t('删除') })) await saveProxies(client.proxies.filter((_, i) => i !== index))
          })}><Trash2 className="size-3.5" /></Button>
        </span>} />)}
        <div className="px-3.5 py-3"><Button variant="outline" size="sm" disabled={disabled || anyProcessBusy || !pluginSettings} onClick={() => setEditing({ index: null, baseline: client.proxies, rule: { name: '', type: 'tcp', localIP: '127.0.0.1', localPort: 8080, remotePort: 6000 } })}><Plus className="size-3.5" />{t('添加映射')}</Button></div>
      </SettingsGroup>}
      <SettingsGroup title={t('进程日志')} footer={t('最多保留 400 行；认证 Token 已脱敏。')}>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all px-3.5 py-3 font-mono text-xs text-muted-foreground" aria-label={t('进程日志')}>{logs.length ? logs.join('\n') : t('暂无日志')}</pre>
      </SettingsGroup>
      {editing && status && <ProxyEditor rule={editing.rule} t={t} onClose={() => setEditing(null)} onSave={async rule => {
        const next = [...editing.baseline]
        if (editing.index === null) next.push(rule)
        else next[editing.index] = rule
        await saveProxies(next, editing.baseline)
      }} />}
    </SettingsPage>
  )
}
export function render(surfaceId: string, ctx: PluginClientRenderContext) {
  if (surfaceId === 'status') return <StatusBar {...ctx} />
  return surfaceId === 'main' ? <Main {...ctx} /> : null
}
