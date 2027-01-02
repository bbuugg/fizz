/** 长按动作抽屉：只吃标题与操作项，业务侧与桌面菜单共用操作回调。 */
import * as React from 'react'
import { cn } from 'cn'
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from './drawer'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { createLongPress } from './long-press'
import { usePolymorphic } from './polymorphic'
import { TOUCH_MENU_TRIGGER_CLASS } from './touch-menu'

const ActionDrawerContext = React.createContext({
  open: false,
  setOpen: (_open: boolean) => {},
  title: '',
  cancelLabel: '',
})

export function ActionDrawer({ title, cancelLabel, children, open: controlledOpen, onOpenChange }: {
  title: string
  cancelLabel: string
  children: React.ReactNode
  /** 受控开关（文件树的「更多操作」按钮与长按共用一个抽屉）；不传则自持 */
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  const [internalOpen, setInternalOpen] = React.useState(false)
  const open = controlledOpen ?? internalOpen
  const openRef = React.useRef(open)
  openRef.current = open
  const controlledRef = React.useRef(controlledOpen !== undefined)
  controlledRef.current = controlledOpen !== undefined
  const onOpenChangeRef = React.useRef(onOpenChange)
  onOpenChangeRef.current = onOpenChange
  const setOpen = React.useCallback((next: boolean) => {
    if (!controlledRef.current) setInternalOpen(next)
    if (openRef.current !== next) {
      openRef.current = next
      onOpenChangeRef.current?.(next)
    }
  }, [])
  return (
    <ActionDrawerContext.Provider value={{ open, setOpen, title, cancelLabel }}>
      <Drawer open={open} onOpenChange={setOpen}>
        {children}
      </Drawer>
    </ActionDrawerContext.Provider>
  )
}

export function ActionDrawerTrigger({ asChild, children, className, ...props }:
  React.ComponentProps<'div'> & { asChild?: boolean }) {
  const { open, setOpen } = React.useContext(ActionDrawerContext)
  const press = React.useMemo(() => createLongPress(() => setOpen(true)), [setOpen])
  React.useEffect(() => () => press.cancel(), [press])

  return usePolymorphic('div', asChild, children, {
    ...props,
    className: cn(TOUCH_MENU_TRIGGER_CLASS, className),
    'aria-haspopup': 'dialog',
    'aria-expanded': open,
    onTouchStart: (event: React.TouchEvent) => {
      const touch = event.touches[0]
      if (event.touches.length !== 1 || !touch ||
        (event.target as Element).closest('input, textarea, [contenteditable="true"]')) {
        press.cancel()
        return
      }
      press.start(touch.clientX, touch.clientY)
    },
    onTouchMove: (event: React.TouchEvent) => {
      const touch = event.touches[0]
      if (touch) press.move(touch.clientX, touch.clientY)
    },
    onTouchEnd: press.cancel,
    onTouchCancel: press.cancel,
    onClickCapture: (event: React.MouseEvent) => {
      if (!press.consumeClick()) return
      event.preventDefault()
      event.stopPropagation()
    },
    onContextMenu: (event: React.MouseEvent) => {
      if ((event.target as Element).closest('input, textarea, [contenteditable="true"]')) return
      event.preventDefault()
      press.trigger()
    },
  })
}

export function ActionDrawerContent({
  children,
  finalFocus = false,
  overlayClassName,
  viewportClassName,
}: {
  children: React.ReactNode
  className?: string
  finalFocus?: React.ComponentProps<typeof DrawerContent>['finalFocus']
  overlayClassName?: string
  viewportClassName?: string
}) {
  const tr = useT()
  const { title } = React.useContext(ActionDrawerContext)
  return (
    <DrawerContent
      aria-describedby={undefined}
      className="max-h-[80dvh]"
      // 后续动作可能立刻聚焦行内改名框 / 打开确认框，别把焦点抢回原行。
      finalFocus={finalFocus}
      overlayClassName={overlayClassName}
      viewportClassName={viewportClassName}
      onClick={(event) => event.stopPropagation()}
    >
      {title ? (
        <DrawerHeader>
          <DrawerTitle key={title} className="slide-swap truncate">
            {title}
          </DrawerTitle>
        </DrawerHeader>
      ) : (
        <DrawerTitle className="sr-only">{tr('操作')}</DrawerTitle>
      )}
      {/* 底部不再放「取消」按钮：下拉 / 点遮罩 / 返回键都能收，列表直接到底 */}
      <div className={cn('min-h-0 overflow-y-auto overscroll-contain px-4 pb-4', !title && 'pt-2')}>
        {children}
      </div>
    </DrawerContent>
  )
}

export const ACTION_DRAWER_ITEM_CLASS =
  'flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0'

export function ActionDrawerItem({ onSelect, onClick, variant, className, ...props }:
  Omit<React.ComponentProps<'button'>, 'onSelect'> & {
    onSelect?: (event: React.MouseEvent<HTMLButtonElement>) => void
    variant?: 'default' | 'destructive'
  }) {
  const { setOpen } = React.useContext(ActionDrawerContext)
  return (
    <button
      {...props}
      type="button"
      className={cn(
        ACTION_DRAWER_ITEM_CLASS,
        variant === 'destructive' && 'text-destructive hover:bg-destructive/10',
        className,
      )}
      onClick={(event) => {
        setOpen(false)
        onClick?.(event)
        onSelect?.(event)
      }}
    />
  )
}

/**
 * 抽屉里菜单项之间不画分割线（桌面右键菜单仍用自己的 `ContextMenuSeparator`）。
 * 调用点与桌面菜单共用同一段 JSX，这里保留同名导出、渲染为空。
 */
export function ActionDrawerSeparator() {
  return null
}
