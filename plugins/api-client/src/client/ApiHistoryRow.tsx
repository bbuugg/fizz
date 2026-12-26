import { Trash2 } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { IconTip, ROW_ACTION_HIDDEN, type T } from './common'
import { methodClass, relTime } from './client-utils'
import type { ApiHistoryEntry } from '../shared/types'

/** 历史记录行：方法 + 地址 + 状态 + 相对时间（单行，与主机行同一套行高与 hover） */
function ApiHistoryRow({
  t,
  entry,
  onOpen,
  onDelete
}: {
  t: T
  entry: ApiHistoryEntry
  onOpen: () => void
  onDelete: () => void
}) {
  const deleteLabel = t('删除 {name}', { name: `${entry.method} ${entry.url}` })
  return (
    <div
      onClick={onOpen}
      title={`${entry.method} ${entry.url}`}
      className="group relative flex cursor-pointer items-center gap-1.5 rounded-md ps-1.5 pe-1.5 py-1.5 text-sm text-foreground transition-colors hover:bg-primary-soft group-hover:pe-8 max-md:pe-8"
    >
      <span
        className={cn(
          'shrink-0 font-mono text-[10px] font-semibold',
          methodClass(entry.method)
        )}
      >
        {entry.method}
      </span>
      <span className="min-w-0 flex-1 truncate">{entry.url}</span>
      <span
        className="shrink-0 font-mono text-[10px]"
        style={{
          color:
            entry.status && entry.status < 400
              ? 'var(--color-emerald-500, #10b981)'
              : 'var(--destructive, #ef4444)'
        }}
      >
        {entry.status || 'ERR'}
      </span>
      <span className="shrink-0 text-[10px] text-muted-foreground">
        {relTime(entry.at, t)}
      </span>
      <div
        className={cn(
          'pointer-events-none absolute right-0 top-0 flex h-full items-center rounded-r-md pl-2 pr-1',
          'bg-gradient-to-l from-sidebar from-70% to-transparent',
          'opacity-0 transition-opacity',
          'group-hover:pointer-events-auto group-hover:opacity-100 max-md:pointer-events-auto max-md:opacity-100'
        )}
      >
        <IconTip label={deleteLabel}>
          <button
            type="button"
            aria-label={deleteLabel}
            onClick={(e) => {
              e.stopPropagation()
              onDelete()
            }}
            className={cn(ROW_ACTION_HIDDEN, 'hover:text-destructive')}
          >
            <Trash2 className="size-3.5" />
          </button>
        </IconTip>
      </div>
    </div>
  )
}

export { ApiHistoryRow }
