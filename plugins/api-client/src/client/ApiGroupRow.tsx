import type { DragEvent } from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@fizz/ui/context-menu'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@fizz/ui/dropdown-menu'
import {
  ChevronRight,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plus,
  Trash2
} from 'lucide-react'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { DropLine, ROW_ACTION, useRowDrop, type DragPayload, type T } from './common'
import type { ApiGroup } from '../shared/types'

/** 分组行：文件夹图标 + 名称 + 名字右侧 hover 浮现的展开箭头 + 行尾「添加」 */
function ApiGroupRow({
  t,
  group,
  expanded,
  isEmpty,
  collapsible,
  dragDisabled,
  dragging,
  getDragPayload,
  onDragStart,
  onDragEnd,
  onToggle,
  onAddRequest,
  onNewSub,
  onMove,
  onRename,
  onDelete,
  onDropRequest,
  onDropGroup
}: {
  t: T
  group: ApiGroup
  expanded: boolean
  isEmpty: boolean
  collapsible: boolean
  dragDisabled: boolean
  dragging: DragPayload | null
  getDragPayload: () => DragPayload | null
  onDragStart: (e: DragEvent<HTMLDivElement>, payload: DragPayload) => void
  onDragEnd: () => void
  onToggle: () => void
  onAddRequest: () => void
  onNewSub: () => void
  onMove: () => void
  onRename: () => void
  onDelete: () => void
  onDropRequest: (dragId: string, targetId: string | null, targetGroupId: string | undefined, after: boolean) => void
  onDropGroup: (dragId: string, targetGroupId: string, after: boolean) => void
}) {
  const drop = useRowDrop(
    getDragPayload,
    (p) => (p.kind === 'group' ? p.id !== group.id : true),
    (p, after) => {
      if (p.kind === 'group') onDropGroup(p.id, group.id, after)
      else onDropRequest(p.id, null, group.id, after)
    }
  )
  const isDragging = dragging?.kind === 'group' && dragging.id === group.id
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
            onDragStart(e, { kind: 'group', id: group.id })
          }}
          onDragEnd={onDragEnd}
          {...drop.handlers}
          onClick={collapsible ? onToggle : undefined}
          className={cn(
            'group/grp relative flex items-center gap-1.5 rounded-md px-1.5 py-1.5 text-sm text-foreground transition-colors hover:bg-primary-soft',
            collapsible ? 'cursor-pointer' : 'cursor-default',
            isDragging && 'opacity-40',
            drop.over && 'bg-primary/10'
          )}
        >
          {drop.over && <DropLine after={drop.after} />}
          {expanded && !isEmpty ? (
            <FolderOpen className="size-4 shrink-0" />
          ) : (
            <Folder className="size-4 shrink-0" />
          )}
          <span className="min-w-0 truncate">{group.name}</span>
          <button
            type="button"
            aria-label={expanded ? t('收起分组') : t('展开分组')}
            aria-hidden={!collapsible}
            tabIndex={collapsible ? undefined : -1}
            onClick={(e) => {
              e.stopPropagation()
              if (collapsible) onToggle()
            }}
            className={cn(
              'shrink-0 rounded transition-opacity hover:bg-foreground/10',
              collapsible
                ? 'opacity-0 group-hover/grp:opacity-100 focus-visible:opacity-100 max-md:opacity-100'
                : 'pointer-events-none opacity-0'
            )}
          >
            <ChevronRight
              className={cn(
                'size-3.5 transition-transform duration-200',
                expanded && !isEmpty && 'rotate-90',
                isEmpty && 'opacity-30'
              )}
            />
          </button>
          <span className="min-w-0 flex-1" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={t('在「{name}」中添加', { name: group.name })}
                onClick={(e) => e.stopPropagation()}
                className={cn(
                  ROW_ACTION,
                  'shrink-0 opacity-0 group-hover/grp:opacity-100 max-md:opacity-100'
                )}
              >
                <Plus className="size-3.5" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-48">
              <DropdownMenuItem onSelect={onAddRequest}>
                <Plus className="size-3.5" />
                {t('添加请求')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onNewSub}>
                <FolderPlus className="size-3.5" />
                {t('新建子分组')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent className="w-48">
        <ContextMenuItem onSelect={onAddRequest}>
          <Plus className="size-3.5" />
          {t('添加请求')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={onNewSub}>
          <FolderPlus className="size-3.5" />
          {t('新建子分组')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={onMove}>
          <FolderInput className="size-3.5" />
          {t('移动到…')}
        </ContextMenuItem>
        <ContextMenuItem onSelect={onRename}>
          <Pencil className="size-3.5" />
          {t('重命名')}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="destructive" onSelect={onDelete}>
          <Trash2 className="size-3.5" />
          {t('删除分组')}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

export { ApiGroupRow }
