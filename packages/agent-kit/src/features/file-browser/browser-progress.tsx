/** 批量操作仍在原地显示；传输只订阅当前目录的摘要，点击打开全局清单。 */
import { Loader2, ArrowDownUp } from 'lucide-react'
import { useAgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { OpProgress } from './browser-types'
import { dirOf, isInsideDir } from './paths'

function DirectoryTransfers({ directory }: { directory: string }) {
  const t = useT()
  const summary = useAgentStore((s) => {
    const rows = s.transfers.filter((row) => (row.source === 'file-manager' || row.source === 'url') &&
      (dirOf(row.remotePath) === directory || isInsideDir(directory, row.remotePath)))
    const active = rows.filter((row) => row.status === 'active')
    if (!active.length) return ''
    const batches = new Set(active.map((row) => row.batchId ?? row.id))
    const batch = rows.filter((row) => batches.has(row.batchId ?? row.id))
    const total = batch.reduce((sum, row) => sum + row.size, 0)
    const done = batch.reduce((sum, row) => sum + row.done, 0)
    const percent = total && active.every((row) => row.size) ? ` · ${Math.floor(done * 100 / total)}%` : ''
    return t('正在传输 {count} 项', { count: active.length }) + percent
  })
  if (!summary) return null
  return <button type="button" className="flex shrink-0 items-center gap-2 border-t px-3 py-1 text-xs text-muted-foreground hover:text-foreground"
    onClick={() => useAgentStore.getState().setTransferPanelOpen(true)}>
    <ArrowDownUp className="size-3" />{summary}
  </button>
}

export function BrowserProgress({ progress, directory }: { progress: OpProgress | null; directory?: string }) {
  return <>
    {progress && (
      <div role="status" className="flex shrink-0 items-center gap-2 border-t px-3 py-2 text-xs">
        <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
        <span>{progress.label} {progress.done} / {progress.total}</span>
        <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-secondary">
          <div className="h-full rounded-full bg-primary transition-all"
            style={{ width: `${Math.round(progress.done / Math.max(1, progress.total) * 100)}%` }} />
        </div>
      </div>
    )}
    {directory && <DirectoryTransfers directory={directory} />}
  </>
}
