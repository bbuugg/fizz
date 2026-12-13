'use client'

/** 状态栏系统监控：轻量指标常驻轮询，打开面板后才挂载进程任务管理器。 */
import { useEffect, useRef, useState } from 'react'
import { Activity, Cpu, MemoryStick } from 'lucide-react'
import type { SystemMetrics } from '@fizz/contracts/agent-api'
import type { AgentApi } from '@fizz/agent-client/api'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { STATUS_ITEM_CLASS } from '@fizz/agent-kit/shared/lib/status-bar'
import { LOAD_TEXT_CLASS, loadLevel, pct } from '@fizz/agent-kit/shared/components/monitor-parts'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { SysmonPanel } from '@fizz/agent-kit/features/system-tasks/SysmonPanel'
import { appendNetworkSample, type NetworkSample } from '@fizz/agent-kit/features/system-tasks/network-history'
import { Popover, PopoverContent, PopoverTrigger } from '@fizz/ui/popover'
import { useGlassPanel } from '@fizz/ui/liquid-glass'

const DEFAULT_INTERVAL_MS = 3_000

export function SystemMonitorBadge({
  api,
  refreshIntervalMs
}: {
  api: AgentApi | null
  refreshIntervalMs?: number
}) {
  const tr = useT()
  const glass = useGlassPanel()
  const apiRef = useRef(api)
  apiRef.current = api
  const hasApi = Boolean(api)
  const [open, setOpen] = useState(false)
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null)
  const [networkSamples, setNetworkSamples] = useState<NetworkSample[]>([])
  const [error, setError] = useState<string | null>(null)
  const intervalMs = refreshIntervalMs ?? DEFAULT_INTERVAL_MS

  // 状态栏只读轻量快照；详细磁盘数据与进程列表由打开的弹层按需读取。
  useEffect(() => {
    if (!hasApi) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async (): Promise<void> => {
      try {
        const next = await apiRef.current!.getSystemMetrics(false)
        if (!stopped) {
          setMetrics(next)
          setNetworkSamples((samples) => appendNetworkSample(samples, next.snapshot))
          setError(null)
        }
      } catch (err) {
        if (!stopped) setError(err instanceof Error ? err.message : String(err))
      } finally {
        if (!stopped) timer = setTimeout(() => void poll(), intervalMs)
      }
    }
    void poll()
    return () => {
      stopped = true
      if (timer) clearTimeout(timer)
    }
  }, [hasApi, intervalMs])

  if (!api) return null
  const snapshot = metrics?.snapshot

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={tr('系统监控')}
          className={cn(STATUS_ITEM_CLASS, 'w-32 shrink-0 justify-center gap-3')}
        >
          {snapshot ? (
            <>
              <Metric
                icon={<Cpu className="size-3" />}
                value={`${pct(snapshot.cpuLoad)}%`}
                level={loadLevel(snapshot.cpuLoad)}
                label={tr('CPU')}
              />
              <Metric
                icon={<MemoryStick className="size-3" />}
                value={`${pct(snapshot.memUsedPercent)}%`}
                level={loadLevel(snapshot.memUsedPercent)}
                label={tr('内存')}
              />
            </>
          ) : (
            <span className="inline-flex items-center gap-1">
              <Activity className="size-3" />
              {error ? tr('监控不可用') : tr('读取中…')}
            </span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        collisionPadding={8}
        className={cn(
          'h-[min(560px,var(--available-height,560px))] w-[440px] max-w-[90vw] overflow-hidden rounded-xl p-0 ring-0',
          glass.className
        )}
        {...glass.handlers}
      >
        {glass.edge}
        <div
          role="region"
          aria-label={tr('系统监控与进程管理')}
          tabIndex={0}
          className="no-scrollbar h-full overflow-y-auto overscroll-contain px-0 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {open && <SysmonPanel initialNetworkSamples={networkSamples} />}
        </div>
      </PopoverContent>
    </Popover>
  )
}

function Metric({
  icon,
  value,
  level,
  label
}: {
  icon: React.ReactNode
  value: string
  level: ReturnType<typeof loadLevel>
  label: string
}) {
  return (
    <span
      className={cn('inline-flex items-center gap-1 tabular-nums', LOAD_TEXT_CLASS[level])}
      title={`${label} ${value}`}
    >
      {icon}
      {value}
    </span>
  )
}
