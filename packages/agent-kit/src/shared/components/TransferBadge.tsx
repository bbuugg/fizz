/** 全局文件传输入口：桌面 / Web 状态栏与手机顶栏共用，收起不会终止传输。 */
import { memo, useMemo, useState, type ReactNode } from 'react'
import { AlertCircle, ArrowDownToLine, ArrowDownUp, ArrowUpFromLine, Eraser, FolderOpen, Loader2, RotateCcw, X } from 'lucide-react'
import { toast } from 'sonner'
import { getAgentHostOrNull } from '@fizz/agent-client/host'
import { cn } from '../lib/utils'
import { STATUS_ITEM_CLASS } from '../lib/status-bar'
import { useT } from '../lib/language'
import { useAgentStore } from '../lib/stores/agent-store'
import type { TransferTask } from '../lib/stores/slices/transfer'
import { cancelTransfer } from '../lib/file-transfer/engine'
import { cancelJob, retryTransfer } from '../lib/file-transfer/jobs'
import { cancelDownload } from '../lib/file-transfer/url-downloads'
import { formatBytes, formatRate } from '../lib/format-bytes'
import { Popover, PopoverContent, PopoverPanelHeader, PopoverTrigger } from '@fizz/ui/popover'
import { Progress } from '@fizz/ui/progress'
import { Tooltip, TooltipContent, TooltipTrigger } from '@fizz/ui/tooltip'

function Action({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return <Tooltip>
    <TooltipTrigger asChild>
      <button type="button" aria-label={label} onClick={onClick}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-secondary hover:text-foreground">
        {children}
      </button>
    </TooltipTrigger>
    <TooltipContent>{label}</TooltipContent>
  </Tooltip>
}

function cancel(task: TransferTask) {
  if (task.source === 'url') void cancelDownload(task.id).catch((err) => toast.error(String(err)))
  else if (!task.source || task.source === 'sftp') cancelTransfer(task.id)
  else cancelJob(task.id)
}

const TransferRow = memo(function TransferRow({ task }: { task: TransferTask }) {
  const t = useT()
  const host = getAgentHostOrNull()
  const active = task.status === 'active'
  const percent = task.size > 0 ? Math.min(100, Math.floor(task.done * 100 / task.size)) : null
  const Icon = task.kind === 'upload' ? ArrowUpFromLine : ArrowDownToLine
  const source = task.source === 'file-manager' ? t('文件管理器') : task.source === 'workspace' ? t('工作区') : task.source === 'url' ? t('链接下载') : 'SFTP'
  const location = [source, task.hostLabel, task.remotePath].filter(Boolean).join(' · ')
  const details = []
  if (!active) {
    details.push(task.status === 'failed' ? t('失败') : task.status === 'canceled' ? t('已取消') : task.handedOff ? t('已交给浏览器保存') : t('已完成'))
  } else if (task.phase === 'queued') details.push(t('排队中'))
  else if (task.phase === 'canceling') details.push(t('正在取消…'))
  else if (task.phase === 'preparing' && !task.done) details.push(t('准备中…'))
  else if (percent !== null) details.push(`${percent}%`)
  else details.push(t('传输中…'))
  if (task.size || task.done) {
    details.push(task.size && task.status !== 'done' ? `${formatBytes(task.done)} / ${formatBytes(task.size)}` : formatBytes(task.done || task.size))
  }
  if (active && task.speed > 0) {
    details.push(formatRate(task.speed))
    const seconds = Math.ceil((task.size - task.done) / task.speed)
    if (seconds > 0) details.push(t('剩余 {n} 秒', { n: seconds }))
  }
  return <div className="flex flex-col gap-1.5 border-b px-3 py-2 last:border-b-0">
    <div className="flex items-center gap-2">
      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={task.name}>{task.name}</span>
      {active && (task.canCancel !== false || task.phase === 'queued') && <Action label={t('取消传输')} onClick={() => cancel(task)}><X className="size-3.5" /></Action>}
      {!active && task.canRetry && <Action label={t('重试')} onClick={() => retryTransfer(task)}><RotateCcw className="size-3.5" /></Action>}
      {task.status === 'done' && task.localPath && host?.revealInFileManager &&
        <Action label={t('在文件管理器中显示')} onClick={() => void host.revealInFileManager?.(task.localPath!)}><FolderOpen className="size-3.5" /></Action>}
    </div>
    <div className="truncate text-xs text-muted-foreground" title={location}>{location}</div>
    {active && percent !== null && task.phase !== 'queued' && <Progress aria-label={task.name} value={percent} className="h-1.5" />}
    <div className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
      {active && percent === null && task.phase !== 'queued' && <Loader2 className="size-3 animate-spin" />}
      {details.join(' · ')}
    </div>
    {task.status === 'failed' && task.error && <div className="flex gap-1.5 text-xs text-destructive">
      <AlertCircle className="size-3 shrink-0" /><span className="min-w-0 break-words">{task.error}</span>
    </div>}
  </div>
})

function TransferList({ rows, group }: { rows: TransferTask[]; group: boolean }) {
  const t = useT()
  const batches = new Map<string, TransferTask[]>()
  for (const row of rows) {
    const key = group && row.batchId ? row.batchId : row.id
    const batch = batches.get(key)
    if (batch) batch.push(row)
    else batches.set(key, [row])
  }
  return Array.from(batches, ([key, batch]) => {
    const first = batch[0]
    if (batch.length === 1) return <TransferRow key={key} task={first} />
    const done = batch.filter((row) => row.status === 'done').length
    const failed = batch.filter((row) => row.status === 'failed').length
    const total = batch.reduce((sum, row) => sum + row.size, 0)
    const sent = batch.reduce((sum, row) => sum + row.done, 0)
    const known = total > 0 && !batch.some((row) => row.status === 'active' && !row.size)
    return <details key={key} className="border-b last:border-b-0" open={batch.length <= 5}>
      <summary className="cursor-pointer bg-secondary px-3 py-2 text-xs tabular-nums">
        {first.kind === 'upload' ? t('批量上传') : t('批量下载')} · {t('已完成')} {done}/{batch.length}
        {known && ` · ${Math.min(100, Math.floor(sent * 100 / total))}%`}
        {!!failed && <span className="text-destructive"> · {t('失败')} {failed}</span>}
      </summary>
      {batch.map((task) => <TransferRow key={task.id} task={task} />)}
    </details>
  })
}

type Filter = 'all' | TransferTask['status']
export function TransferBadge({ side = 'top', contentClassName }: { side?: 'top' | 'bottom'; contentClassName?: string }) {
  const t = useT()
  const transfers = useAgentStore((s) => s.transfers)
  const open = useAgentStore((s) => s.transferPanelOpen)
  const setOpen = useAgentStore((s) => s.setTransferPanelOpen)
  const clearFinished = useAgentStore((s) => s.clearFinishedTransfers)
  const [filter, setFilter] = useState<Filter>('all')
  const active = useMemo(() => transfers.filter((row) => row.status === 'active'), [transfers])
  if (!transfers.length) return null
  const up = active.reduce((sum, row) => sum + (row.kind === 'upload' ? row.speed : 0), 0)
  const down = active.reduce((sum, row) => sum + (row.kind === 'download' ? row.speed : 0), 0)
  const rates = [up > 0 && `↑ ${formatRate(up)}`, down > 0 && `↓ ${formatRate(down)}`].filter(Boolean).join('  ')
  const failed = transfers.some((row) => row.status === 'failed')
  const tabs: [Filter, string][] = [['all', t('全部')], ['active', t('进行中')], ['done', t('已完成')], ['failed', t('失败')], ['canceled', t('已取消')]]
  const rows = !open ? [] : filter === 'all' ? [...active, ...transfers.filter((row) => row.status !== 'active').reverse()] : transfers.filter((row) => row.status === filter)
  return <Popover open={open} onOpenChange={(value) => { setOpen(value); if (!value) setFilter('all') }}>
    <PopoverTrigger asChild>
      <button type="button" aria-label={`${t('文件传输')} · ${t('正在传输 {count} 项', { count: active.length })}`} className={cn(STATUS_ITEM_CLASS, 'gap-1')}>
        {active.length ? <Loader2 className="size-3 animate-spin" /> : <ArrowDownUp className="size-3" />}
        <span className="tabular-nums">{t('传输')} {active.length || transfers.length}</span>
        {rates && side === 'top' && <span className="hidden whitespace-pre tabular-nums xl:inline">{rates}</span>}
        {failed && <AlertCircle className="size-3 text-destructive" />}
      </button>
    </PopoverTrigger>
    <PopoverContent side={side} align="end" collisionPadding={8} initialFocus={false}
      className={cn('w-96 max-w-full gap-0 overflow-hidden rounded-xl p-0', contentClassName)}>
      <PopoverPanelHeader icon={<ArrowDownUp />} title={t('文件传输')} actions={active.length < transfers.length ?
        <Action label={t('清空已结束')} onClick={() => { setFilter('all'); clearFinished() }}><Eraser className="size-3.5" /></Action> : undefined} />
      <div className="flex flex-wrap gap-1 border-b px-2 py-1">
        {tabs.map(([key, label]) => {
          const count = key === 'all' ? transfers.length : transfers.filter((row) => row.status === key).length
          if (!count && key !== filter) return null
          return <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}
            className={cn('rounded px-1.5 py-1 text-xs hover:bg-secondary', filter === key ? 'bg-secondary text-foreground' : 'text-muted-foreground')}>{label} {count}</button>
        })}
      </div>
      <div className="min-h-0 max-h-80 overflow-y-auto overscroll-contain">
        {open && <TransferList rows={rows} group={filter === 'all'} />}
        {!rows.length && <div className="p-3 text-center text-xs text-muted-foreground">{t('暂无传输记录')}</div>}
      </div>
      {rates && <div className="border-t px-3 py-2 text-xs whitespace-pre text-muted-foreground tabular-nums">{rates}</div>}
    </PopoverContent>
  </Popover>
}
