/** 状态栏系统监控：轻量指标常驻轮询，打开面板后才挂载进程任务管理器。 */
import { useEffect, useRef, useState } from 'react'
import { Activity, Cpu, MemoryStick } from 'lucide-react'
import type { SystemMetrics } from '../types'
import { cn, useMonitor } from './context'
import { LOAD_TEXT_CLASS, loadLevel, pct } from './monitor-parts'
import { SysmonPanel } from './SysmonPanel'
import { appendNetworkSample, type NetworkSample } from './network-history'
import { Popover, PopoverContent, PopoverTrigger } from '@fizz/ui/popover'

export function SystemMonitorBadge() {
  const ctx = useMonitor()
  const tr = ctx.i18n.t
  const compact = ctx.params?.compact === 'true'
  const rpc = useRef(ctx.rpc)
  rpc.current = ctx.rpc
  const [open, setOpen] = useState(false)
  const [metrics, setMetrics] = useState<SystemMetrics | null>(null)
  const [networkSamples, setNetworkSamples] = useState<NetworkSample[]>([])
  const [error, setError] = useState<string | null>(null)
  const [intervalMs, setIntervalMs] = useState(3000)

  // 状态栏只读轻量快照；详细磁盘数据与进程列表由打开的弹层按需读取。
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async (): Promise<void> => {
      try {
        const next = await rpc.current<SystemMetrics & { refreshIntervalMs: number }>('metrics', false)
        if (!stopped) {
          setIntervalMs(next.refreshIntervalMs)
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
  }, [intervalMs])

  const snapshot = metrics?.snapshot

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={tr('系统监控')}
          className={cn(
            'flex shrink-0 items-center justify-center whitespace-nowrap text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground',
            compact ? 'h-9 w-auto gap-1.5 rounded-full px-2 text-[0.6875rem]' : 'h-full w-32 gap-3 rounded px-1.5 text-xs'
          )}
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
        side={compact ? 'bottom' : 'top'}
        align={compact ? 'end' : 'start'}
        collisionPadding={8}
        className={cn(
          'h-[min(560px,var(--available-height,560px))] w-[440px] max-w-[90vw] overflow-hidden rounded-xl p-0'
        )}
      >
        <div
          role="region"
          aria-label={tr('系统监控与进程管理')}
          tabIndex={0}
          className="no-scrollbar h-full overflow-y-auto overscroll-contain px-0 py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {open && <SysmonPanel initialNetworkSamples={networkSamples} intervalMs={intervalMs} onIntervalChange={setIntervalMs} />}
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
