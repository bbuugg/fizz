/**
 * desktop 自有窗口桥：自定义标题栏的通道名与渲染端可用的类型。
 *
 * 放 desktop 自己这里（不进共享宿主层）：窗口控制是桌面壳的事，共享界面层不需要，
 * 而且 preload / 渲染端两边的 tsconfig 都能直接 include 这个纯类型文件。
 */
import type { ZoomAction } from './keys'
import type { WidgetSpec, WidgetAction, WidgetStatus, WidgetState } from '@fizz/plugin'
import type { LauncherCommand } from '@fizz/agent-kit/shared/lib/launcher-command'

export type WidgetRect = { x: number; y: number; width: number; height: number }
export type WidgetRequest =
  | { type: 'forget'; pluginId: string }
  | { type: 'settings'; pluginId: string; title: string }
  | { type: 'position'; x: number; y: number }
  | { type: 'size'; width: number; height: number }
  | { type: 'pin'; pinned: boolean }
  | { type: 'pass'; pass: WidgetState['pass'] }
  | { type: 'sync'; specs: WidgetSpec[] }
  | { type: 'status'; status: WidgetStatus }
  | { type: 'command'; key: string; action: WidgetAction }
  | { type: 'move'; dx: number; dy: number }
  | { type: 'ready' | 'failed' | 'snapshot' | 'close' }
  | { type: 'hit'; active: boolean }
export type WidgetEvent =
  | { type: 'state'; windows: WidgetState[] }
  | { type: 'cursor'; x: number; y: number }
  | { type: 'status'; status: WidgetStatus }

  /** IPC 通道名（main 与 preload 共用，别手抄字符串） */
export const WINDOW_IPC = {
  widgetInfo: 'fizz:widget-info',
  widget: 'fizz:widget',
  /** 悬浮命令面板：隐藏自己（Esc / 选中命令后） */
  launcherHide: 'agent-window:launcherHide',
  /** 悬浮命令面板 → 主进程：把选中的命令交给主窗口执行 */
  launcherCommand: 'agent-window:launcherCommand',
  /** 主进程 → 悬浮命令面板：被全局快捷键唤出（重挂面板、聚焦输入框） */
  launcherShown: 'agent-window:launcherShown',
  /** 悬浮命令面板：挂载时查询当前是否可见（防止 show 早于监听注册而丢事件） */
  launcherVisible: 'agent-window:launcherVisible',
  /** 主进程 → 主窗口：执行悬浮命令面板转发来的命令 */
  launcherExecute: 'agent-window:launcherExecute',
  /** 同步读悬浮命令面板设置（开关 / 快捷键 / 注册状态） */
  launcherLoadPrefs: 'agent-window:launcherLoadPrefs',
  /** 写悬浮命令面板设置（改开关 / 改快捷键），返回最新状态 */
  launcherSavePrefs: 'agent-window:launcherSavePrefs',
  /** 录制新快捷键期间挂起 / 恢复全局热键 */
  launcherCapture: 'agent-window:launcherCapture',
  minimize: 'agent-window:minimize',
  toggleMaximize: 'agent-window:toggleMaximize',
  close: 'agent-window:close',
  /**
   * 真·退出应用（标题栏 Window 菜单的「关闭」）。
   *
   * 与 `close`（收起到托盘）是两件事：`close` 只关窗口，主进程会按 `closeToTray`
   * 偏好把它收进托盘；这里是用户明确要退出，直接把 `quitting` 置上再 `app.quit()`，
   * 免得被托盘逻辑拦下。
   */
  quit: 'agent-window:quit',
  isMaximized: 'agent-window:isMaximized',
  /** 最大化状态变化事件（main → renderer，标题栏据此切换最大化/还原图标） */
  maximizedChanged: 'agent-window:maximized',
  /** 切换全屏（标题栏「视图」菜单） */
  toggleFullScreen: 'agent-window:toggleFullScreen',
  /** 视图缩放（标题栏「视图」菜单的放大 / 缩小 / 还原） */
  zoom: 'agent-window:zoom',
  /** 当前是否全屏（标题栏首帧 / 菜单文案用） */
  isFullScreen: 'agent-window:isFullScreen',
  /**
   * 全屏状态变化（main → renderer）。
   *
   * F11 由主进程拦截（终端等区域获得焦点时渲染端收不到键），所以主进程是
   * 状态变化的唯一出口，界面必须靠这条广播切菜单文案。
   */
  fullScreenChanged: 'agent-window:fullScreenChanged',
  /** 系统通知（renderer → main）：是否弹由主进程按前台状态判定 */
  notify: 'agent-window:notify',
  /** 关闭按钮行为偏好：收起到托盘（true，默认）/ 直接退出（同步读，见下） */
  loadCloseToTray: 'agent-window:loadCloseToTray',
  setCloseToTray: 'agent-window:setCloseToTray',
  /*
    ⚠️ 这里原先有 `openSettings` / `settingsTab` 两条通道（主进程开独立设置窗口、
    并向它推送「切到某个分组」）。设置已经并回主区域的标签页
    （`agent-kit` 的 `settings:list`），整个窗口生命周期的概念不存在了，
    两条通道随之删除 —— 别再按「宿主有 openSettingsWindow 就开窗口」的思路加回来。
  */
  /*
    这里原有一整套「会话浮窗」通道（打开浮窗 / 在主窗口打开 / 深链投递 / 浮窗置顶）。
    浮窗已于 2026-11 整体移除：单窗口应用不需要跨窗口投递。要恢复先想清楚
    「第二个渲染进程 = 第二份 store 单例」这笔账（与当年的独立设置窗口同一个坑）。
  */
  /** 主窗口置顶（标题栏图钉） */
  setMainAlwaysOnTop: 'agent-window:setMainAlwaysOnTop',
  /** 同步读主窗口置顶状态（sendSync，标题栏首帧就是正确的图钉状态） */
  loadMainAlwaysOnTop: 'agent-window:loadMainAlwaysOnTop',
  /** 列出检测到的已安装 IDE（顶栏「打开」下拉用） */
  listIdes: 'agent-window:listIdes',
  /** 用系统文件管理器打开目录 */
  openFileManager: 'agent-window:openFileManager',
  /** 在系统文件管理器里显示（选中）一个文件 */
  revealFile: 'agent-window:revealFile',
  /** 用指定 IDE 打开目录 */
  openIde: 'agent-window:openIde',
  /** 远程访问：读当前状态（desktop 专属，把进程内后端暴露到一个真实端口给 web 用） */
  loadRemoteAccess: 'agent-window:loadRemoteAccess',
  /** 远程访问：开 / 关（或改端口 / 凭据后重启）端口监听（主进程落盘并立刻起 / 停服务器） */
  setRemoteAccess: 'agent-window:setRemoteAccess',
  /** 主题模式同步（renderer → main）：主进程据此设 nativeTheme.themeSource */
  setTheme: 'agent-window:setTheme',
  /**
   * 「关于」弹窗要用的应用信息（名称 / 版本 / 图标文件 URL）。
   *
   * 刻意走主进程而不是渲染端读 package.json：打包后渲染端产物在 asar 里，图标
   * 却在 `resources/`（extraResources / 源码目录），只有主进程知道它的真实落点；
   * 版本号同理只有 `app.getVersion()` 是准的（dev 下读 package.json 会拿不到）。
   */
  loadAppInfo: 'agent-window:loadAppInfo',
  /**
   * 应用内自动更新（`electron-updater`，只在**打包版**上工作，见 `main/updater.ts`）。
   *
   * 五个动作通道 + 一条状态广播。**没有「自动下载」这一档**：静默只做检查，
   * 发现新版本只把状态推给界面，下载必须由用户点（`appUpdateDownload`）。
   */
  appUpdateStatus: 'agent-window:appUpdateStatus',
  /** 手动检查一次（发现新版本只置状态，不下载） */
  appUpdateCheck: 'agent-window:appUpdateCheck',
  /** 开始下载已发现的新版本 —— 只有用户点了「下载」才会走到这里 */
  appUpdateDownload: 'agent-window:appUpdateDownload',
  /** 取消正在进行的下载（取消后状态回到 `available`，可以重下） */
  appUpdateCancel: 'agent-window:appUpdateCancel',
  /** 退出并安装已下载的更新（主进程置 `quitting` 后 `quitAndInstall`） */
  appUpdateInstall: 'agent-window:appUpdateInstall',
  /** 更新状态变化（main → renderer）；主窗口与设置窗口都收，各自决定怎么展示 */
  appUpdateChanged: 'agent-window:appUpdateChanged'
} as const

/**
 * 主题模式（与 `@fizz/agent-client` 的 `ThemeMode` **同构**）。刻意在这里再声明一份
 * 而不是 import：preload 绝不能顺着类型把界面层（进而 React 全家）
 * 拖进 preload 产物（与 `RemoteAccessState` 同一处理）。
 */
export type DesktopThemeMode = 'light' | 'dark' | 'system'

/*
  `DesktopSettingsTab` / `isDesktopSettingsTab` 已删除：它们只服务「独立设置窗口 +
  `?window=settings&tab=`」那条链路。设置进主区域后，分组请求在渲染端内部由
  `openSettingsTab(tab)` 直接写进标签登记表，不过 IPC、也不进查询参数。
*/

/**
 * 远程访问的状态（与 `@fizz/agent-client` 的 `RemoteAccessState` **同构**）。
 *
 * 刻意在这里再声明一份而不是 import：preload 绝不能顺着类型引把界面层
 * （进而 React 全家）拖进 preload 产物，而 `shared/window.ts` 是纯类型文件、两边
 * tsconfig 都能直接 include（与 `SystemNotice` 同一处理）。
 */
export interface RemoteAccessState {
  enabled: boolean
  port: number
  /** 全部可用的局域网访问地址（每块非回环 IPv4 一条，私网段在前）；没有对外网卡时是空数组 */
  urls: string[]
  /** `urls` 的第一条（旧字段，兼容既有调用点）；没有对外网卡时是 null */
  url: string | null
  /** 是否同时托管了 web 产物（false = 只有 API，浏览器打开没有界面） */
  webServed: boolean
  error?: string
}

/**
 * `setRemoteAccess` 的入参（与 `@fizz/agent-client` 的 `RemoteAccessInput` **同构**）。
 *
 * 密码不在这里传：首次从浏览器登录时设置，哈希由主进程持久化。
 */
export interface RemoteAccessInput {
  enabled: boolean
  port: number
}

/** 系统通知的内容（与根应用 notify.ts 的 SystemNotice 同构） */
export interface SystemNotice {
  title: string
  body: string
  silent?: boolean
}

/** 「关于」弹窗的应用信息（主进程组装，见 WINDOW_IPC.loadAppInfo） */
export interface DesktopAppInfo {
  /** 应用名（productName，如 Fizz） */
  name: string
  /** 版本号（app.getVersion()） */
  version: string
  /**
   * 应用图标，**data URL**（`data:image/png;base64,…`）。主进程读成 base64 再给渲染端，
   * dev（http 页面）与打包（file:// 页面）都通用 —— http 页面引用 file:// 子资源会被
   * Chromium 拦掉。读不到时是空串，弹窗退化成不显示图标。
   */
  iconUrl: string
}

/**
 * 应用内更新的状态机档位（与 `@fizz/agent-client` 的 `AppUpdateState` **同构**）。
 *
 * - `idle`：还没查过（或 dev 态 / 不支持自动更新的平台，此时 `supported` 为 false）
 * - `checking`：正在查
 * - `up-to-date`：查完，已是最新
 * - `available`：查到新版本，**等用户点下载**（不会自动下）
 * - `downloading`：正在下载（用户点的）
 * - `downloaded`：下好了，等用户点「重启安装」
 */
export type AppUpdateState =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'downloaded'

/**
 * 更新状态快照（与 `@fizz/agent-client` 的 `AppUpdateStatus` **同构**）。
 *
 * 刻意在这里再声明一份而不是 import：preload 绝不能顺着类型引把界面层
 * （进而 React 全家）拖进 preload 产物（与 `RemoteAccessState` 同一处理）。
 */
export interface AppUpdateStatus {
  state: AppUpdateState
  /** 当前版本（`app.getVersion()`） */
  current: string
  /** 查到的新版本号；没查到 / 已是最新时为 null */
  latest: string | null
  /** 本平台能不能自动更新（dev 态、非 GitHub 源、Linux 非 AppImage 一律 false） */
  supported: boolean
  /** 下载进度百分比 0~100（非下载态为 0） */
  percent: number
  /** 出错文案（检查 / 下载失败时给界面显示；正常为 null） */
  error: string | null
}

/** 渲染端能用的窗口桥（由 preload 经 contextBridge 暴露） */
export interface DesktopWindowBridge {
  widgetKey: string | null
  widgetInfo(): Promise<{ bounds: WidgetRect; displays: WidgetRect[] }>
  widgetRequest(request: WidgetRequest): void
  onWidget(listener: (event: WidgetEvent) => void): () => void
  /** 是否是桌面悬浮命令面板窗口（`--fizz-launcher`，由主进程的独立 BrowserWindow 加载） */
  launcher: boolean
  /** 悬浮面板：隐藏自己（Esc / 动作已转发给主窗口） */
  launcherHide(): void
  /** 悬浮面板：把选中的命令交给主进程 → 主窗口执行（主窗口会先被拉回前台） */
  launcherCommand(command: LauncherCommand): void
  /** 悬浮面板：挂载时查询当前是否可见（避免 show 早于监听注册而丢事件） */
  launcherVisible(): Promise<boolean>
  /** 悬浮面板：订阅「被唤出」；返回退订函数 */
  onLauncherShown(cb: () => void): () => void
  /** 主窗口：订阅悬浮面板转发来的命令；返回退订函数 */
  onLauncherCommand(cb: (command: LauncherCommand) => void): () => void
  /** 同步读悬浮命令面板设置（开关 / 快捷键 / 注册状态） */
  loadDesktopLauncher(): DesktopLauncherSettings
  /** 改悬浮命令面板设置（开关 / 快捷键），返回最新状态 */
  saveDesktopLauncher(input: DesktopLauncherUpdate): Promise<DesktopLauncherSettings>
  /** 录制新快捷键期间临时挂起 / 恢复全局热键 */
  setLauncherCapture(capturing: boolean): Promise<void>
  minimize(): Promise<void>
  toggleMaximize(): Promise<void>
  close(): Promise<void>
  /** 真·退出应用（Window 菜单的「关闭」）；与 `close` 不同，不会收起到托盘 */
  quit(): Promise<void>
  isMaximized(): Promise<boolean>
  /** 订阅最大化状态变化；返回退订函数 */
  onMaximizedChange(cb: (maximized: boolean) => void): () => void
  /** 切换全屏（「视图」菜单点的是这条；F11 在主进程里直接切，不经过这里） */
  toggleFullScreen(): Promise<void>
  /** 当前是否全屏 */
  isFullScreen(): Promise<boolean>
  /**
   * 视图缩放（「视图」菜单的放大 / 缩小 / 还原）。
   *
   * 快捷键（Ctrl/Cmd + `=` / `-` / `0`）不走这里 —— 主进程 `before-input-event`
   * 直接拦，键盘焦点在终端 / 编辑器里时也收得到；菜单点击才经过这条通道。
   */
  zoom(action: ZoomAction): Promise<void>
  /** 订阅全屏状态变化（F11 由主进程拦截，界面只能靠这条知道状态变了）；返回退订函数 */
  onFullScreenChange(cb: (fullScreen: boolean) => void): () => void
  /**
   * 发一条系统通知。**是否真的弹由主进程判定**：应用在前台（窗口可见且聚焦）时不发 ——
   * 那时返回 `false`，调用方（`lib/notify.ts` 的 `notify`）会改发一条应用内 toast。
   * 系统不支持 / 创建失败同样返回 `false`，也走 toast 兜底。
   */
  notify(notice: SystemNotice): Promise<boolean>
  /**
   * 点关闭按钮时是否收起到托盘。**同步**读：偏好存在主进程（窗口关不掉时也得知道），
   * 主进程是唯一真源，这里只是取一次当前值。
   */
  loadCloseToTray(): boolean
  /** 改「关闭时收起到托盘」（主进程落盘，下次启动仍是这个值） */
  setCloseToTray(enabled: boolean): Promise<void>
  /**
   * 切换窗口置顶（标题栏那颗图钉）。状态由主进程持有并落盘，重启后保持。
   */
  setMainAlwaysOnTop(enabled: boolean): Promise<void>
  /** 同步读主窗口置顶状态（sendSync，标题栏首帧不闪） */
  loadMainAlwaysOnTop(): boolean
  /** 检测到的已安装 IDE（顶栏「打开」下拉用；每次现探测） */
  listIdes(): Promise<IdeInfo[]>
  /** 用系统文件管理器打开目录 */
  openFileManager(dir: string): Promise<OpenResult>
  /** 在系统文件管理器里显示（选中）一个**文件**（文件面板「定位」用；目录请用 openFileManager） */
  revealFile(path: string): Promise<OpenResult>
  /** 用指定 IDE 打开目录（id 来自 listIdes） */
  openIde(id: string, dir: string): Promise<OpenResult>
  /** 读远程访问状态（desktop 专属；web 宿主不实现）。**同步**读（sendSync，与 loadCloseToTray 同一套路） */
  loadRemoteAccess(): RemoteAccessState
  /** 开 / 关端口监听（或改端口 / 凭据后重启），返回最新状态 */
  setRemoteAccess(input: RemoteAccessInput): Promise<RemoteAccessState>
  /**
   * 把主题模式推给主进程：主进程设 `nativeTheme.themeSource`，托盘右键菜单这类
   * **原生 UI** 的亮暗才会跟随应用主题（渲染端的 DOM 类名管不到它们）。
   * 幂等：useTheme 挂载时推一次当前值，值相同无副作用。
   */
  setTheme(mode: DesktopThemeMode): Promise<void>
  /** 「关于」弹窗的应用信息（名称 / 版本 / 图标 URL）；**同步**读（sendSync，与 loadRemoteAccess 同一套路） */
  loadAppInfo(): DesktopAppInfo
  /** 读更新状态快照（每次现读，主进程持有唯一状态机） */
  appUpdateStatus(): Promise<AppUpdateStatus>
  /** 手动检查更新（发现新版本只置状态，**不下载**） */
  appUpdateCheck(): Promise<AppUpdateStatus>
  /** 开始下载（只有用户点了「下载」才会走到这里） */
  appUpdateDownload(): Promise<AppUpdateStatus>
  /** 取消下载（回到 `available`） */
  appUpdateCancel(): Promise<AppUpdateStatus>
  /** 退出并安装（主进程置 `quitting` 后 `quitAndInstall`）；返回 false = 当前没有可安装的更新 */
  appUpdateInstall(): Promise<boolean>
  /** 订阅更新状态变化；返回退订函数 */
  onAppUpdateChange(cb: (status: AppUpdateStatus) => void): () => void
}

/** 悬浮命令面板设置与注册状态（与 `@fizz/agent-client/host` 的同名接口保持结构一致） */
export interface DesktopLauncherSettings {
  enabled: boolean
  accelerator: string
  registered: boolean
  error?: string
  defaultAccelerator: string
}

export interface DesktopLauncherUpdate {
  enabled?: boolean
  accelerator?: string
}

/** 已安装 IDE 的展示信息 */
export interface IdeInfo {
  id: string
  name: string
}

/** 外部打开动作的结果（shell 侧失败时带 error 文案） */
export interface OpenResult {
  ok: boolean
  error?: string
}

/**
 * preload 经 contextBridge 暴露到 `window.fizzWindow`。
 *
 * 声明放在这里（而不是渲染端入口文件）：preload 与渲染端两边 tsconfig 都 include
 * 这个纯类型文件，谁都能直接 `window.fizzWindow.xxx()`。
 */
declare global {
  interface Window {
    fizzWindow: DesktopWindowBridge
  }
}
