"use client";

/**
 * 面板操作入口：标签条右端（以及手机顶栏）那颗**唯一**的菜单入口。
 *
 * 入口与自动布局共用 `PanelMenuTrigger`，列表直接复用 `PickerPanel`（与分支 / 工作区
 * 选择器同一套面板原语），不再走自定义的 PullOutMenu 动画。多级菜单沿用分支选择器
 * 的「钻入 + 顶部返回」交互。
 *
 * 菜单内容不在这里写死 —— 按 `tabKey` 从登记表取（见 `panel-actions.ts`）：哪个面板
 * 登记了自己的操作项，切到它时就显示它的菜单；没有登记就整颗隐藏。
 */
import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Ellipsis } from 'lucide-react'
import { Popover } from '@fizz/ui/popover'
import { PickerItem, PickerLabel, PickerList, PickerPanel } from '@fizz/ui/picker-panel'
import { PanelMenuTrigger } from '@fizz/agent-kit/shared/components/PanelMenuTrigger'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import {
  resolvePanelEntryBadge,
  usePanelActions,
  type PanelActionItem
} from './panel-actions'

export type PanelActionsMenuProps = {
  tabKey: string | null
  className?: string
  triggerClassName?: string
}

export function PanelActionsMenu({ tabKey, className, triggerClassName }: PanelActionsMenuProps) {
  const tr = useT()
  const items = usePanelActions(tabKey)
  const [open, setOpen] = useState(false)
  /** 已钻入的父级菜单栈；空 = 根级列表 */
  const [stack, setStack] = useState<PanelActionItem[]>([])

  // 切标签就收起并回到根级：不会拿上一个标签的菜单项继续显示
  useEffect(() => {
    setOpen(false)
    setStack([])
  }, [tabKey])

  if (!tabKey || items.length === 0) return null

  const entryBadge = resolvePanelEntryBadge(items)
  const parent = stack.length > 0 ? stack[stack.length - 1] : null
  const parentAction =
    parent && parent.kind !== 'separator' && parent.kind !== 'label' ? parent : null
  const currentItems = parentAction?.children ?? items

  const renderItem = (item: PanelActionItem) => {
    if (item.kind === 'separator') {
      return <div key={item.id} role="separator" className="mx-2.5 my-1 h-px bg-border" />
    }
    if (item.kind === 'label') {
      return <PickerLabel key={item.id}>{item.label}</PickerLabel>
    }
    const hasChildren = (item.children?.length ?? 0) > 0
    const trailing =
      item.trailing || hasChildren ? (
        <span className="flex items-center gap-1.5">
          {item.trailing}
          {hasChildren ? <ChevronRight className="size-3.5 text-muted-foreground" /> : null}
        </span>
      ) : undefined
    return (
      <PickerItem
        key={item.id}
        value={item.id}
        icon={item.icon}
        hint={item.hint}
        action={trailing}
        reserveCheck={false}
        disabled={item.disabled}
        className={cn(item.danger && 'text-destructive [&_svg]:text-destructive')}
        onSelect={() => {
          if (item.disabled) return
          if (hasChildren) {
            setStack((prev) => [...prev, item])
            return
          }
          setOpen(false)
          setStack([])
          item.onSelect?.()
        }}
      >
        {item.label}
      </PickerItem>
    )
  }

  const header = parentAction ? (
    <div className="flex items-center gap-1.5 px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
      <button
        type="button"
        aria-label={tr('返回')}
        title={tr('返回')}
        onClick={() => setStack((prev) => prev.slice(0, -1))}
        className="flex size-6 shrink-0 items-center justify-center rounded-md transition-colors hover:bg-foreground/10 hover:text-foreground"
      >
        <ChevronLeft className="size-4" />
      </button>
      <span className="min-w-0 flex-1 truncate">{parentAction.label}</span>
    </div>
  ) : undefined

  return (
    <span className={cn('inline-flex shrink-0', className)}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) setStack([])
        }}
      >
        <PanelMenuTrigger
          label={tr('面板操作')}
          icon={<Ellipsis className="size-4" />}
          triggerClassName={triggerClassName}
          badge={entryBadge?.content}
          badgeTone={entryBadge?.tone}
          badgeLabel={entryBadge?.label}
        />
        <PickerPanel side="bottom" align="end" sideOffset={6} collisionPadding={8} header={header}>
          <PickerList key={parentAction?.id ?? 'root'}>{currentItems.map(renderItem)}</PickerList>
        </PickerPanel>
      </Popover>
    </span>
  )
}
