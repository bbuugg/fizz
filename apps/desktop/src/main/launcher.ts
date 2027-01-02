/**
 * 桌面悬浮命令面板（uTools 风格的全局快捷键搜索窗）。
 *
 * 独立 BrowserWindow（透明无边框、置顶、不占任务栏），加载同一份渲染产物 +
 * `--fizz-launcher` 参数，由渲染端 `LauncherRoot` 渲染命令面板。全局快捷键在
 * 主进程 `globalShortcut` 注册（渲染端 keydown 只在窗口聚焦时有效），开关与快捷键
 * 偏好由主进程持有并落盘在 `launcher-prefs.json`（设置页经窗口桥读写）。
 *
 * 为什么动作要转发给主窗口：悬浮窗是第二个渲染进程 = 第二份 store 单例 / 第二条
 * 服务端连接（与当年被移除的会话浮窗同一个坑）。这里只做展示与搜索，所有会改动
 * 标签 / 弹窗 / 插件 RPC 的动作经主进程转给主窗口执行（`launcherCommand` →
 * `launcherExecute`），避免两边各自开标签 / 各自弹确认框。
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, BrowserWindow, globalShortcut, ipcMain, screen } from 'electron'
import {
  WINDOW_IPC,
  type DesktopLauncherSettings,
  type DesktopLauncherUpdate,
  type WidgetRect
} from '../shared/window'
import type { LauncherCommand } from '@fizz/agent-kit/shared/lib/launcher-command'

/** 悬浮窗尺寸：命令面板卡片 `sm:max-w-[480px]` + 四周留白（给投影 / 点击遮罩留命中区） */
export const LAUNCHER_WIDTH = 560
export const LAUNCHER_HEIGHT = 600
/** 默认全局快捷键（可在设置 → 通用里修改；Windows 上会从所有程序手里接管它） */
export const DEFAULT_LAUNCHER_ACCELERATOR = 'Alt+Space'

/** 悬浮窗在目标显示器工作区里的位置：水平居中、靠上（约 16% 高度处，夹在 0–160px） */
export function launcherPlacement(workArea: WidgetRect, width = LAUNCHER_WIDTH, height = LAUNCHER_HEIGHT): WidgetRect {
  const clampedWidth = Math.min(width, workArea.width)
  const clampedHeight = Math.min(height, workArea.height)
  const top = workArea.y + Math.min(160, Math.max(0, workArea.height * 0.16))
  return {
    x: Math.round(workArea.x + (workArea.width - clampedWidth) / 2),
    y: Math.round(Math.min(top, workArea.y + workArea.height - clampedHeight)),
    width: clampedWidth,
    height: clampedHeight
  }
}

interface LauncherPrefs {
  enabled: boolean
  accelerator: string
}

function validAccelerator(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const value = raw.trim()
  if (!value || value.length > 100 || /[\x00-\x1f]/.test(value)) return null
  return value
}

function readLauncherPrefs(): LauncherPrefs {
  const fallback: LauncherPrefs = { enabled: true, accelerator: DEFAULT_LAUNCHER_ACCELERATOR }
  try {
    const raw = JSON.parse(readFileSync(prefsPath(), 'utf8')) as Partial<LauncherPrefs>
    return {
      enabled: raw.enabled !== false,
      accelerator: validAccelerator(raw.accelerator) ?? fallback.accelerator
    }
  } catch {
    return fallback
  }
}

function prefsPath(): string {
  return join(app.getPath('userData'), 'launcher-prefs.json')
}

function writeLauncherPrefs(prefs: LauncherPrefs): void {
  try {
    const file = prefsPath()
    writeFileSync(file + '.tmp', JSON.stringify(prefs, null, 2))
    renameSync(file + '.tmp', file)
  } catch (error) {
    console.warn('[desktop] 无法保存悬浮命令面板设置：', error)
  }
}

export interface DesktopLauncherOptions {
  /** 建窗时用的 webPreferences（与主窗口同一份 preload / 隔离设置） */
  preferences: () => Electron.WebPreferences
  /** 加载渲染端入口（dev 走 vite，打包走 asar 里的 index.html） */
  load: (win: BrowserWindow) => void
  /** 把主窗口拉回前台（转发命令前调用） */
  revealMain: () => void
  getMainWindow: () => BrowserWindow | null
  /** 应用是否正在退出（退出时不拦截 close） */
  isQuitting: () => boolean
}

export interface DesktopLauncher {
  create(): void
  toggle(): void
  show(): void
  hide(): void
  dispose(): void
}

export function registerDesktopLauncher(options: DesktopLauncherOptions): DesktopLauncher {
  let launcher: BrowserWindow | null = null
  let registeredAccelerator: string | null = null
  let lastError: string | undefined
  /** 录制新快捷键期间临时挂起全局热键（按键才不会被系统直接截走） */
  let capturing = false
  let prefs = readLauncherPrefs()

  const sendToLauncher = (channel: string, ...args: unknown[]): void => {
    if (!launcher || launcher.isDestroyed() || launcher.webContents.isDestroyed()) return
    launcher.webContents.send(channel, ...args)
  }

  const hide = (): void => {
    if (!launcher || launcher.isDestroyed()) return
    if (launcher.isVisible()) launcher.hide()
  }

  const destroyWindow = (): void => {
    if (launcher && !launcher.isDestroyed()) launcher.destroy()
    launcher = null
  }

  const unregister = (): void => {
    if (!registeredAccelerator) return
    try {
      globalShortcut.unregister(registeredAccelerator)
    } catch {
      // 已注销 / 未注册：忽略
    }
    registeredAccelerator = null
  }

  const tryRegister = (accelerator: string): boolean => {
    if (!validAccelerator(accelerator)) {
      lastError = `快捷键格式无效：${accelerator}`
      return false
    }
    try {
      if (!globalShortcut.register(accelerator, toggle)) {
        lastError = `无法注册全局快捷键 ${accelerator}（可能被其它应用占用，如 PowerToys Run）`
        return false
      }
      registeredAccelerator = accelerator
      lastError = undefined
      return true
    } catch (error) {
      lastError = `快捷键格式无效：${accelerator}`
      console.warn(`[desktop] 注册全局快捷键 ${accelerator} 失败：`, error)
      return false
    }
  }

  const snapshot = (): DesktopLauncherSettings => ({
    enabled: prefs.enabled,
    accelerator: prefs.accelerator,
    registered: prefs.enabled && registeredAccelerator === prefs.accelerator,
    ...(prefs.enabled && lastError ? { error: lastError } : {}),
    defaultAccelerator: DEFAULT_LAUNCHER_ACCELERATOR
  })

  const position = (win: BrowserWindow): void => {
    const cursor = screen.getCursorScreenPoint()
    const area = screen.getDisplayNearestPoint(cursor).workArea
    win.setBounds(launcherPlacement(area))
  }

  const create = (): void => {
    if (launcher && !launcher.isDestroyed()) return
    const win = new BrowserWindow({
      width: LAUNCHER_WIDTH,
      height: LAUNCHER_HEIGHT,
      show: false,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: {
        ...options.preferences(),
        webviewTag: false,
        additionalArguments: ['--fizz-launcher']
      }
    })
    launcher = win
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    // 失焦即收起（点别的窗口 / 切到别的应用）；原生文件对话框弹出时也会先隐藏，
    // 选区结果回来后由转发命令把主窗口拉回前台，流程不受影响。
    win.on('blur', () => {
      if (!win.isDestroyed() && win.isVisible()) win.hide()
    })
    // 系统关闭（Alt+F4 / 任务栏关闭等）只隐藏，真退出时才放行
    win.on('close', (event) => {
      if (options.isQuitting()) return
      event.preventDefault()
      win.hide()
    })
    win.on('closed', () => {
      if (launcher === win) launcher = null
    })
    options.load(win)
  }

  const show = (): void => {
    if (!prefs.enabled) return
    create()
    const win = launcher
    if (!win || win.isDestroyed()) return
    position(win)
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    win.moveTop()
    // 每次唤出让渲染端重挂面板（清空上次的查询 / 页面栈）并聚焦输入框
    sendToLauncher(WINDOW_IPC.launcherShown)
  }

  const toggle = (): void => {
    if (!prefs.enabled) return
    if (launcher && !launcher.isDestroyed() && launcher.isVisible()) hide()
    else show()
  }

  const applyUpdate = (input: DesktopLauncherUpdate): DesktopLauncherSettings => {
    const nextEnabled = typeof input.enabled === 'boolean' ? input.enabled : prefs.enabled
    const requestedAccelerator = input.accelerator === undefined ? undefined : validAccelerator(input.accelerator)
    if (input.accelerator !== undefined && requestedAccelerator === null) {
      lastError = `快捷键格式无效：${String(input.accelerator)}`
      return snapshot()
    }
    const nextAccelerator = requestedAccelerator ?? prefs.accelerator

    if (!nextEnabled) {
      unregister()
      prefs = { enabled: false, accelerator: nextAccelerator }
      writeLauncherPrefs(prefs)
      lastError = undefined
      // 关掉就整窗销毁：不保留第二个渲染进程的连接 / store，重新开启时再建
      destroyWindow()
      return snapshot()
    }

    // 已启用且快捷键没变、也已经注册着：无需动系统热键
    if (prefs.enabled && nextAccelerator === prefs.accelerator && registeredAccelerator === nextAccelerator) {
      lastError = undefined
      return snapshot()
    }

    const previousRegistered = registeredAccelerator
    unregister()
    if (tryRegister(nextAccelerator)) {
      prefs = { enabled: true, accelerator: nextAccelerator }
      writeLauncherPrefs(prefs)
      return snapshot()
    }

    const failure = lastError ?? `无法注册全局快捷键 ${nextAccelerator}`
    // 改键失败时尽量恢复原来那个可用的快捷键，不把用户晾在「两个都不生效」
    if (previousRegistered && previousRegistered !== nextAccelerator && tryRegister(previousRegistered)) {
      lastError = failure
      prefs = { enabled: true, accelerator: previousRegistered }
      writeLauncherPrefs(prefs)
      return snapshot()
    }
    // 首次启用 / 原快捷键也恢复不了：保存新值但标记未注册，设置页显示错误原因
    prefs = { enabled: true, accelerator: nextAccelerator }
    writeLauncherPrefs(prefs)
    lastError = failure
    return snapshot()
  }

  /** 录制快捷键期间临时注销全局热键，结束时恢复 */
  const setCapturing = (next: boolean): void => {
    if (capturing === next) return
    capturing = next
    if (capturing) {
      unregister()
      return
    }
    if (!prefs.enabled || registeredAccelerator === prefs.accelerator) return
    if (!tryRegister(prefs.accelerator)) {
      console.warn(`[desktop] 恢复全局快捷键失败：${lastError ?? prefs.accelerator}`)
    }
  }

  const fromLauncher = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean =>
    !!launcher && !launcher.isDestroyed() && event.sender === launcher.webContents &&
    event.senderFrame === event.sender.mainFrame

  const fromMain = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean => {
    const main = options.getMainWindow()
    return !!main && !main.isDestroyed() && event.sender === main.webContents &&
      event.senderFrame === event.sender.mainFrame
  }

  ipcMain.on(WINDOW_IPC.launcherHide, (event) => {
    if (fromLauncher(event)) hide()
  })

  ipcMain.handle(WINDOW_IPC.launcherVisible, (event) => {
    if (!fromLauncher(event)) return false
    return !!launcher && !launcher.isDestroyed() && launcher.isVisible()
  })

  ipcMain.on(WINDOW_IPC.launcherCommand, (event, command: LauncherCommand) => {
    if (!fromLauncher(event)) return
    if (!command || typeof command !== 'object') return
    hide()
    options.revealMain()
    const main = options.getMainWindow()
    if (main && !main.isDestroyed() && !main.webContents.isDestroyed()) {
      main.webContents.send(WINDOW_IPC.launcherExecute, command)
    }
  })

  ipcMain.on(WINDOW_IPC.launcherLoadPrefs, (event) => {
    event.returnValue = fromMain(event) ? snapshot() : null
  })

  ipcMain.handle(WINDOW_IPC.launcherSavePrefs, (event, input: DesktopLauncherUpdate) => {
    if (!fromMain(event)) throw new Error('Not main window')
    return applyUpdate(input ?? {})
  })

  ipcMain.handle(WINDOW_IPC.launcherCapture, (event, next: boolean) => {
    if (!fromMain(event)) return
    setCapturing(next === true)
  })

  app.whenReady().then(() => {
    if (!prefs.enabled) return
    if (!tryRegister(prefs.accelerator)) {
      console.warn(`[desktop] ${lastError ?? '悬浮命令面板全局快捷键注册失败'}`)
    }
    // 预创建并预加载：首次按快捷键时不至于先看到一个空白窗口
    create()
  })

  app.on('will-quit', () => {
    unregister()
    destroyWindow()
  })

  return {
    create,
    toggle,
    show,
    hide,
    dispose(): void {
      unregister()
      destroyWindow()
    }
  }
}
