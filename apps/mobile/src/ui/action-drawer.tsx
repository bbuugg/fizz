/** 长按动作抽屉：只吃标题与操作项，业务侧与桌面菜单共用操作回调。 */
import * as React from 'react'
import { cn } from 'cn'
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from './drawer'
import { createLongPress } from './long-press'
import { usePolymorphic } from './polymorphic'
import { TOUCH_MENU_TRIGGER_CLASS } from './touch-menu'

const ActionDrawerContext = React.createContext({
  open: false,
  setOpen: (_open: boolean) => {},
  title: '',
  cancelLabel: '',
})

export function ActionDrawer({ title, cancelLabel, children }: {
  title: string
  cancelLabel: string
  children: React.ReactNode
}) {
  const [open, setOpen] = React.useState(false)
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

export function ActionDrawerContent({ children }: { children: React.ReactNode; className?: string }) {
  const { title } = React.useContext(ActionDrawerContext)
  return (
    <DrawerContent
      aria-describedby={undefined}
      className="max-h-[80dvh]"
      // 后续动作可能立刻聚焦行内改名框 / 打开确认框，别把焦点抢回原行。
      finalFocus={false}
      onClick={(event) => event.stopPropagation()}
    >
      <DrawerHeader><DrawerTitle className="truncate">{title}</DrawerTitle></DrawerHeader>
      {/* 底部不再放「取消」按钮：下拉 / 点遮罩 / 返回键都能收，列表直接到底 */}
      <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-4">{children}</div>
    </DrawerContent>
  )
}

export function ActionDrawerItem({ onSelect, variant, className, ...props }:
  Omit<React.ComponentProps<'button'>, 'onSelect'> & {
    onSelect?: () => void
    variant?: 'default' | 'destructive'
  }) {
  const { setOpen } = React.useContext(ActionDrawerContext)
  return (
    <button
      {...props}
      type="button"
      className={cn(
        'flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 [&_svg]:shrink-0',
        variant === 'destructive' && 'text-destructive hover:bg-destructive/10',
        className,
      )}
      onClick={() => {
        setOpen(false)
        onSelect?.()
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
