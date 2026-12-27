export { messages } from '../locales'

import { useCallback, useEffect, useState } from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import type { RpcClient } from '@fizz/plugin-sdk/rpc'
import { openExternal } from '@fizz/plugin-sdk/utils'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { SettingsGroup, SettingsPage, SettingsRow } from '@fizz/ui/settings-navigation'
import { Download, ExternalLink, Play, RefreshCw, RotateCcw, Square } from 'lucide-react'
import type { InstallProgress, Methods, StatusInfo, UpdateInfo } from '../shared/types'

const RELEASES_URL = 'https://github.com/yetone/magpie-releases/releases/latest'

function Main({ rpc, notify, i18n, subscribe }: PluginClientRenderContext) {
  const t = i18n.t
  const call = rpc as RpcClient<Methods>
  const [status, setStatus] = useState<StatusInfo | null>(null)
  const [update, setUpdate] = useState<UpdateInfo | null>(null)
  const [progress, setProgress] = useState<InstallProgress | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const run = useCallback(async (name: string, action: () => Promise<void>) => {
    setBusy(name)
    try {
      await action()
    } catch (error) {
      notify.error(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }, [notify])

  const reload = useCallback(async () => {
    try {
      const next = await call('status')
      setStatus(next)
      if (next.installProgress) setProgress(next.installProgress)
    } catch { /* 首次加载静默 */ }
  }, [call])

  useEffect(() => { void reload() }, [reload])

  useEffect(() => subscribe('download', (data) => {
    const item = data as InstallProgress
    setProgress(item)
    if (item.phase === 'done') {
      notify.success(t('安装完成'))
      void reload()
    } else if (item.phase === 'error') {
      notify.error(t('安装失败：{error}', { error: item.message ?? '' }))
      void reload()
    }
  }), [subscribe, notify, reload, t])

  const checkUpdate = () => run('update', async () => {
    try {
      const info = await call('checkUpdate')
      setUpdate(info)
      notify.info(info.updateAvailable
        ? t('发现新版本：{version}', { version: info.latestVersion })
        : t('已是最新版本'))
    } catch (error) {
      notify.error(t('检查更新失败：{error}', { error: error instanceof Error ? error.message : String(error) }))
    }
  })

  const install = () => run('install', async () => {
    await call('install')
  })

  const control = (name: string, method: 'start' | 'stop' | 'restart' | 'refreshModels', done?: string) =>
    run(name, async () => {
      setStatus(await call(method))
      if (done) notify.success(done)
    })

  const sourceLabel = (source: StatusInfo['binarySource'] | undefined) => source === 'setting' ? t('自定义路径')
    : source === 'data' ? t('插件数据目录') : source === 'path' ? t('系统 PATH') : null

  const installing = !!status?.installing || (!!progress && !['done', 'error'].includes(progress.phase))
  const progressText = (p: InstallProgress) => {
    if (p.phase === 'downloading') return t('正在下载：{percent}%', {
      percent: p.total > 0 ? Math.floor(p.bytes / p.total * 100) : 0
    })
    if (p.phase === 'verifying') return t('校验中…')
    if (p.phase === 'installing') return t('安装中…')
    if (p.phase === 'done') return t('安装完成')
    if (p.phase === 'error') return t('安装失败：{error}', { error: p.message ?? '' })
    return ''
  }

  return (
    <SettingsPage>
      <SettingsGroup title={t('Magpie 网关')}>
        <SettingsRow
          title={t('运行状态')}
          trailing={
            <span className="flex shrink-0 items-center gap-1.5">
              <Badge variant={status?.running ? 'default' : 'secondary'}>
                {status?.running ? t('运行中') : t('未运行')}
              </Badge>
              {status?.managed !== undefined && (
                <Badge variant="outline">{status.managed ? t('托管中') : t('仅连接')}</Badge>
              )}
            </span>
          }
        />
        <SettingsRow title={t('版本')} value={status?.version ?? t('未检测到')} />
        <SettingsRow title={t('网关地址')} value={status?.baseURL ?? ''} />
        <SettingsRow title={t('模型数量')} value={status ? t('已注册 {count} 个模型', { count: status.modelCount }) : t('未检测到')} />
        <div className="border-t border-border/60 px-3.5 py-3 text-sm">
          <div className="text-foreground">{t('二进制')}</div>
          <div className="mt-0.5 break-all font-mono text-xs text-muted-foreground">
            {status?.binaryPath ?? t('未检测到')}
            {sourceLabel(status?.binarySource) ? ` · ${sourceLabel(status?.binarySource)}` : ''}
          </div>
        </div>
        {status?.lastError && (
          <div className="border-t border-border/60 px-3.5 py-3 text-sm text-destructive">{status.lastError}</div>
        )}
        <div className="flex flex-wrap items-center gap-2 border-t border-border/60 px-3.5 py-3">
          {status?.running
            ? <Button variant="outline" size="sm" disabled={!!busy || installing} onClick={() => control('stop', 'stop', t('magpie 进程已停止'))}>
                <Square className="size-3.5" />{t('停止')}
              </Button>
            : <Button variant="outline" size="sm" disabled={!!busy || installing} onClick={() => control('start', 'start', t('magpie 进程已启动'))}>
                <Play className="size-3.5" />{t('启动')}
              </Button>}
          <Button variant="outline" size="sm" disabled={!!busy || installing} onClick={() => control('restart', 'restart', t('magpie 进程已启动'))}>
            <RotateCcw className="size-3.5" />{t('重启')}
          </Button>
          <Button variant="outline" size="sm" disabled={!!busy || installing} onClick={() => control('models', 'refreshModels', t('模型列表已刷新'))}>
            <RefreshCw className="size-3.5" />{t('刷新模型')}
          </Button>
        </div>
      </SettingsGroup>

      {!status?.binaryPath && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-foreground">
          {t('未找到 magpie 二进制，点击下方按钮手动下载当前平台最新版。')}
        </div>
      )}

      {installing && progress && (
        <div className="rounded-md border border-blue-500/40 bg-blue-500/10 p-3 text-sm text-foreground">
          {progressText(progress)}
        </div>
      )}

      <SettingsGroup title={t('最新版本')} footer={t('二进制保存在插件数据目录 bin/，更新插件不会删除；需手动点击按钮才会下载。')}>
        <div className="flex flex-wrap items-center gap-2 px-3.5 py-3">
          <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void checkUpdate()}>
            <RefreshCw className="size-3.5" />{t('检查更新')}
          </Button>
          {update && (
            <Badge variant={update.updateAvailable ? 'default' : 'secondary'}>
              {update.updateAvailable
                ? t('发现新版本：{version}', { version: update.latestVersion })
                : t('已是最新版本')}
            </Badge>
          )}
          <Button size="sm" disabled={!!busy || installing} onClick={() => void install()}>
            <Download className="size-3.5" />{t('安装 / 更新 Magpie')}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void openExternal(update?.releaseUrl ?? RELEASES_URL)}>
            <ExternalLink className="size-3.5" />{t('打开发布页')}
          </Button>
        </div>
        {update && (
          <div className="space-y-1 border-t border-border/60 px-3.5 py-3 text-xs text-muted-foreground">
            <div>{t('当前平台')}: <span className="font-mono">{update.asset ?? t('未找到当前平台的发布资产')}</span></div>
            <div>{t('安装目录：{dir}', { dir: update.targetDir })}</div>
          </div>
        )}
      </SettingsGroup>

      <SettingsGroup title={t('日志')}>
        {status?.logs.length ? (
          <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all px-3.5 py-3 font-mono text-xs text-muted-foreground">
            {status.logs.join('\n')}
          </pre>
        ) : <div className="px-3.5 py-3 text-sm text-muted-foreground">{t('暂无日志')}</div>}
      </SettingsGroup>
    </SettingsPage>
  )
}

export function render(surfaceId: string, ctx: PluginClientRenderContext) {
  return surfaceId === 'main' ? <Main {...ctx} /> : null
}
