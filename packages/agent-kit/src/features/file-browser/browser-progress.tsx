/**
 * 面板底部的动作进度（批量复制/删除按条目数、上传按字节）。
 *
 * 出现时占位（内容区自动让出一行）。上传可以同时有好几条（传着传着再拖一批进来），
 * 每条只改自己那一条；批量动作同一时间只会有一条。
 */
import { Loader2 } from 'lucide-react'
import type {
  OpProgress,
  UploadTask
} from '@fizz/agent-kit/features/file-browser/browser-types'

export function BrowserProgress({
  progress,
  uploads
}: {
  progress: OpProgress | null
  uploads: UploadTask[]
}): React.JSX.Element | null {
  if (!progress && !uploads.length) return null
  return (
    <div className="flex max-h-40 shrink-0 flex-col divide-y divide-border overflow-auto border-t border-border bg-background">
      {progress ? (
        <div role="status" aria-live="polite" className="flex items-center gap-2 px-3 py-2 text-xs">
          <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
          <span className="shrink-0">
            {progress.label} {progress.done} / {progress.total}
          </span>
          <div className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-secondary">
            <div
              className="h-full rounded-full bg-primary transition-all"
              style={{
                width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%`
              }}
            />
          </div>
        </div>
      ) : null}

      {uploads.map((task) => {
        const percent = Math.round((task.done / Math.max(1, task.total)) * 100)
        return (
          <div key={task.id} className="flex flex-col gap-1 px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
              <span className="min-w-0 flex-1 truncate" title={task.label}>
                {task.label}
              </span>
              <span className="shrink-0 font-mono text-muted-foreground tabular-nums">
                {percent}%
              </span>
            </div>
            <div className="ml-5 h-1 overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>
        )
      })}
    </div>
  )
}
