"use client";

/**
 * 手机顶栏的面板快捷菜单：不复用 web / desktop 的 `PanelActionsMenu` 浮层菜单，
 * 直接读取同一份面板操作登记表，把菜单渲染成底部动作抽屉。
 */
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, EllipsisVertical, X } from 'lucide-react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { isPluginTabKey } from '@fizz/agent-kit/shared/lib/panel-tabs'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import {
  resolvePanelEntryBadge,
  usePanelActions,
  type PanelActionItem,
  type PanelActionBadgeTone
} from '@fizz/agent-kit/shell/layout/panel-view/panel-actions'
import {
  ACTION_DRAWER_ITEM_CLASS,
  ActionDrawer,
  ActionDrawerContent,
  ActionDrawerItem
} from '@fizz/ui/action-drawer'
import { useHeightTransition } from '@/ui/height-transition'
import { LiquidGlassButton } from '@fizz/ui/liquid-glass'
import { MOBILE_HEADER_GLASS_BUTTON } from '@/app/layout/MobileSubpageHeader'

const BADGE_TONE_CLASS: Record<PanelActionBadgeTone, string> = {
  primary: 'bg-primary text-primary-foreground',
  muted: 'bg-muted-foreground text-background',
  danger: 'bg-destructive text-white'
}

export function MobilePanelActionsMenu({
  tabKey,
  onClosePlugin,
  className,
  triggerClassName
}: {
  tabKey: string | null
  /** 插件标签的显式关闭入口（关闭整个插件标签并过关闭守卫） */
  onClosePlugin?: () => void | Promise<void>
  className?: string
  triggerClassName?: string
}) {
  const tr = useT()
  const items = usePanelActions(tabKey)
  const rootItems: PanelActionItem[] =
    tabKey && isPluginTabKey(tabKey) && onClosePlugin
      ? [
          ...items,
          ...(items.length > 0
            ? [{ kind: 'separator' as const, id: 'close-plugin-page-separator' }]
            : []),
          {
            id: 'close-plugin-page',
            label: tr('关闭插件页面'),
            icon: <X />,
            danger: true,
            onSelect: () => {
              void onClosePlugin()
            }
          }
        ]
      : items
  const [open, setOpen] = useState(false)
  const [stack, setStack] = useState<PanelActionItem[]>([])
  const [direction, setDirection] = useState<'forward' | 'back'>('forward')
  const heightRef = useRef<HTMLDivElement>(null)
  const attachHeight = useHeightTransition(heightRef)

  useEffect(() => {
    setOpen(false)
    setStack([])
    setDirection('forward')
  }, [tabKey])

  if (!tabKey || rootItems.length === 0) return null

  const entryBadge = resolvePanelEntryBadge(rootItems)
  const parent = stack.length > 0 ? stack[stack.length - 1] : null
  const parentAction =
    parent && parent.kind !== 'separator' && parent.kind !== 'label' ? parent : null
  const currentItems = parentAction?.children ?? rootItems
  const title = parentAction?.label ?? tr('面板操作')
  const stackKey = stack.length > 0 ? stack.map((item) => item.id).join('|') : 'root'

  const openLeaf = (item: Extract<PanelActionItem, { kind?: 'item' }>): void => {
    setOpen(false)
    item.onSelect?.()
  }

  const renderItem = (item: PanelActionItem) => {
    if (item.kind === 'separator') return null
    if (item.kind === 'label') {
      return (
        <div
          key={item.id}
          className="px-3 pt-2 pb-1 text-xs font-medium text-muted-foreground"
        >
          {item.label}
        </div>
      )
    }
    const hasChildren = (item.children?.length ?? 0) > 0
    const content = (
      <>
        <span className="flex size-5 shrink-0 items-center justify-center [&_svg]:size-4">
          {item.icon}
        </span>
        <span className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
          <span className="min-w-0 text-left break-words">{item.label}</span>
          {item.hint && (
            <span className="min-w-0 text-left text-xs leading-4 text-muted-foreground">
              {item.hint}
            </span>
          )}
        </span>
        {item.trailing && (
          <span className="ml-auto flex shrink-0 items-center gap-1.5 text-muted-foreground [&_svg]:size-4">
            {item.trailing}
          </span>
        )}
        {hasChildren && <ChevronRight className="size-4 shrink-0 text-muted-foreground" />}
      </>
    )

    if (hasChildren) {
      return (
        <button
          key={item.id}
          type="button"
          disabled={item.disabled}
          className={cn(
            ACTION_DRAWER_ITEM_CLASS,
            item.danger && 'text-destructive hover:bg-destructive/10'
          )}
          onClick={(event) => {
            event.stopPropagation()
            if (item.disabled) return
            setDirection('forward')
            setStack((prev) => [...prev, item])
          }}
        >
          {content}
        </button>
      )
    }

    return (
      <ActionDrawerItem
        key={item.id}
        disabled={item.disabled}
        variant={item.danger ? 'destructive' : undefined}
        onSelect={() => openLeaf(item)}
      >
        {content}
      </ActionDrawerItem>
    )
  }

  return (
    <span className={cn('inline-flex shrink-0', className)}>
      {/* 与左侧返回键同一颗液态玻璃按钮：之前套在 LiquidGlassSurface 里再放普通 button，
          图标颜色 / 圆角 / 边框厚度都和返回键对不上 */}
      <LiquidGlassButton
        tone="contrast"
        aria-label={tr('面板操作')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setDirection('forward')
          setStack([])
          setOpen(true)
        }}
        className={cn(MOBILE_HEADER_GLASS_BUTTON, triggerClassName)}
      >
        <EllipsisVertical aria-hidden className="size-5" />
        {entryBadge?.content ? (
          <span
            aria-label={entryBadge.label}
            title={entryBadge.label}
            className={cn(
              'pointer-events-none absolute -top-0.5 -right-0.5 min-w-4 rounded-full px-1 text-center text-[0.5625rem] leading-4 font-medium tabular-nums',
              BADGE_TONE_CLASS[entryBadge.tone]
            )}
          >
            {entryBadge.content}
          </span>
        ) : null}
      </LiquidGlassButton>

      <ActionDrawer
        title={title}
        cancelLabel={tr('取消')}
        open={open}
        onOpenChange={setOpen}
      >
        <ActionDrawerContent>
          <div ref={attachHeight} className="overflow-hidden">
            <div
              key={stackKey}
              className={cn(
                'animate-in fade-in-0 duration-200 ease-out',
                direction === 'forward' ? 'slide-in-from-right-4' : 'slide-in-from-left-4'
              )}
            >
              {parentAction && (
                <button
                  type="button"
                  className={ACTION_DRAWER_ITEM_CLASS}
                  onClick={(event) => {
                    event.stopPropagation()
                    setDirection('back')
                    setStack((prev) => prev.slice(0, -1))
                  }}
                >
                  <ChevronLeft className="size-4" />
                  {tr('返回')}
                </button>
              )}
              {currentItems.map(renderItem)}
            </div>
          </div>
        </ActionDrawerContent>
      </ActionDrawer>
    </span>
  )
}
