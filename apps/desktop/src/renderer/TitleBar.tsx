import { useEffect, useState, type ReactNode } from 'react'
import { Copy, Minus, Monitor, Square, X } from 'lucide-react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import type { ShellChromeSlots } from '@fizz/agent-kit/shell/layout/WorkspaceLayout'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@fizz/ui/dropdown-menu'

// 主进程在 macOS 使用 hiddenInset，保留系统交通灯。其余平台使用三颗 44px 按钮。
const IS_MAC = /mac/i.test(navigator.platform || navigator.userAgent)
const BUTTON_WIDTH = 44
export const desktopChrome: ShellChromeSlots = {
  statusMenuView: <ViewMenuItems />,
  trafficLightsWidth: IS_MAC ? 76 : 0,
  windowControls: IS_MAC ? null : <WindowControls />,
  windowControlsWidth: IS_MAC ? 0 : BUTTON_WIDTH * 3
}

const ZOOM_HINTS = IS_MAC
  ? { in: '⌘=', out: '⌘-', reset: '⌘0' }
  : { in: 'Ctrl+=', out: 'Ctrl+-', reset: 'Ctrl+0' }

/** 底部状态栏左下角菜单里的「视图」子菜单（原先是原生标题栏的独立菜单）。 */
export function ViewMenuItems() {
  const t = useT()
  const [fullScreen, setFullScreen] = useState(false)
  const [onTop, setOnTop] = useState(() => window.fizzWindow.loadMainAlwaysOnTop())

  // F11 由主进程拦截，菜单跟随窗口广播。
  useEffect(() => {
    void window.fizzWindow.isFullScreen().then(setFullScreen)
    return window.fizzWindow.onFullScreenChange(setFullScreen)
  }, [])

  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Monitor className="size-4" />
        {t('视图')}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-44">
        {(['in', 'out', 'reset'] as const).map((action) => (
          <DropdownMenuItem key={action} onSelect={() => void window.fizzWindow.zoom(action)}>
            {t({ in: '放大', out: '缩小', reset: '重置缩放' }[action])}
            <DropdownMenuShortcut>{ZOOM_HINTS[action]}</DropdownMenuShortcut>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void window.fizzWindow.toggleFullScreen()}>
          {fullScreen ? t('退出全屏') : t('全屏')}
          <DropdownMenuShortcut>F11</DropdownMenuShortcut>
        </DropdownMenuItem>
        <DropdownMenuCheckboxItem
          // 对勾放右侧并与其它项的快捷键列对齐；默认在左侧会给文字多让 24px，导致左缘不齐
          className="pl-2! pr-8! [&>span:first-child]:left-auto [&>span:first-child]:right-2"
          checked={onTop}
          onCheckedChange={(checked) => {
            setOnTop(checked === true)
            void window.fizzWindow.setMainAlwaysOnTop(checked === true)
          }}
        >
          {t('窗口置顶')}
        </DropdownMenuCheckboxItem>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

function WindowControls() {
  const t = useT()
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    void window.fizzWindow.isMaximized().then(setMaximized)
    return window.fizzWindow.onMaximizedChange(setMaximized)
  }, [])

  return (
    // 模态弹窗可能禁止 body 接收点击，窗口控制仍需可用。
    <div className="app-no-drag pointer-events-auto flex h-full items-stretch">
      <TitleBarButton title={t('最小化')} onClick={() => void window.fizzWindow.minimize()}>
        <Minus className="size-3.5" />
      </TitleBarButton>
      <TitleBarButton title={maximized ? t('还原') : t('最大化')} onClick={() => void window.fizzWindow.toggleMaximize()}>
        {maximized ? <Copy className="size-3" /> : <Square className="size-3" />}
      </TitleBarButton>
      <TitleBarButton title={t('关闭')} destructive onClick={() => void window.fizzWindow.close()}>
        <X className="size-3.5" />
      </TitleBarButton>
    </div>
  )
}

function TitleBarButton({ title, destructive, onClick, children }: {
  title: string
  destructive?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button" title={title} aria-label={title} onClick={onClick}
      style={{ width: BUTTON_WIDTH }}
      className={`flex items-center justify-center text-muted-foreground transition-colors ${
        destructive ? 'hover:bg-destructive hover:text-white' : 'hover:bg-foreground/10 hover:text-foreground'
      }`}
    >
      {children}
    </button>
  )
}
