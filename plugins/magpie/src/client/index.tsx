export { messages } from '../locales'

import { StatusBar } from './status-bar'

import { useCallback, useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { PluginClientRenderContext } from '@fizz/plugin-sdk/client'
import type { RpcClient } from '@fizz/plugin-sdk/rpc'
import { openExternal } from '@fizz/plugin-sdk/utils'
import { Badge } from '@fizz/ui/badge'
import { Button } from '@fizz/ui/button'
import { SettingsGroup, SettingsPage, SettingsRow } from '@fizz/ui/settings-navigation'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@fizz/ui/tooltip'
import { Download, ExternalLink, Play, RefreshCw, RotateCcw, Square } from 'lucide-react'
import type { InstallProgress, Methods, StatusInfo, UpdateInfo } from '../shared/types'

const RELEASES_URL = 'https://github.com/yetone/magpie-releases/releases/latest'

function IconAction({
  label,
  disabled,
  onClick,
  children,
  subtle = false
}: {
  label: string
  disabled?: boolean
  onClick: () => void
  children: ReactNode
  subtle?: boolean
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">
          <Button
            variant={subtle ? 'ghost' : 'outline'}
            size="icon"
            className={subtle ? 'size-5 text-muted-foreground hover:text-foreground' : 'size-7'}
            disabled={disabled}
            aria-label={label}
            onClick={onClick}
          >
            {children}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

function Main({ rpc, notify, i18n, subscribe, openPluginSettings }: PluginClientRenderContext) {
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
      setProgress(next.installProgress)
    } catch { /* 首次加载静默 */ }
  }, [call])

  useEffect(() => {
    void reload()
    // 进程可能在面板打开后退出；状态不能永远停在首次读取的“运行中”。
    const timer = setInterval(() => { void reload() }, 5_000)
    return () => clearInterval(timer)
  }, [reload])

  useEffect(() => subscribe('download', (data) => {
    const item = data as InstallProgress
    setProgress(item)
    if (item.phase === 'done') {
      notify.success(t('安装完成'))
      setStatus((prev) => (prev ? { ...prev, installing: false, installProgress: item } : prev))
      void reload()
    } else if (item.phase === 'error') {
      notify.error(t('安装失败：{error}', { error: item.message ?? '' }))
      setStatus((prev) => (prev ? { ...prev, installing: false, installProgress: item } : prev))
      void reload()
    } else if (item.phase === 'canceled') {
      notify.info(t('已取消下载'))
      setStatus((prev) => (prev ? { ...prev, installing: false, installProgress: item } : prev))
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
    setProgress(null)
    await call('install', { id: crypto.randomUUID() })
    await reload()
  })

  const cancelDownload = () => run('cancel', async () => {
    await call('cancelInstall')
  })

  const control = (
    name: string,
    method: 'start' | 'stop' | 'restart' | 'refreshModels',
    done?: string | ((next: StatusInfo) => string)
  ) => run(name, async () => {
    const next = await call(method)
    setStatus(next)
    if (done) notify.success(typeof done === 'function' ? done(next) : done)
  })
  const startedLabel = (next: StatusInfo): string =>
    next.managed ? t('magpie 进程已启动') : t('已连接到运行中的 magpie 网关')

  const sourceLabel = (source: StatusInfo['binarySource'] | undefined) => source === 'setting' ? t('自定义路径')
    : source === 'data' ? t('插件数据目录') : source === 'path' ? t('系统 PATH') : null

  const installing = !!status?.installing || (!!progress && !['done', 'error', 'canceled'].includes(progress.phase))
  const progressPercent = (p: InstallProgress | null): number =>
    p?.phase === 'downloading' && p.total > 0
      ? Math.min(100, Math.max(0, Math.floor(p.bytes / p.total * 100)))
      : 0
  const cancelButtonLabel = (p: InstallProgress | null): string => {
    if (p?.phase === 'downloading') return t('{percent}% · 取消', { percent: progressPercent(p) })
    if (p?.phase === 'verifying') return t('校验中… · 取消')
    if (p?.phase === 'installing') return t('安装中… · 取消')
    return t('取消')
  }

  return (
    <TooltipProvider delayDuration={300}>
      <SettingsPage>
        <SettingsGroup title={t('Magpie 网关')} footer={t('二进制保存在插件数据目录 bin/，更新插件不会删除；需手动点击按钮才会下载。')}>
          <SettingsRow
            title={t('运行状态')}
            trailing={
              <span className="flex shrink-0 items-center gap-1.5">
                <Badge variant={status?.running ? 'default' : 'secondary'}>
                  {status?.running ? t('运行中') : t('未运行')}
                </Badge>
                {status?.running && status.managed !== undefined && (
                  <Badge variant="outline">{status.managed ? t('托管中') : t('仅连接')}</Badge>
                )}
                {status?.running ? (
                  status.managed ? (
                    <IconAction
                      label={t('停止')}
                      disabled={!!busy || installing}
                      onClick={() => void control('stop', 'stop', t('magpie 进程已停止'))}
                    >
                      <Square className="size-3.5" />
                    </IconAction>
                  ) : null
                ) : (
                  <IconAction
                    label={t('启动')}
                    disabled={!!busy || installing}
                    onClick={() => void control('start', 'start', startedLabel)}
                  >
                    <Play className="size-3.5" />
                  </IconAction>
                )}
                <IconAction
                  label={t('重启')}
                  disabled={!!busy || installing || (!!status?.running && !status.managed)}
                  onClick={() => void control('restart', 'restart', startedLabel)}
                >
                  <RotateCcw className={busy === 'restart' ? 'size-3.5 animate-spin motion-reduce:animate-none' : 'size-3.5'} />
                </IconAction>
              </span>
            }
          />
          <SettingsRow
            title={t('版本')}
            value={status?.version ?? t('未检测到')}
            description={
              <span className="break-all font-mono">
                {status?.binaryPath ?? t('未检测到')}
                {sourceLabel(status?.binarySource) ? ` · ${sourceLabel(status?.binarySource)}` : ''}
              </span>
            }
          />
          <SettingsRow title={t('网关地址')} value={status?.baseURL ?? ''} />
          <SettingsRow
            title={t('模型数量')}
            value={status ? t('已注册 {count} 个模型', { count: status.modelCount }) : t('未检测到')}
            trailing={(
              <IconAction
                label={t('刷新模型')}
                subtle
                disabled={!!busy || installing}
                onClick={() => void control('models', 'refreshModels', t('模型列表已刷新'))}
              >
                <RefreshCw className={busy === 'models' ? 'size-3 animate-spin motion-reduce:animate-none' : 'size-3'} />
              </IconAction>
            )}
          />
          {status?.webURL && (
            <SettingsRow
              title={t('Web 管理地址')}
              value={<span className="font-mono">{status.webURL}</span>}
              description={status.managed || !status.running
                ? t('使用插件设置中的固定访问密钥登录；密钥不会显示在地址或日志中。')
                : t('非托管网关的 Web 地址及登录密钥由原进程决定，插件设置不会修改它。')}
              trailing={
                <IconAction
                  label={status.running ? t('打开 Web 管理界面') : t('启动后可打开 Web 管理界面')}
                  disabled={!status.running}
                  onClick={() => void openExternal(status.webURL!)}
                >
                  <ExternalLink className="size-3.5" />
                </IconAction>
              }
            />
          )}
          {status?.webUi && (
            <SettingsRow
              title={t('Web 界面访问密钥')}
              value={status.webKeyConfigured ? t('已配置') : t('未配置')}
              description={t('开启托管 Web 界面前需配置至少 16 位字母、数字或 -._~ 的固定密钥。')}
              trailing={(
                <Button variant="outline" size="sm" onClick={() => openPluginSettings()}>
                  {t('配置密钥')}
                </Button>
              )}
            />
          )}
          {status?.lastError && (
            <div className="border-t border-border/60 px-3.5 py-3 text-sm text-destructive">{status.lastError}</div>
          )}
          <SettingsRow
            title={t('最新版本')}
            description={update ? (
              <Badge variant={update.updateAvailable ? 'default' : 'secondary'}>
                {update.updateAvailable
                  ? t('发现新版本：{version}', { version: update.latestVersion })
                  : t('已是最新版本')}
              </Badge>
            ) : undefined}
            trailing={(
              <span className="flex shrink-0 items-center gap-1.5">
                {!installing && (
                  <IconAction
                    label={t('检查更新')}
                    disabled={!!busy}
                    onClick={() => void checkUpdate()}
                  >
                    <RefreshCw className={busy === 'update' ? 'size-3.5 animate-spin motion-reduce:animate-none' : 'size-3.5'} />
                  </IconAction>
                )}
                {installing ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy === 'cancel'}
                    className="relative min-w-28 overflow-hidden"
                    onClick={() => void cancelDownload()}
                  >
                    {progress?.phase === 'downloading' && (
                      <span
                        aria-hidden
                        className="absolute inset-y-0 left-0 bg-primary/15"
                        style={{ width: `${progressPercent(progress)}%` }}
                      />
                    )}
                    <span className="relative">{cancelButtonLabel(progress)}</span>
                  </Button>
                ) : (
                  <IconAction
                    label={t('安装 / 更新 Magpie')}
                    disabled={!!busy}
                    onClick={() => void install()}
                  >
                    <Download className="size-3.5" />
                  </IconAction>
                )}
                <IconAction
                  label={t('打开发布页')}
                  onClick={() => void openExternal(update?.releaseUrl ?? RELEASES_URL)}
                >
                  <ExternalLink className="size-3.5" />
                </IconAction>
              </span>
            )}
          />
          {update && (
            <div className="space-y-1 border-t border-border/60 px-3.5 py-3 text-xs text-muted-foreground">
              <div>{t('当前平台')}: <span className="font-mono">{update.asset ?? t('未找到当前平台的发布资产')}</span></div>
              <div>{t('安装目录：{dir}', { dir: update.targetDir })}</div>
            </div>
          )}
        </SettingsGroup>

      {!status?.binaryPath && (
        <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm text-foreground">
          {t('未找到 magpie 二进制，点击下方按钮手动下载当前平台最新版。')}
        </div>
      )}


      </SettingsPage>
    </TooltipProvider>
  )
}

export function render(surfaceId: string, ctx: PluginClientRenderContext) {
  if (surfaceId === 'status') return <StatusBar {...ctx} />
  return surfaceId === 'main' ? <Main {...ctx} /> : null
}
