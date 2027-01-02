/**
 * 本地文件管理器的回收站视图（只有本地有）。
 *
 * 与共享浏览器同形：工具栏 + 图标操作栏 + 单 Radix 菜单根 + 底部进度，但不复用
 * `FileBrowser` —— 回收站的条目是 `FmTrashItem`（id 空间不是路径），动作只有还原 /
 * 彻底删除 / 清空，硬塞进通用浏览器只会让共享层到处长分支。
 */
import { useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { FolderDown, ListChecks, Loader2, RefreshCw, RotateCcw, Trash2, X } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Checkbox } from '@fizz/ui/checkbox'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger
} from '@fizz/ui/context-menu'
import type { FmTrashItem } from '@fizz/workspace'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { LinkIcon } from '@fizz/agent-kit/features/file-browser/LinkIcon'
import { ConfirmDialog } from '@fizz/agent-kit/features/file-browser/browser-dialogs'
import {
  ToolButton
} from '@fizz/agent-kit/features/file-browser/browser-tile'
import { TrashMenuItems } from '@fizz/agent-kit/features/file-browser/browser-menus'
import { BrowserSelectionBar } from '@fizz/agent-kit/features/file-browser/browser-selection-bar'
import {
  formatSize,
  formatTime,
  iconOf,
  kindOf
} from '@fizz/agent-kit/features/file-browser/file-kind'
import type { TrashController } from '@fizz/agent-kit/features/file-manager/use-trash'

type ConfirmState = null | { kind: 'empty' } | { kind: 'delete'; ids: string[] }

export function TrashView({
  trash,
  onBack
}: {
  trash: TrashController
  onBack: () => void
}): React.JSX.Element {
  const tr = useT()
  const [confirm, setConfirm] = useState<ConfirmState>(null)
  const [menuTarget, setMenuTarget] = useState<FmTrashItem | null>(null)

  const selectedItems = trash.items.filter((item) => trash.selected.has(item.id))
  const count = selectedItems.length

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    const mod = event.ctrlKey || event.metaKey
    if (mod && event.key.toLowerCase() === 'a') {
      event.preventDefault()
      trash.selectAll()
      return
    }
    if (event.key === 'Delete' && selectedItems.length) {
      event.preventDefault()
      setConfirm({ kind: 'delete', ids: selectedItems.map((item) => item.id) })
      return
    }
    if (event.key === 'Escape') trash.clearSelection()
  }

  const onContextMenu = (event: React.MouseEvent<HTMLDivElement>): void => {
    const el = (event.target as HTMLElement).closest<HTMLElement>('[data-fb-tid]')
    const id = el?.dataset.fbTid
    const item = id ? trash.items.find((entry) => entry.id === id) : undefined
    if (item) {
      if (!trash.selected.has(item.id)) trash.setSelected(new Set([item.id]))
      setMenuTarget(item)
      return
    }
    setMenuTarget(null)
  }

  const menuIds = menuTarget
    ? trash.selected.has(menuTarget.id)
      ? selectedItems.map((item) => item.id)
      : [menuTarget.id]
    : []

  return (
    <div className="@container/file-browser flex h-full min-h-0 flex-col bg-background">
      <div className="flex flex-wrap shrink-0 items-center gap-1 px-2 py-1.5 @2xl/file-browser:flex-nowrap">
        <span className="shrink-0 text-xs font-medium text-muted-foreground">{tr('回收站')}</span>
        <ToolButton
          icon={<RefreshCw className={cn('size-4', trash.loading && 'animate-spin')} />}
          label={tr('刷新')}
          onClick={() => void trash.reload()}
        />
        <div className="mx-0 flex basis-full min-w-24 flex-1 items-center gap-1.5 overflow-x-auto rounded-md bg-secondary/60 px-2 py-1 @2xl/file-browser:basis-auto @2xl/file-browser:mx-1">
          <Trash2 className="size-3.5 shrink-0 text-amber-500" />
          <span className="text-xs font-medium">{tr('回收站')}</span>
        </div>
        <Button
          variant="ghost"
          size="sm"
          className="shrink-0 gap-1.5"
          disabled={!trash.items.length}
          onClick={() => setConfirm({ kind: 'empty' })}
        >
          <Trash2 className="size-3.5" />
          {tr('清空回收站')}
        </Button>
        <ToolButton icon={<FolderDown className="size-4" />} label={tr('回到文件')} onClick={onBack} />
      </div>

      <BrowserSelectionBar
        count={count}
        label={tr('{deleted} 项已删除 · 选中 {selected}', { deleted: trash.items.length, selected: count })}
        actions={[
          {
            key: 'restore',
            icon: <RotateCcw className="size-3.5" />,
            label: tr('还原选中项'),
            disabled: !count,
            onClick: () => void trash.restore(selectedItems.map((item) => item.id))
          },
          {
            key: 'delete',
            icon: <Trash2 className="size-3.5" />,
            label: tr('彻底删除（不可恢复）'),
            disabled: !count,
            danger: true,
            dividerBefore: true,
            onClick: () =>
              setConfirm({ kind: 'delete', ids: selectedItems.map((item) => item.id) })
          },
          {
            key: 'clear',
            icon: <X className="size-3.5" />,
            label: tr('取消选择'),
            disabled: !count,
            dividerBefore: true,
            onClick: trash.clearSelection
          }
        ]}
      />

      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div
            tabIndex={0}
            autoFocus
            className="relative min-h-0 flex-1 overflow-auto outline-none"
            onKeyDown={onKeyDown}
            onContextMenu={onContextMenu}
          >
            {trash.error ? (
              <div className="mx-4 mt-10 flex flex-col items-center gap-3 rounded-md border border-dashed border-destructive/40 px-4 py-6 text-center text-sm text-destructive">
                <span>{trash.error}</span>
                <Button variant="outline" size="sm" onClick={() => void trash.reload()}>
                  <RefreshCw className="size-3.5" />
                  {tr('重试')}
                </Button>
              </div>
            ) : trash.loading && trash.items.length === 0 ? (
              <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" />
                {tr('正在读取回收站…')}
              </div>
            ) : trash.items.length === 0 ? (
              <div className="mx-4 mt-10 rounded-md border border-dashed border-border px-4 py-8 text-center text-xs text-muted-foreground">
                {tr('回收站是空的。')}
              </div>
            ) : (
              <div className="flex flex-col">
                {trash.items.map((item) => (
                  <TrashRow
                    key={item.id}
                    item={item}
                    selected={trash.selected.has(item.id)}
                    onSelect={(event) => trash.selectItem(item.id, event)}
                    onRestore={() => void trash.restore([item.id])}
                  />
                ))}
              </div>
            )}
          </div>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-56">
          {menuTarget ? (
            <TrashMenuItems
              count={menuIds.length}
              onRestore={() => void trash.restore(menuIds)}
              onDelete={() => setConfirm({ kind: 'delete', ids: menuIds })}
            />
          ) : (
            <>
              <ContextMenuItem onSelect={() => void trash.reload()}>
                <RefreshCw className="size-3.5" />
                {tr('刷新')}
              </ContextMenuItem>
              <ContextMenuItem onSelect={trash.selectAll} disabled={!trash.items.length}>
                <ListChecks className="size-3.5" />
                {tr('全选')}
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem
                onSelect={() => setConfirm({ kind: 'empty' })}
                disabled={!trash.items.length}
                className="text-destructive"
              >
                <Trash2 className="size-3.5" />
                {tr('清空回收站')}
              </ContextMenuItem>
            </>
          )}
        </ContextMenuContent>
      </ContextMenu>


      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.kind === 'empty' ? tr('清空回收站？') : tr('彻底删除选中项？')}
        description={
          confirm?.kind === 'empty'
            ? tr('回收站里的所有东西都会被永久删除，无法恢复。')
            : tr('这一步不进回收站，删掉就找不回来了。')
        }
        extra={
          confirm?.kind === 'delete'
            ? selectedItems
                .filter((item) => (confirm.ids ?? []).includes(item.id))
                .map((item) => `${item.name}  ←  ${item.originalPath}`)
                .join('\n')
            : undefined
        }
        confirmText={confirm?.kind === 'empty' ? tr('清空') : tr('彻底删除')}
        onOpenChange={(open) => !open && setConfirm(null)}
        onConfirm={() => {
          if (!confirm) return
          if (confirm.kind === 'empty') void trash.empty()
          else void trash.deleteForever(confirm.ids)
        }}
      />
    </div>
  )
}

/** 回收站里的一行（结构与普通文件行差不多，但操作是「还原 / 彻底删除」） */
function TrashRow({
  item,
  selected,
  onSelect,
  onRestore
}: {
  item: FmTrashItem
  selected: boolean
  onSelect: (event: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean }) => void
  onRestore: () => void
}): React.JSX.Element {
  const { Icon, className } = iconOf(kindOf(item.name, item.isDir), item.isDir)
  return (
    <div
      data-fb-tid={item.id}
      data-fb-id=""
      className={cn(
        'flex cursor-pointer items-center gap-3 px-3 py-1.5',
        selected ? 'bg-primary/10' : 'hover:bg-secondary/60'
      )}
      onClick={(event) => onSelect(event)}
      onDoubleClick={onRestore}
    >
      <Checkbox
        className="shrink-0"
        checked={selected}
        onClick={(event) => event.stopPropagation()}
        onCheckedChange={() => onSelect({ ctrlKey: true, metaKey: false, shiftKey: false })}
      />
      <LinkIcon entry={{ ...item, path: item.originalPath }}>
        <Icon className={cn('size-4 shrink-0', className)} />
      </LinkIcon>
      <span className="min-w-0 flex-1 truncate text-sm">{item.name}</span>
      <span className="hidden min-w-0 max-w-56 truncate font-mono text-[10px] text-muted-foreground sm:block">
        {item.originalPath}
      </span>
      <span className="w-28 shrink-0 text-xs text-muted-foreground">
        {formatTime(item.deletedAt)}
      </span>
      <span className="w-16 shrink-0 text-right font-mono text-xs text-muted-foreground">
        {item.isDir ? '-' : formatSize(item.size)}
      </span>
    </div>
  )
}
