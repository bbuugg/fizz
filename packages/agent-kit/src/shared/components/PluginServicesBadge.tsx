'use client'

/**
 * 状态栏「插件监听服务」徽标与列表面板。
 *
 * 数据源是服务端底层 `net.Server.prototype.listen` 观测 + 子进程上报（真实 socket 状态，
 * 插件无需配合），列出当前在监听的 host:port、协议与来源运行模式，支持复制连接地址和
 * 一键跳到对应插件的设置详情页（复用 `plugin-settings-opener`，web / desktop / 手机通用）。
 *
 * 有监听服务才显示徽标（列表为空时不占状态栏位置）。
 */
import { useCallback, useEffect, useState } from 'react'
import { Cable, Check, Copy, RefreshCw, Settings } from 'lucide-react'
import type { AgentApi, PluginListeningServiceInfo } from '@fizz/agent-client/api'
import { Popover, PopoverContent, PopoverPanelHeader, PopoverTrigger } from '@fizz/ui/popover'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { STATUS_ITEM_CLASS } from '@fizz/agent-kit/shared/lib/status-bar'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { openPluginSettingsPage } from '@fizz/agent-kit/features/plugins/plugin-settings-opener'

/** 轮询间隔：弹层打开跟手刷新，关闭低频兜底（与后台任务徽标同一思路） */
const POLL_OPEN_MS = 2_000
const POLL_IDLE_MS = 8_000

function connectHostOf(host: string): string {
  if (!host || host === '0.0.0.0' || host === '::' || host === '::0') return '127.0.0.1'
  if (host.includes(':') && !host.startsWith('[')) return `[${host}]`
  return host
}

/** 可复制地址：HTTP 服务给 http:// URL，裸 TCP 给 host:port；通配监听替换为 127.0.0.1 */
function copyAddressForService(service: Pick<PluginListeningServiceInfo, 'kind' | 'host' | 'port'>): string {
  const host = connectHostOf(service.host)
  return service.kind === 'http' ? `http://${host}:${service.port}/` : `${host}:${service.port}`
}

function listenLabelOf(service: Pick<PluginListeningServiceInfo, 'host' | 'port'>): string {
  const host = service.host || '0.0.0.0'
  return `${host.includes(':') && !host.startsWith('[') ? `[${host}]` : host}:${service.port}`
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return
  }
  const area = document.createElement('textarea')
  area.value = text
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  document.execCommand('copy')
  area.remove()
}

export function PluginServicesBadge({
  api,
  className
}: {
  api: AgentApi | null
  className?: string
}) {
  const tr = useT()
  const [open, setOpen] = useState(false)
  const [services, setServices] = useState<PluginListeningServiceInfo[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const load = useCallback(async (manual = false): Promise<void> => {
    if (!api) return
    if (manual) setRefreshing(true)
    try {
      const res = await api.listPluginListeningServices()
      setServices(Array.isArray(res.services) ? res.services : [])
    } catch {
      // 瞬态网络失败保留上一份列表，下一轮轮询自会更新
    } finally {
      if (manual) setRefreshing(false)
    }
  }, [api])

  useEffect(() => {
    if (!api) return
    void load()
    const timer = setInterval(() => void load(), open ? POLL_OPEN_MS : POLL_IDLE_MS)
    return () => clearInterval(timer)
  }, [api, open, load])

  if (!api || services.length === 0) return null

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={tr('插件监听服务')}
          title={tr('插件监听服务')}
          className={cn(STATUS_ITEM_CLASS, 'relative', className)}
        >
          <Cable aria-hidden className="size-4 shrink-0" />
          {services.length > 0 && (
            <span
              aria-hidden
              className="pointer-events-none absolute -top-0.5 -right-0.5 min-w-3.5 rounded-full bg-primary px-0.5 text-center text-[0.5625rem] leading-3.5 font-medium text-primary-foreground tabular-nums"
            >
              {services.length}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        collisionPadding={8}
        className="w-[min(24rem,calc(100vw-1rem))] gap-0 overflow-hidden rounded-xl p-0"
        initialFocus={false}
      >
        <PopoverPanelHeader
          icon={<Cable />}
          title={`${tr('插件监听服务')} · ${services.length}`}
          actions={
            <button
              type="button"
              aria-label={tr('刷新')}
              title={tr('刷新')}
              disabled={refreshing}
              onClick={() => void load(true)}
              className="flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              <RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />
            </button>
          }
        />

        <div className="max-h-80 min-h-0 overflow-y-auto overscroll-contain">
          {services.map((item) => (
              <div key={item.key} className="flex items-center gap-2.5 border-b px-3 py-2.5 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate text-xs font-medium text-foreground" title={item.pluginName}>
                      {item.pluginName}
                    </span>
                    <span className="shrink-0 rounded border border-border/70 px-1 text-[0.625rem] leading-4 text-muted-foreground">
                      {item.kind === 'http' ? 'HTTP' : 'TCP'}
                    </span>
                    <span className="shrink-0 text-[0.625rem] text-muted-foreground">
                      {item.runtime === 'process' ? 'process' : 'host'}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate font-mono text-[0.6875rem] text-muted-foreground" title={listenLabelOf(item)}>
                    {listenLabelOf(item)}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    aria-label={tr('复制连接地址')}
                    title={tr('复制连接地址')}
                    onClick={() => {
                      void copyText(copyAddressForService(item)).then(() => {
                        setCopiedKey(item.key)
                        setTimeout(() => setCopiedKey((cur) => (cur === item.key ? null : cur)), 1500)
                      }).catch(() => undefined)
                    }}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    {copiedKey === item.key ? (
                      <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={tr('插件设置')}
                    title={tr('插件设置')}
                    onClick={() => {
                      setOpen(false)
                      openPluginSettingsPage(item.pluginId, item.pluginName)
                    }}
                    className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                  >
                    <Settings className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
        </div>
      </PopoverContent>
    </Popover>
  )
}
