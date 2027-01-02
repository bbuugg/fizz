/**
 * 桌面悬浮命令面板（uTools 风格的全局快捷键搜索窗）。
 *
 * 窗口本身是桌面窗口管理器（`desktop-widgets.ts`）里的一个**宿主内置窗口规格**
 * （`host:launcher`）：创建、preload 隔离、隐藏/失焦收起、系统关闭拦截、崩溃/加载
 * 失败回收、多屏 refit、退出清理全部复用管理器的统一生命周期，不在本文件另起
 * BrowserWindow。这里只负责悬浮面板独有的事情：
 * - 全局快捷键的开关 / 改键 / 录制挂起（`launcher-prefs.json`）
 * - 承载渲染端命令面板，并把选中的动作转发给主窗口执行（`launcherCommand` →
 *   `launcherExecute`）
 *
 * 为什么动作要转发给主窗口：悬浮窗是第二个渲染进程 = 第二份 store 单例 / 第二条
 * 服务端连接（与当年被移除的会话浮窗同一个坑）。它只做展示与搜索，动作归主窗口。
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { app, globalShortcut, ipcMain, type BrowserWindow } from 'electron'
import {
  WINDOW_IPC,
  type DesktopLauncherSettings,
  type DesktopLauncherUpdate,
  type WidgetRect
} from '../shared/window'
import type { LauncherCommand } from '@fizz/agent-kit/shared/lib/launcher-command'
import type { DesktopWindowManager } from './desktop-widgets'

/** 悬浮窗尺寸：命令面板卡片 `sm:max-w-[480px]` + 四周留白（给投影 / 点击遮罩留命中区） */
export const LAUNCHER_WIDTH = 560
export const LAUNCHER_HEIGHT = 600
/** 默认全局快捷键（可在设置 → 通用里修改；Windows 上会从所有程序手里接管它） */
export const DEFAULT_LAUNCHER_ACCELERATOR = 'Alt+Space'
/** 在桌面窗口管理器里注册的宿主窗口 key */
const LAUNCHER_WINDOW_KEY = 'host:launcher'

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

function prefsPath(): string {
  return join(app.getPath('userData'), 'launcher-prefs.json')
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
  /** 桌面窗口管理器（插件挂件 + 宿主内置窗口共用同一套生命周期） */
  windows: DesktopWindowManager
  /** 把主窗口拉回前台（转发命令前调用） */
  revealMain: () => void
  getMainWindow: () => BrowserWindow | null
  /** 应用是否正在退出（退出时不拦截系统关闭） */
  isQuitting: () => boolean
}

export interface DesktopLauncher {
  toggle(): void
  show(): void
  hide(): void
  dispose(): void
}

export function registerDesktopLauncher(options: DesktopLauncherOptions): DesktopLauncher {
  let registeredAccelerator: string | null = null
  let lastError: string | undefined
  /** 录制新快捷键期间临时挂起全局热键（按键才不会被系统直接截走） */
  let capturing = false
  let prefs = readLauncherPrefs()

  const hostWindow = options.windows.registerHostWindow({
    key: LAUNCHER_WINDOW_KEY,
    args: ['--fizz-launcher'],
    width: LAUNCHER_WIDTH,
    height: LAUNCHER_HEIGHT,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    hideOnBlur: true,
    place: (area) => launcherPlacement(area),
    allowSystemClose: () => options.isQuitting(),
    onShown: (win) => {
      if (!win.webContents.isDestroyed()) win.webContents.send(WINDOW_IPC.launcherShown)
    },
    onFailed: (reason) => {
      console.warn(`[desktop] 悬浮命令面板窗口异常（${reason}），下次唤出时会重新创建`)
    }
  })

  const hide = (): void => hostWindow.hide()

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

  const show = (): void => {
    if (!prefs.enabled) return
    hostWindow.show()
  }

  const toggle = (): void => {
    if (!prefs.enabled) return
    if (hostWindow.isVisible()) hide()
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
      // 关掉就整窗销毁：不留第二个渲染进程的连接 / store，重新开启时按需重建
      hostWindow.destroy()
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

  const fromLauncher = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean => {
    const win = hostWindow.window()
    return !!win && event.sender === win.webContents && event.senderFrame === event.sender.mainFrame
  }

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
    return hostWindow.isVisible()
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
    hostWindow.ensure()
  })

  app.on('will-quit', () => {
    unregister()
    hostWindow.destroy()
  })

  return {
    toggle,
    show,
    hide,
    dispose(): void {
      unregister()
      hostWindow.destroy()
    }
  }
}
