import type { DragEvent } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@fizz/ui/context-menu'
import { Copy, FolderInput, Pencil, Trash2 } from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { DropLine, IconTip, ROW_ACTION_HIDDEN, useRowDrop, type DragPayload, type T } from './common'
import { methodClass, requestUrlLabel } from './client-utils'
import type { ApiRequestEntry } from '../shared/types'

/** 请求行：方法 + 名称，行尾 hover 浮层里是复制 / 删除，右键是完整菜单 */
function ApiRequestRow({
  t,
  request,
  hasGroup,
  dragDisabled,
  dragging,
  getDragPayload,
  onDragStart,
  onDragEnd,
  onOpen,
  onEdit,
  onDuplicate,
  onMoveOut,
  onDelete,
  onDropRequest,
  onDropGroup
}: {
  t: T
  request: ApiRequestEntry
  hasGroup: boolean
  dragDisabled: boolean
  dragging: DragPayload | null
  getDragPayload: () => DragPayload | null
  onDragStart: (e: DragEvent<HTMLDivElement>, payload: DragPayload) => void
  onDragEnd: () => void
  onOpen: () => void
  onEdit: () => void
  onDuplicate: () => void
  onMoveOut: () => void
  onDelete: () => void
  onDropRequest: (dragId: string, targetId: string | null, targetGroupId: string | undefined, after: boolean) => void
  onDropGroup: (dragId: string, targetGroupId: string, after: boolean) => void
}) {
  const displayName = request.name || requestUrlLabel(request.url)
  const drop = useRowDrop(
    getDragPayload,
    (p) =>
      p.kind === 'group'
        ? hasGroup && p.id !== request.groupId
        : p.id !== request.id,
    (p, after) => {
      if (p.kind === 'group') {
        if (hasGroup && request.groupId) onDropGroup(p.id, request.groupId, after)
      } else {
        onDropRequest(p.id, request.id, request.groupId, after)
      }
    }
  )
  const isDragging = dragging?.kind === 'request' && dragging.id === request.id
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          draggable={!dragDisabled}
          onDragStart={(e) => {
            if (dragDisabled) {
              e.preventDefault()
              return
            }
            onDragStart(e, { kind: 'request', id: request.id })
          }}
          onDragEnd={onDragEnd}
          {...drop.handlers}
          onClick={onOpen}
          title={request.url || displayName}
          className={cn(
            'group relative flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1.5 text-sm text-foreground transition-colors hover:bg-primary-soft',
            isDragging && 'opacity-40',
            drop.over && 'bg-primary/10'
          )}
        >
          {drop.over && <DropLine after={drop.after} />}
          <span
            className={cn(
              'shrink-0 font-mono text-[10px] font-semibold',
              methodClass(request.method)
            )}
          >
            {request.method}
          </span>
          <div
            data-name-text
            className="min-w-0 flex-1 truncate transition-[padding] group-hover:pe-20 max-md:pe-20"
          >
            {displayName}
          </div>
          <div
            className={cn(
              'pointer-events-none absolute right-0 top-0 flex h-full items-center gap-0.5 rounded-r-md pl-4 pr-1.5',
              'bg-gradient-to-l from-sidebar from-70% to-transparent',
              'opacity-0 transition-opacity',
              'group-hover:pointer-events-auto group-hover:opacity-100 max-md:pointer-events-auto max-md:opacity-100'
            )}
          >
            <IconTip label={t('复制 {name}', { name: displayName })}>
              <button
                type="button"
                aria-label={t('复制 {name}', { name: displayName })}
                onClick={(e) => {
                  e.stopPropagation()
                  onDuplicate()
                }}
                className={ROW_ACTION_HIDDEN}
              >
                <Copy className="size-3.5" />
              </button>
            </IconTip>
            <IconTip label={t('删除 {name}', { name: displayName })}>
              <button
                type="button"
                aria-label={t('删除 {name}', { name: displayName })}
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
      </ContextMenuTrigger>
      <ContextMenuContent className="w-44">
        <ContextMenuItem onSelect={onEdit}>
          <Pencil className="size-3.5" />
          {t('编辑')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={onDuplicate}>
          <Copy className="size-3.5" />
          {t('复制')}
        </ContextMenuItem>
        {hasGroup && (
          <ContextMenuItem onSelect={onMoveOut}>
            <FolderInput className="size-3.5" />
            {t('移出分组')}
          </ContextMenuItem>
        )}
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 className="size-3.5" />
          {t('删除')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

export { ApiRequestRow }
