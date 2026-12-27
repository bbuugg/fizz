/**
 * 面板内查找（消息列表 / 文件面板 / Git diff / 终端）的统一按键匹配。
 *
 * 键位来自快捷键设置里的 `panel-find` 动作（默认 Ctrl/Cmd+Shift+F，可自定义 / 清除）。
 * 它是**面板级**动作：`shortcuts.ts` 里登记它只是为了让设置页能改，app-shell 的全局分发
 * 见到它会直接放行，不走 `preventDefault + stopPropagation`，否则会抢走 Monaco / xterm
 * 自己的按键。具体由各面板（按焦点 / 悬停归属）调用这里，按当前配置匹配。
 */
import {
  acceleratorFromEvent,
  formatShortcut,
  getShortcutsSnapshot,
  isShortcutRecording,
  isUsableAccelerator,
  normalizeAccelerator,
  type AgentShortcutConfig
} from './shortcuts'

export const PANEL_FIND_ACTION = 'panel-find' as const

export interface PanelFindKeyEvent {
  key: string
  code?: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  isComposing?: boolean
  keyCode?: number
}

/** 当前配置的 accelerator（空字符串 = 已禁用） */
export function panelFindAccelerator(
  shortcuts: readonly AgentShortcutConfig[] = getShortcutsSnapshot()
): string {
  return shortcuts.find((s) => s.action === PANEL_FIND_ACTION)?.accelerator ?? ''
}

/** 当前配置的展示文本（按平台格式化；禁用时为空） */
export function formatPanelFindShortcut(
  shortcuts: readonly AgentShortcutConfig[] = getShortcutsSnapshot()
): string {
  const accelerator = panelFindAccelerator(shortcuts)
  if (!accelerator || !isUsableAccelerator(accelerator)) return ''
  return formatShortcut(accelerator)
}

/** 没有 event.code 的合成事件兜底成 accelerator 认识的物理键码 */
function eventCodeOf(event: PanelFindKeyEvent): string {
  if (event.code) return event.code
  if (/^[a-zA-Z]$/.test(event.key)) return `Key${event.key.toUpperCase()}`
  if (/^[0-9]$/.test(event.key)) return `Digit${event.key}`
  return event.key
}

/** 这一下按键是不是当前配置的面板内查找快捷键 */
export function isPanelFindKey(event: PanelFindKeyEvent): boolean {
  if (event.isComposing || event.keyCode === 229) return false
  // 设置页录制快捷键时不触发面板查找
  if (isShortcutRecording()) return false
  const accelerator = panelFindAccelerator()
  if (!accelerator || !isUsableAccelerator(accelerator)) return false
  const matched = acceleratorFromEvent({
    code: eventCodeOf(event),
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey
  })
  if (!matched) return false
  return normalizeAccelerator(matched) === normalizeAccelerator(accelerator)
}
