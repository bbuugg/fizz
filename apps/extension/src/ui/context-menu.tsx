/**
 * 手机版右键 / 长按菜单：不再在指针旁弹浮层菜单，统一复用会话长按那套底部动作抽屉
 * （`ActionDrawer`）。桌面端走 `packages/ui` 的同名文件，仍是原地浮层菜单。
 *
 * 调用点（文件树 / Git 更改与历史 / 侧栏等）与桌面共用同一段 JSX，所以这里保持同名
 * 导出与 props 形状；只是渲染从 Popover 换成 Drawer。子菜单在抽屉里就地展开。
 */
import * as React from 'react'
import { cn } from 'cn'
import { CheckIcon, ChevronRightIcon } from 'lucide-react'
import {
  ACTION_DRAWER_ITEM_CLASS,
  ActionDrawer,
  ActionDrawerContent,
  ActionDrawerItem,
  ActionDrawerSeparator,
  ActionDrawerTrigger,
} from './action-drawer'

interface ContextMenuProps {
  children?: React.ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  title?: string
  cancelLabel?: string
}

const ContextMenuOpenContext = React.createContext(false)

function ContextMenu({
  children,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
  title = '',
  cancelLabel = '',
}: ContextMenuProps) {
  const [internalOpen, setInternalOpen] = React.useState(defaultOpen)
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
    <ContextMenuOpenContext.Provider value={open}>
      <ActionDrawer title={title} cancelLabel={cancelLabel} open={open} onOpenChange={setOpen}>
        {children}
      </ActionDrawer>
    </ContextMenuOpenContext.Provider>
  )
}

function ContextMenuTrigger({
  asChild,
  children,
  className,
  ...props
}: React.ComponentProps<'div'> & { asChild?: boolean }) {
  return (
    <ActionDrawerTrigger asChild={asChild} className={className} {...props}>
      {children}
    </ActionDrawerTrigger>
  )
}

interface ContextMenuContentProps {
  children?: React.ReactNode
  className?: string
  finalFocus?: React.ComponentProps<typeof ActionDrawerContent>['finalFocus']
  onClick?: React.MouseEventHandler<HTMLDivElement>
  side?: string
  align?: string
  alignOffset?: number
  sideOffset?: number
  collisionPadding?: unknown
  collisionBoundary?: unknown
  positionerClassName?: string
}

function ContextMenuContent({ children, finalFocus, positionerClassName }: ContextMenuContentProps) {
  return (
    <ActionDrawerContent
      finalFocus={finalFocus}
      overlayClassName={positionerClassName}
      viewportClassName={positionerClassName}
    >
      {children}
    </ActionDrawerContent>
  )
}

type ContextMenuButtonProps = Omit<React.ComponentProps<'button'>, 'onSelect'> & {
  inset?: boolean
  variant?: 'default' | 'destructive'
  onSelect?: (event: React.MouseEvent<HTMLButtonElement>) => void
}

function ContextMenuItem({
  className,
  inset,
  variant = 'default',
  onSelect,
  onClick,
  ...props
}: ContextMenuButtonProps) {
  return (
    <ActionDrawerItem
      {...props}
      className={cn(inset && 'pl-7', className)}
      variant={variant}
      onClick={onClick}
      onSelect={onSelect}
    />
  )
}

function ContextMenuCheckboxItem({
  className,
  children,
  checked,
  inset,
  onSelect,
  onClick,
  ...props
}: ContextMenuButtonProps & { checked?: boolean }) {
  return (
    <ActionDrawerItem
      {...props}
      className={cn(inset && 'pl-7', className)}
      onClick={onClick}
      onSelect={onSelect}
    >
      {children}
      {checked && <CheckIcon className="ml-auto size-4" />}
    </ActionDrawerItem>
  )
}

function ContextMenuRadioItem({
  className,
  children,
  checked,
  inset,
  onSelect,
  onClick,
  ...props
}: ContextMenuButtonProps & { checked?: boolean }) {
  return (
    <ActionDrawerItem
      {...props}
      className={cn(inset && 'pl-7', className)}
      onClick={onClick}
      onSelect={onSelect}
    >
      {children}
      {checked && <CheckIcon className="ml-auto size-4" />}
    </ActionDrawerItem>
  )
}

function ContextMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<'div'> & { inset?: boolean }) {
  return (
    <div
      data-slot="context-menu-label"
      data-inset={inset}
      className={cn('px-3 py-1 text-xs font-medium text-muted-foreground', inset && 'pl-7', className)}
      {...props}
    />
  )
}

function ContextMenuSeparator({
  className: _className,
}: React.ComponentProps<'div'>) {
  return <ActionDrawerSeparator />
}

function ContextMenuShortcut({
  className,
  ...props
}: React.ComponentProps<'span'>) {
  return (
    <span
      data-slot="context-menu-shortcut"
      className={cn('ml-auto text-xs tracking-widest text-muted-foreground', className)}
      {...props}
    />
  )
}

function ContextMenuGroup({ ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="context-menu-group" {...props} />
}

function ContextMenuPortal({ children }: { children?: React.ReactNode }) {
  return <>{children}</>
}

function ContextMenuRadioGroup({ ...props }: React.ComponentProps<'div'>) {
  return <div data-slot="context-menu-radio-group" {...props} />
}

const ContextMenuSubContext = React.createContext({
  open: false,
  setOpen: (_open: boolean) => {},
})

function ContextMenuSub({ children }: { children?: React.ReactNode }) {
  const rootOpen = React.useContext(ContextMenuOpenContext)
  const [open, setOpen] = React.useState(false)
  React.useEffect(() => {
    if (!rootOpen) setOpen(false)
  }, [rootOpen])
  return (
    <ContextMenuSubContext.Provider value={{ open, setOpen }}>
      {children}
    </ContextMenuSubContext.Provider>
  )
}

function ContextMenuSubTrigger({
  className,
  children,
  disabled,
  inset,
  onClick,
  ...props
}: Omit<React.ComponentProps<'button'>, 'onClick'> & {
  inset?: boolean
  onClick?: React.MouseEventHandler<HTMLButtonElement>
}) {
  const { open, setOpen } = React.useContext(ContextMenuSubContext)
  return (
    <button
      {...props}
      type="button"
      disabled={disabled}
      aria-expanded={open}
      className={cn(ACTION_DRAWER_ITEM_CLASS, inset && 'pl-7', className)}
      onClick={(event) => {
        event.stopPropagation()
        onClick?.(event)
        setOpen(!open)
      }}
    >
      {children}
      <ChevronRightIcon className={cn('ml-auto size-4 transition-transform', open && 'rotate-90')} />
    </button>
  )
}

function ContextMenuSubContent({
  className,
  children,
}: {
  className?: string
  children?: React.ReactNode
}) {
  const { open } = React.useContext(ContextMenuSubContext)
  if (!open) return null
  return (
    <div
      data-slot="context-menu-sub-content"
      className={cn('ml-3 flex flex-col border-l border-border pl-2', className)}
    >
      {children}
    </div>
  )
}

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuCheckboxItem,
  ContextMenuRadioItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuGroup,
  ContextMenuPortal,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuRadioGroup,
}
