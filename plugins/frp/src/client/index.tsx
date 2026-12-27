export { messages } from '../locales'

import { StatusBar } from './status-bar'

import { useCallback, useEffect, useState } from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import type { RpcClient } from '@fizz/plugin-sdk/rpc'
import { openExternal } from '@fizz/plugin-sdk/utils'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { SettingsGroup, SettingsPage, SettingsRow } from '@fizz/ui/settings-navigation'
import { Download, ExternalLink, Pencil, Play, Plus, RefreshCw, RotateCcw, Square, Trash2 } from 'lucide-react'
import { parseProxies } from '../shared/proxies'
import type { InstallProgress, Methods, ProxyRule, StatusInfo, UpdateInfo } from '../shared/types'
import { ProxyEditor } from './proxy-editor'

const RELEASES_URL = 'https://github.com/fatedier/frp/releases/latest'
function Main({ rpc, notify, i18n, subscribe, pluginSettings, confirm }: PluginClientRenderContext) {
  const t = i18n.t
  const call = rpc as RpcClient<Methods>
  const [status, setStatus] = useState<StatusInfo | null>(null)
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [progress, setProgress] = useState<InstallProgress | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [logs, setLogs] = useState<string[]>([])
  const [editing, setEditing] = useState<{ index: number | null; rule: ProxyRule; baseline: ProxyRule[] } | null>(null)

  const reload = useCallback(async () => {
    const next = await call('status')
    setStatus(next)
    setProgress(next.installProgress)
    setError('')
  }, [call])
  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true)
    try { await action() }
    catch (err) { notify.error(t(err instanceof Error ? err.message : String(err))) }
    finally { setBusy(false) }
  }, [notify, t])

  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      try {
        const next = await call('status')
        if (active) { setStatus(next); setProgress(next.installProgress); setError('') }
      } catch (err) { if (active) setError(t(err instanceof Error ? err.message : String(err))) }
      if (active) timer = setTimeout(() => void poll(), 5_000)
    }
    void poll()
    return () => { active = false; clearTimeout(timer) }
  }, [call, t])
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
  const disabled = busy || installing
  const percent = progress?.total ? Math.min(100, Math.floor(progress.bytes / progress.total * 100)) : null
  const saveProxies = async (next: ProxyRule[], baseline = status?.proxies) => {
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
    setStatus(previous => previous ? { ...previous, proxies: next } : previous)
    notify.success(t('映射已保存'))
    await reload()
  }
  const control = (method: 'start' | 'stop' | 'restart') => run(async () => { setStatus(await call(method)) })
  const Field = pluginSettings?.Field
  return (
    <SettingsPage>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <SettingsGroup title={t('FRP 面板')} footer={t('运行中仅表示本插件进程存活，不代表隧道已连通；请结合日志检查。')}>
        <SettingsRow title={t('运行状态')} value={
          <span className="flex flex-wrap items-center gap-2" role="status">
            <Badge variant={status?.running ? 'default' : 'secondary'}>{t(status ? status.running ? '运行中' : '未运行' : '加载中…')}</Badge>
            {status && <Badge variant="outline">{status.role}</Badge>}
            {status?.pid && <span className="text-xs text-muted-foreground">PID {status.pid}</span>}
          </span>
        } />
        <div className="flex flex-wrap gap-2 px-3.5 py-3">
          <Button variant="outline" size="sm" disabled={disabled || !status || status.running} onClick={() => void control('start')}><Play className="size-3.5" />{t('启动')}</Button>
          <Button variant="outline" size="sm" disabled={disabled || !status?.running} onClick={() => void control('stop')}><Square className="size-3.5" />{t('停止')}</Button>
          <Button variant="outline" size="sm" disabled={disabled || !status} onClick={() => void control('restart')}><RotateCcw className="size-3.5" />{t('重启')}</Button>
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void run(reload)}><RefreshCw className="size-3.5" />{t('刷新')}</Button>
        </div>
        <SettingsRow title={t('连接 / 监听地址')} value={<span className="break-all font-mono">{status?.endpoint ?? '—'}</span>} />
        <SettingsRow title={t('二进制路径')} description={<span className="break-all font-mono">{status?.binaryPath ?? t('未检测到')}</span>} />
        {status && !status.hasToken && <p className="px-3.5 py-3 text-sm text-muted-foreground">{t('请先在设置页配置认证 Token')}</p>}
        {status?.lastError && <p role="alert" className="px-3.5 py-3 text-sm text-destructive">{t(status.lastError)}</p>}
      </SettingsGroup>
      <SettingsGroup title={t('安装与更新')} footer={t('只在点击后下载官方发行版；SHA-256 校验成功才安装。更新不会停止当前进程，也不会覆盖自定义二进制。')}>
        <SettingsRow title={t('当前版本')} value={update?.currentVersion ?? t('点击检查更新以检测版本')} />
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
      {Field && <SettingsGroup title={t('进程配置')} footer={t('保存配置会重载插件；自动启动关闭时需手动启动。')}>
        <Field id="role" /><Field id="autoStart" /><Field id="binaryPath" /><Field id="token" />
        <Field id="serverAddr" /><Field id="serverPort" /><Field id="bindAddr" /><Field id="bindPort" />
        <Field id="vhostHTTPPort" /><Field id="vhostHTTPSPort" />
        <details className="px-3.5 py-3"><summary className="cursor-pointer text-sm text-muted-foreground">{t('高级：映射 JSON')}</summary><Field id="proxies" /></details>
      </SettingsGroup>}
      {status?.role === 'frpc' && <SettingsGroup title={t('端口映射')} footer={t('此处展示配置，不是在线状态。HTTP / HTTPS 需要域名及服务端虚拟主机端口。')}>
        {!status.proxies.length && <p className="px-3.5 py-3 text-sm text-muted-foreground">{t('暂无映射，添加一条本地服务的转发规则。')}</p>}
        {status.proxies.map((rule, index) => <SettingsRow key={rule.name} title={rule.name} description={
          <span className="break-all font-mono">{rule.type.toUpperCase()} · {rule.localIP}:{rule.localPort} → {rule.remotePort ?? rule.customDomains?.join(', ')}</span>
        } trailing={<span className="flex items-center gap-1">
          <Button variant="ghost" size="icon" aria-label={`${t('编辑映射')} ${rule.name}`} disabled={disabled || !pluginSettings} onClick={() => setEditing({ index, rule, baseline: status.proxies })}><Pencil className="size-3.5" /></Button>
          <Button variant="ghost" size="icon" aria-label={`${t('删除映射')} ${rule.name}`} disabled={disabled || !pluginSettings || !confirm} onClick={() => void run(async () => {
            if (await confirm?.({ title: t('删除映射'), description: rule.name, destructive: true, confirmLabel: t('删除') })) await saveProxies(status.proxies.filter((_, i) => i !== index))
          })}><Trash2 className="size-3.5" /></Button>
        </span>} />)}
        <div className="px-3.5 py-3"><Button variant="outline" size="sm" disabled={disabled || !pluginSettings} onClick={() => setEditing({ index: null, baseline: status.proxies, rule: { name: '', type: 'tcp', localIP: '127.0.0.1', localPort: 8080, remotePort: 6000 } })}><Plus className="size-3.5" />{t('添加映射')}</Button></div>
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
