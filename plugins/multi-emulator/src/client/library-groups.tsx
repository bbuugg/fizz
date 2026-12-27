/** 与主机侧栏一致的可独立折叠分组；菜单是拖放的键盘与触屏替代入口。 */
import { useId, useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Button } from '@fizz/ui/button'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from '@fizz/ui/context-menu'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@fizz/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@fizz/ui/dropdown-menu'
import { Input } from '@fizz/ui/input'
import { Label } from '@fizz/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@fizz/ui/select'
import { ChevronRight, Folder, FolderOpen, FolderPlus, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { groupOptions, type RomGroup, type RomOrganization } from '../groups'
import type { SavedRom } from '../library'
import type { LibraryBranch, LibraryGroupNode } from './library-tree'
import type { MessageKey } from './messages'

type Translate = (key: MessageKey, vars?: Record<string, string | number>) => string
export type GroupEditor = { id?: string; name: string; parentId?: string }
const TOP = '__top__'
const SUB_TREE = 'ml-3.5 flex flex-col gap-0.5 border-l border-border pl-2.5'
const ACTION = 'rounded p-1 text-muted-foreground hover:bg-foreground/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:p-1.5'

export function LibraryGroupTree({ tree, searching, organization, disabled, tr, renderEntry, onNew, onEdit, onDelete, onMove }: {
  tree: LibraryBranch
  searching: boolean
  organization: RomOrganization
  disabled: boolean
  tr: Translate
  renderEntry: (entry: SavedRom) => ReactNode
  onNew: (parentId: string) => void
  onEdit: (group: RomGroup) => void
  onDelete: (group: RomGroup) => void
  onMove: (id: string, groupId: string | null) => void
}) {
  const prefix = useId()
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set())
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  // 仅接受此侧栏发起的 ROM 拖动；不读取任意外部 dataTransfer 内容。
  const dragging = useRef<string | null>(null)
  function dropProps(target: string | null) {
    const key = target ?? TOP
    return {
      onDragOver: (event: DragEvent) => {
        if (disabled || !dragging.current) return
        event.preventDefault()
        event.stopPropagation()
        event.dataTransfer.dropEffect = 'move'
        setDropTarget(key)
      },
      onDragLeave: (event: DragEvent) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(current => current === key ? null : current)
      },
      onDrop: (event: DragEvent) => {
        if (disabled || !dragging.current) return
        event.preventDefault()
        event.stopPropagation()
        const id = dragging.current
        dragging.current = null
        setDropTarget(null)
        if (target) setExpanded(current => new Set(current).add(target))
        onMove(id, target)
      }
    }
  }
  function game(entry: SavedRom) {
    return <li key={entry.id} draggable={!disabled}
      onDragStart={event => {
        if (disabled) { event.preventDefault(); return }
        dragging.current = entry.id
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('application/x-fizz-emulator-rom', entry.id)
      }}
      onDragEnd={() => { dragging.current = null; setDropTarget(null) }}>
      {renderEntry(entry)}
    </li>
  }
  function groupNode(node: LibraryGroupNode): ReactNode {
    const { group } = node
    const open = searching || expanded.has(group.id)
    const Icon = open ? FolderOpen : Folder
    const contentId = `${prefix}-${group.id}`
    const actions = [
      { key: '新建子分组' as const, Icon: FolderPlus, run: () => { setExpanded(current => new Set(current).add(group.id)); onNew(group.id) } },
      { key: '编辑分组' as const, Icon: Pencil, run: () => onEdit(group) },
      { key: '删除分组' as const, Icon: Trash2, run: () => onDelete(group) }
    ]
    return <li key={group.id}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div {...dropProps(group.id)} className={`group/grp relative flex min-w-0 items-center rounded-md text-foreground transition-colors hover:bg-primary-soft${dropTarget === group.id ? ' bg-primary-soft ring-1 ring-ring' : ''}`}>
            <button type="button" aria-expanded={open} aria-controls={contentId}
              onClick={() => setExpanded(current => { const next = new Set(current); if (next.has(group.id)) next.delete(group.id); else next.add(group.id); return next })}
              className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <Icon className="size-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate text-[0.84375rem] leading-5">{group.name}</span>
              <ChevronRight aria-hidden="true" className={`size-3.5 shrink-0 transition-transform motion-reduce:transition-none${open ? ' rotate-90' : ''}`} />
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button type="button" disabled={disabled} className={`${ACTION} mr-1 shrink-0 opacity-0 group-hover/grp:opacity-100 group-focus-within/grp:opacity-100 [@media(hover:none)]:opacity-100`} aria-label={tr('分组操作：{name}', { name: group.name })}>
                  <MoreHorizontal className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {actions.map(action => <DropdownMenuItem key={action.key} onSelect={action.run}><action.Icon className="size-3.5" />{tr(action.key)}</DropdownMenuItem>)}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          {actions.map(action => <ContextMenuItem key={action.key} disabled={disabled} onSelect={action.run}><action.Icon className="size-3.5" />{tr(action.key)}</ContextMenuItem>)}
        </ContextMenuContent>
      </ContextMenu>
      <div id={contentId} inert={!open} aria-hidden={!open} className="grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none" style={{ gridTemplateRows: open ? '1fr' : '0fr' }}>
        <div className="min-h-0 overflow-hidden">
          <ul role="list" className={SUB_TREE}>
            {node.groups.map(groupNode)}
            {node.entries.map(game)}
            {!node.groups.length && !node.entries.length && <li className="px-2 py-1.5 text-xs text-muted-foreground">{tr('空分组')}</li>}
          </ul>
        </div>
      </div>
    </li>
  }
  // Safari 会移除 flex / 无标记列表的语义，显式保留列表角色。
  return <ul role="list" className="flex flex-col gap-0.5" aria-label={tr('游戏库')}>
    {tree.groups.map(groupNode)}
    {organization.groups.length > 0 && <li {...dropProps(null)} className={`rounded-md px-2 py-1.5 text-xs text-muted-foreground${dropTarget === TOP ? ' bg-primary-soft ring-1 ring-ring' : ''}`}>{tr('未分组')}</li>}
    {tree.entries.map(game)}
  </ul>
}

export function LibraryGroupDialog({ editor, groups, busy, tr, onChange, onSave, onClose }: {
  editor: GroupEditor | null
  groups: RomGroup[]
  busy: boolean
  tr: Translate
  onChange: (editor: GroupEditor) => void
  onSave: () => void
  onClose: () => void
}) {
  const id = useId()
  const options = groupOptions(groups, editor?.id)
  const items = { [TOP]: tr('顶级分组'), ...Object.fromEntries(options.map(group => [group.id, group.name])) }
  return <Dialog open={editor !== null} onOpenChange={open => { if (!open && !busy) onClose() }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader>
        <DialogTitle>{tr(editor?.id ? '编辑分组' : '新建分组')}</DialogTitle>
        <DialogDescription>{tr('按喜好整理游戏，分组与游戏归属保存在服务端。')}</DialogDescription>
      </DialogHeader>
      {editor && <form className="flex flex-col gap-4" onSubmit={event => { event.preventDefault(); if (!busy && editor.name.trim()) onSave() }}>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-name`}>{tr('分组名称')}</Label>
          <Input id={`${id}-name`} variant="muted" autoFocus required maxLength={80} value={editor.name} disabled={busy} onChange={event => onChange({ ...editor, name: event.target.value })} />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-parent`}>{tr('上级分组')}</Label>
          <Select items={items} value={editor.parentId ?? TOP} onValueChange={value => onChange({ ...editor, parentId: value === TOP || !value ? undefined : value })} disabled={busy}>
            <SelectTrigger id={`${id}-parent`} variant="muted" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={TOP}>{tr('顶级分组')}</SelectItem>
              {options.map(group => <SelectItem key={group.id} value={group.id}>{`${'　'.repeat(group.depth)}${group.name}`}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={onClose}>{tr('取消')}</Button>
          <Button type="submit" disabled={busy || !editor.name.trim()}>{tr(busy ? '正在处理…' : '保存')}</Button>
        </DialogFooter>
      </form>}
    </DialogContent>
  </Dialog>
}
