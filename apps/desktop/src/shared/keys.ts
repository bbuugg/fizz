/**
 * 窗口级快捷键的纯判定（主进程 `before-input-event` 用）。
 *
 * 为什么放在 shared：主进程要按它拦键，单测又要能直接跑（node 环境、不起 Electron），
 * 所以只留一个纯函数，不碰任何 Electron 类型。
 *
 * F11 必须在**主进程**拦：终端（xterm）这类自己吞键的区域拿到焦点后，渲染端的
 * 键盘监听收不到，只有浏览器进程的 `before-input-event` 一定先看到。
 */

/** `before-input-event`（Electron Input）与 DOM `KeyboardEvent` 的公共子集 */
export interface KeyInput {
  type: string
  key: string
  control?: boolean
  meta?: boolean
  alt?: boolean
  shift?: boolean
  isAutoRepeat?: boolean
}

/**
 * 是不是「切换全屏」的 F11。
 *
 * - 只认 keyDown：keyUp 再切一次会把状态原样翻回去；
 * - 按住不放的自动重复不算：否则长按 F11 会在全屏里反复进出；
 * - 带任何修饰键都不算：Ctrl+F11 / Shift+F11 在别处另有含义，别抢。
 */
export function isToggleFullScreenKey(input: KeyInput): boolean {
  if (input.type.toLowerCase() !== 'keydown' || input.isAutoRepeat) return false
  if (input.control || input.meta || input.alt || input.shift) return false
  return input.key.toLowerCase() === 'f11'
}

/** 视图缩放动作：放大 / 缩小 / 还原 */
export type ZoomAction = 'in' | 'out' | 'reset'

/**
 * 解析视图缩放快捷键：Ctrl/Cmd + `+`（或 `=`）、`-`、`0`。
 *
 * 为什么不靠菜单里 zoom 角色的默认 accelerator：桌面端是 `autoHideMenuBar` + 自绘
 * 标题栏，Linux 下这些菜单快捷键注册不到窗口上（菜单项还在、点击有效，按键没反应）。
 * 与 F11 同一套做法，交给主进程 `before-input-event` 在浏览器进程里拦。
 *
 * 与 F11 相反的两点：**允许 Shift**（多数键盘上 `+` 是 Shift+=），且只认 Ctrl/Cmd
 * （mac 用 Cmd，其余用 Ctrl）。Alt 参与时一律放行，别抢 Alt+减号之类的组合。
 */
export function resolveZoomAction(input: KeyInput): ZoomAction | null {
  if (input.type.toLowerCase() !== 'keydown' || input.isAutoRepeat) return null
  if (input.alt) return null
  if (!input.control && !input.meta) return null
  switch (input.key.toLowerCase()) {
    case '-':
    case '_':
      return 'out'
    case '=':
    case '+':
      return 'in'
    case '0':
      return 'reset'
    default:
      return null
  }
}

/**
 * 是不是「打开视图菜单」的 Alt+V（与 Windows 菜单的 `视图(V)` 助记符对应）。
 *
 * 与 F11 不同，这条在**渲染端**捕获阶段拦：菜单是渲染端的状态，走一趟主进程反而
 * 多两条通道。macOS 不绑（Option+V 在输入框里要打 √），调用方按 IS_MAC 跳过。
 *
 * ⚠️ 全局快捷键里**不能**再出现 Alt+V：语音输入的旧默认值就是它，桌面端
 * `capabilities.voice` 打开之后两边抢同一组按键，标题栏这里（捕获阶段）永远先赢 ——
 * 表现为「按住 Alt+V 只会弹菜单、麦克风毫无反应」。语音输入因此改绑右 Alt 单键
 * （见 `shared/lib/shortcuts.ts` 的 `voice-input`）。
 */
export function isViewMenuKey(input: KeyInput): boolean {
  if (input.type.toLowerCase() !== 'keydown' || input.isAutoRepeat) return false
  if (!input.alt || input.control || input.meta || input.shift) return false
  return input.key.toLowerCase() === 'v'
}
