/**
 * desktop 的 preload：暴露 Agent 传输桥 + 窗口桥两个对象。
 *
 * `contextIsolation: true` 下渲染端拿不到 `ipcRenderer`，所有与主进程的往来都必须
 * 经过这里暴露的纯函数（见 src/host/preload.ts）。
 */
import { contextBridge, ipcRenderer } from 'electron'
import { createAgentTransportBridge } from '../host/preload'
import {
  WINDOW_IPC,
  type AppUpdateStatus,
  type DesktopAppInfo,
  type DesktopLauncherSettings,
  type DesktopLauncherUpdate,
  type DesktopThemeMode,
  type DesktopWindowBridge,
  type IdeInfo,
  type OpenResult,
  type RemoteAccessInput,
  type RemoteAccessState,
  type SystemNotice
} from '../shared/window'
import type { ZoomAction } from '../shared/keys'
import { DISPLAY_PICKER_IPC, type DisplayPickerBridge } from '../shared/display-picker'

contextBridge.exposeInMainWorld('fizzHost', createAgentTransportBridge())

// 屏幕共享来源选择器（主窗口渲染端的 Dialog）：主进程推事件、preload 暴露订阅与回传桥
const displayPicker: DisplayPickerBridge = {
  onRequest(cb) {
    const listener = (_event: unknown, request: Parameters<typeof cb>[0]): void => cb(request)
    ipcRenderer.on(DISPLAY_PICKER_IPC.request, listener)
    return () => ipcRenderer.off(DISPLAY_PICKER_IPC.request, listener)
  },
  respond: (requestId: number, sourceId: string | null, options) =>
    ipcRenderer.invoke(DISPLAY_PICKER_IPC.respond, requestId, sourceId, options)
}
const widgetArg = process.argv.find(arg => arg.startsWith('--fizz-widget='))
const launcherArg = process.argv.includes('--fizz-launcher')
if (!widgetArg && !launcherArg) contextBridge.exposeInMainWorld('fizzDisplayPicker', displayPicker)
const windowBridge: DesktopWindowBridge = {
  widgetKey: widgetArg ? decodeURIComponent(widgetArg.slice('--fizz-widget='.length)) : null,
  launcher: launcherArg,
  launcherHide: () => ipcRenderer.send(WINDOW_IPC.launcherHide),
  launcherCommand: command => ipcRenderer.send(WINDOW_IPC.launcherCommand, command),
  launcherVisible: () => ipcRenderer.invoke(WINDOW_IPC.launcherVisible) as Promise<boolean>,
  loadDesktopLauncher: () =>
    ipcRenderer.sendSync(WINDOW_IPC.launcherLoadPrefs) as DesktopLauncherSettings,
  saveDesktopLauncher: (input: DesktopLauncherUpdate) =>
    ipcRenderer.invoke(WINDOW_IPC.launcherSavePrefs, input) as Promise<DesktopLauncherSettings>,
  setLauncherCapture: (capturing: boolean) =>
    ipcRenderer.invoke(WINDOW_IPC.launcherCapture, capturing) as Promise<void>,
  onLauncherShown(cb) {
    const listener = (): void => cb()
    ipcRenderer.on(WINDOW_IPC.launcherShown, listener)
    return () => ipcRenderer.off(WINDOW_IPC.launcherShown, listener)
  },
  onLauncherCommand(cb) {
    const listener = (_e: unknown, command: Parameters<typeof cb>[0]): void => cb(command)
    ipcRenderer.on(WINDOW_IPC.launcherExecute, listener)
    return () => ipcRenderer.off(WINDOW_IPC.launcherExecute, listener)
  },
  widgetInfo: () => ipcRenderer.invoke(WINDOW_IPC.widgetInfo),
  widgetRequest: request => ipcRenderer.send(WINDOW_IPC.widget, request),
  onWidget(cb) {
    const receive = (_: unknown, data: Parameters<typeof cb>[0]) => cb(data)
    ipcRenderer.on(WINDOW_IPC.widget, receive)
    return () => { ipcRenderer.off(WINDOW_IPC.widget, receive) }
  },
  minimize: () => ipcRenderer.invoke(WINDOW_IPC.minimize) as Promise<void>,
  toggleMaximize: () => ipcRenderer.invoke(WINDOW_IPC.toggleMaximize) as Promise<void>,
  close: () => ipcRenderer.invoke(WINDOW_IPC.close) as Promise<void>,
  quit: () => ipcRenderer.invoke(WINDOW_IPC.quit) as Promise<void>,
  isMaximized: () => ipcRenderer.invoke(WINDOW_IPC.isMaximized) as Promise<boolean>,
  toggleFullScreen: () => ipcRenderer.invoke(WINDOW_IPC.toggleFullScreen) as Promise<void>,
  isFullScreen: () => ipcRenderer.invoke(WINDOW_IPC.isFullScreen) as Promise<boolean>,
  zoom: (action: ZoomAction) => ipcRenderer.invoke(WINDOW_IPC.zoom, action) as Promise<void>,
  notify: (notice: SystemNotice) => ipcRenderer.invoke(WINDOW_IPC.notify, notice) as Promise<boolean>,
  // sendSync：主进程持有这个偏好，渲染端启动时同步取一次（不能先显示错的值再跳）
  loadCloseToTray: () => ipcRenderer.sendSync(WINDOW_IPC.loadCloseToTray) as boolean,
  setCloseToTray: (enabled: boolean) =>
    ipcRenderer.invoke(WINDOW_IPC.setCloseToTray, enabled) as Promise<void>,
  setMainAlwaysOnTop: (enabled: boolean) =>
    ipcRenderer.invoke(WINDOW_IPC.setMainAlwaysOnTop, enabled) as Promise<void>,
  // sendSync：主窗口标题栏首帧就是正确的图钉状态
  loadMainAlwaysOnTop: () => ipcRenderer.sendSync(WINDOW_IPC.loadMainAlwaysOnTop) as boolean,
  listIdes: () => ipcRenderer.invoke(WINDOW_IPC.listIdes) as Promise<IdeInfo[]>,
  openFileManager: (dir: string) =>
    ipcRenderer.invoke(WINDOW_IPC.openFileManager, dir) as Promise<OpenResult>,
  revealFile: (path: string) =>
    ipcRenderer.invoke(WINDOW_IPC.revealFile, path) as Promise<OpenResult>,
  openIde: (id: string, dir: string) =>
    ipcRenderer.invoke(WINDOW_IPC.openIde, id, dir) as Promise<OpenResult>,
  // sendSync：设置页挂载时同步取一次（与 loadCloseToTray 同一套路）
  loadRemoteAccess: () => ipcRenderer.sendSync(WINDOW_IPC.loadRemoteAccess) as RemoteAccessState,
  setRemoteAccess: (input: RemoteAccessInput) =>
    ipcRenderer.invoke(WINDOW_IPC.setRemoteAccess, input) as Promise<RemoteAccessState>,
  setTheme: (mode: DesktopThemeMode) =>
    ipcRenderer.invoke(WINDOW_IPC.setTheme, mode) as Promise<void>,
  // sendSync：关于弹窗打开时同步取一次（与 loadRemoteAccess 同一套路）
  loadAppInfo: () => ipcRenderer.sendSync(WINDOW_IPC.loadAppInfo) as DesktopAppInfo,
  // 应用内自动更新：状态机在主进程（autoUpdater 是全局单例，订阅只能有一份），
  // 这里全是「问一次 / 让主进程做一件事」，进度靠 appUpdateChanged 推回来
  appUpdateStatus: () => ipcRenderer.invoke(WINDOW_IPC.appUpdateStatus) as Promise<AppUpdateStatus>,
  appUpdateCheck: () => ipcRenderer.invoke(WINDOW_IPC.appUpdateCheck) as Promise<AppUpdateStatus>,
  appUpdateDownload: () =>
    ipcRenderer.invoke(WINDOW_IPC.appUpdateDownload) as Promise<AppUpdateStatus>,
  appUpdateCancel: () => ipcRenderer.invoke(WINDOW_IPC.appUpdateCancel) as Promise<AppUpdateStatus>,
  appUpdateInstall: () => ipcRenderer.invoke(WINDOW_IPC.appUpdateInstall) as Promise<boolean>,
  onMaximizedChange: (cb: (maximized: boolean) => void) => {
    const listener = (_e: unknown, maximized: boolean): void => cb(maximized)
    ipcRenderer.on(WINDOW_IPC.maximizedChanged, listener)
    return () => ipcRenderer.off(WINDOW_IPC.maximizedChanged, listener)
  },
  onFullScreenChange: (cb: (fullScreen: boolean) => void) => {
    const listener = (_e: unknown, fullScreen: boolean): void => cb(fullScreen)
    ipcRenderer.on(WINDOW_IPC.fullScreenChanged, listener)
    return () => ipcRenderer.off(WINDOW_IPC.fullScreenChanged, listener)
  },
  onAppUpdateChange: (cb: (status: AppUpdateStatus) => void) => {
    const listener = (_e: unknown, status: AppUpdateStatus): void => cb(status)
    ipcRenderer.on(WINDOW_IPC.appUpdateChanged, listener)
    return () => ipcRenderer.off(WINDOW_IPC.appUpdateChanged, listener)
  }
}

// 挂件窗口 / 悬浮命令面板都只暴露自己那一小块能力，不拿主窗口管理接口。
const launcherBridge = {
  widgetKey: null,
  launcher: true,
  launcherHide: windowBridge.launcherHide,
  launcherCommand: windowBridge.launcherCommand,
  launcherVisible: windowBridge.launcherVisible,
  onLauncherShown: windowBridge.onLauncherShown
}
contextBridge.exposeInMainWorld('fizzWindow', widgetArg ? {
  widgetKey: windowBridge.widgetKey, widgetRequest: windowBridge.widgetRequest,
  widgetInfo: windowBridge.widgetInfo, onWidget: windowBridge.onWidget
} : launcherArg ? launcherBridge : windowBridge)
