import { useState } from 'react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { DragPayload } from './common'

/** 清单末尾的「移出分组」落区：只在拖动组内请求时展开 */
function UngroupedDropZone({
  active,
  label,
  getDragPayload,
  onDropRequest
}: {
  active: boolean
  label: string
  getDragPayload: () => DragPayload | null
  onDropRequest: (dragId: string) => void
}) {
  const [isOver, setIsOver] = useState(false)
  return (
    <div
      aria-hidden={!active}
      onDragOver={(e) => {
        const payload = getDragPayload()
        if (!active || !payload || payload.kind !== 'request') return
        e.preventDefault()
        e.stopPropagation()
        e.dataTransfer.dropEffect = 'move'
        setIsOver(true)
      }}
      onDragLeave={() => setIsOver(false)}
      onDrop={(e) => {
        const payload = getDragPayload()
        if (!active || !payload || payload.kind !== 'request') return
        e.preventDefault()
        e.stopPropagation()
        setIsOver(false)
        onDropRequest(payload.id)
      }}
      className={cn(
        'flex items-center justify-center overflow-hidden rounded-md text-xs transition-all',
        active ? 'min-h-9 border border-dashed px-2 py-1.5' : 'h-0 border-0 opacity-0',
        active &&
          (isOver
            ? 'border-primary bg-primary/10 text-foreground'
            : 'border-border text-muted-foreground')
      )}
    >
      {active ? label : null}
    </div>
  )
}

export { UngroupedDropZone }
