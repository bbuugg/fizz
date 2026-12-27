/**
 * 侧边栏快捷键的默认值与持久化。
 *
 * 防的回归：
 * - 默认值必须是 **Alt+1**（终端里的 tmux 前缀是 Ctrl+B，全局分发器一旦吃掉这颗键，
 *   tmux 就永远收不到）；
 * - 用户改过的键 / 禁用配置原样保留，加载时不被默认值覆盖；
 * - 改键 / 禁用后 Ctrl/Cmd+B 不被应用快捷键占用（要留给 tmux）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  acceleratorFromEvent,
  DEFAULT_AGENT_SHORTCUTS,
  findShortcutByEvent,
  formatShortcutForPlatform,
  isUsableAccelerator,
  loadShortcuts,
  PANEL_SCOPED_SHORTCUT_ACTIONS,
  saveShortcuts,
  singleModifierKeyFromCode,
  type AgentShortcutConfig,
  type KeyComboEvent
} from './shortcuts'

const STORAGE_KEY = 'fizz.agent.shortcuts'

let storage: Map<string, string>

beforeEach(() => {
  storage = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => { storage.set(key, value) }
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function sidebarAccelerator(shortcuts: AgentShortcutConfig[]): string | undefined {
  return shortcuts.find((shortcut) => shortcut.action === 'toggle-sidebar-alt')?.accelerator
}

function keyEvent(overrides: Partial<KeyComboEvent> = {}): KeyComboEvent {
  return {
    code: 'KeyB',
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...overrides
  }
}

describe('侧边栏快捷键：默认值与配置', () => {
  it('首次使用与恢复默认均绑定 Alt+1', () => {
    expect(sidebarAccelerator(loadShortcuts())).toBe('Alt+1')
    saveShortcuts(DEFAULT_AGENT_SHORTCUTS)
    expect(sidebarAccelerator(loadShortcuts())).toBe('Alt+1')
  })

  it.each(['Alt+S', 'CommandOrControl+B', ''])('用户自定义 / 禁用配置原样保留：%j', (accelerator) => {
    storage.set(STORAGE_KEY, JSON.stringify([
      { action: 'toggle-sidebar-alt', accelerator }
    ]))

    expect(sidebarAccelerator(loadShortcuts())).toBe(accelerator)
  })

  it('用户改成 Alt+S 后，后续加载不再被默认值覆盖', () => {
    const shortcuts = DEFAULT_AGENT_SHORTCUTS.map((shortcut) => (
      shortcut.action === 'toggle-sidebar-alt' ? { ...shortcut, accelerator: 'Alt+S' } : shortcut
    ))
    saveShortcuts(shortcuts)

    expect(sidebarAccelerator(loadShortcuts())).toBe('Alt+S')
    expect(sidebarAccelerator(loadShortcuts())).toBe('Alt+S')
  })

  it.each(['null', '{}', 'invalid'])('损坏配置回落默认值：%s', (raw) => {
    storage.set(STORAGE_KEY, raw)

    expect(loadShortcuts()).toEqual(DEFAULT_AGENT_SHORTCUTS)
  })
})

describe('侧边栏快捷键：应用配置决定匹配', () => {
  it('默认匹配 Alt+1，不再吃 Ctrl/Cmd+B（留给终端里的 tmux）', () => {
    const shortcuts = loadShortcuts()

    expect(findShortcutByEvent(shortcuts, keyEvent({ code: 'Digit1', altKey: true }))?.action)
      .toBe('toggle-sidebar-alt')
    expect(findShortcutByEvent(shortcuts, keyEvent({ ctrlKey: true }))).toBeNull()
    expect(findShortcutByEvent(shortcuts, keyEvent({ metaKey: true }))).toBeNull()
  })

  it('修改绑定后只匹配新组合，Ctrl/Cmd+B 与旧 Alt+1 均不命中', () => {
    saveShortcuts([{ action: 'toggle-sidebar-alt', accelerator: 'Alt+S' }])
    const shortcuts = loadShortcuts()

    expect(findShortcutByEvent(shortcuts, keyEvent({ code: 'KeyS', altKey: true }))?.action).toBe('toggle-sidebar-alt')
    expect(findShortcutByEvent(shortcuts, keyEvent({ ctrlKey: true }))).toBeNull()
    expect(findShortcutByEvent(shortcuts, keyEvent({ metaKey: true }))).toBeNull()
    expect(findShortcutByEvent(shortcuts, keyEvent({ code: 'Digit1', altKey: true }))).toBeNull()
  })

  it('清除绑定后 Ctrl/Cmd+B 不命中', () => {
    saveShortcuts([{ action: 'toggle-sidebar-alt', accelerator: '' }])

    expect(findShortcutByEvent(loadShortcuts(), keyEvent({ ctrlKey: true }))).toBeNull()
    expect(findShortcutByEvent(loadShortcuts(), keyEvent({ metaKey: true }))).toBeNull()
  })
})

/**
 * 「关闭侧栏标签」：面板级动作，必须由 `ConversationTab` 自己处理。
 *
 * 防的回归：① 忘记登记进 `PANEL_SCOPED_SHORTCUT_ACTIONS` —— 全局分发器会在捕获阶段
 * 先把 Ctrl+Alt+W 吃掉（面板永远收不到，按了没反应）；② 老配置里没有这一条时
 * `loadShortcuts` 要自动补上默认值，否则升级后这个快捷键直接不存在。
 */
describe('在当前面板中查找：默认值与面板级归属', () => {
  it('默认绑定 Ctrl/Cmd+Shift+F，且属于面板级动作（全局分发要放行）', () => {
    expect(
      findShortcutByEvent(loadShortcuts(), keyEvent({ code: 'KeyF', ctrlKey: true, shiftKey: true }))?.action
    ).toBe('panel-find')
    expect(PANEL_SCOPED_SHORTCUT_ACTIONS.has('panel-find')).toBe(true)
  })
})

describe('关闭侧栏标签：默认值与面板级归属', () => {
  it('首次使用 / 老配置升级后都绑定 Ctrl/Cmd+Alt+W', () => {
    expect(findShortcutByEvent(loadShortcuts(), keyEvent({ code: 'KeyW', ctrlKey: true, altKey: true }))?.action)
      .toBe('close-side-tab')

    // 老配置里只有别的动作：新动作按默认值补齐
    storage.set(STORAGE_KEY, JSON.stringify([{ action: 'close-tab', accelerator: 'CommandOrControl+W' }]))
    const upgraded = loadShortcuts()
    expect(upgraded.find((s) => s.action === 'close-side-tab')?.accelerator)
      .toBe('CommandOrControl+Alt+W')
    // 且不和主区域的关闭键撞车
    expect(findShortcutByEvent(upgraded, keyEvent({ code: 'KeyW', ctrlKey: true }))?.action)
      .toBe('close-tab')
  })

  it('属于面板级动作：全局分发器要放行', () => {
    expect(PANEL_SCOPED_SHORTCUT_ACTIONS.has('close-side-tab')).toBe(true)
  })
})

/**
 * 语音输入：默认值不能撞桌面端标题栏的「视图」菜单，且默认改为右 Alt 单键。
 *
 * 防的回归：
 * - Alt+V 是 `apps/desktop` 里 `isViewMenuKey` 的固定组合，标题栏在**捕获阶段**先吃掉它。
 *   语音输入默认值一旦回到 Alt+V，桌面端就变成「按住只会弹菜单、麦克风毫无反应」；
 * - 老配置（localStorage）里存着旧默认值（Alt+V / Alt+M）时要跟着迁到新默认值，否则这次
 *   改键对老用户完全不生效；用户自己改过的组合不能被顺手改掉。
 */
describe('语音输入：默认值与旧默认值迁移', () => {
  const voiceAccelerator = (shortcuts: AgentShortcutConfig[]): string | undefined =>
    shortcuts.find((shortcut) => shortcut.action === 'voice-input')?.accelerator

  it('默认按住右 Alt（单修饰键），Alt+V / Alt+M 不再被占用', () => {
    const shortcuts = loadShortcuts()

    expect(voiceAccelerator(shortcuts)).toBe('AltRight')
    expect(findShortcutByEvent(shortcuts, keyEvent({ code: 'AltRight', altKey: true }))?.action)
      .toBe('voice-input')
    expect(findShortcutByEvent(shortcuts, keyEvent({ code: 'KeyM', altKey: true }))).toBeNull()
    expect(findShortcutByEvent(shortcuts, keyEvent({ code: 'KeyV', altKey: true }))).toBeNull()
  })

  it('老配置里存着旧默认值 Alt+V / Alt+M：迁移到 AltRight', () => {
    storage.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      shortcuts: [{ action: 'voice-input', accelerator: 'Alt+V' }]
    }))
    expect(voiceAccelerator(loadShortcuts())).toBe('AltRight')

    storage.set(STORAGE_KEY, JSON.stringify({
      version: 2,
      shortcuts: [{ action: 'voice-input', accelerator: 'Alt+M' }]
    }))
    expect(voiceAccelerator(loadShortcuts())).toBe('AltRight')
  })

  it('用户自己改过的组合原样保留', () => {
    storage.set(STORAGE_KEY, JSON.stringify({
      version: 1,
      shortcuts: [{ action: 'voice-input', accelerator: 'Alt+Shift+M' }]
    }))

    expect(voiceAccelerator(loadShortcuts())).toBe('Alt+Shift+M')
  })

  it('新版本保存后不再迁移（用户显式设成 Alt+V 也保留）', () => {
    saveShortcuts([{ action: 'voice-input', accelerator: 'Alt+V' }])

    expect(voiceAccelerator(loadShortcuts())).toBe('Alt+V')
  })
})

describe('单键快捷键（单个修饰键）', () => {
  it('按物理键码识别成单键 accelerator，而不是拼成 Alt+…', () => {
    expect(singleModifierKeyFromCode('AltRight')).toBe('AltRight')
    expect(acceleratorFromEvent(keyEvent({ code: 'AltRight', altKey: true }))).toBe('AltRight')
    expect(acceleratorFromEvent(keyEvent({ code: 'ControlLeft', ctrlKey: true }))).toBe('ControlLeft')
    // 普通组合仍走原路径
    expect(acceleratorFromEvent(keyEvent({ code: 'KeyM', altKey: true }))).toBe('Alt+M')
  })

  it('单个修饰键是合法快捷键，裸字母仍被拒绝', () => {
    expect(isUsableAccelerator('AltRight')).toBe(true)
    expect(isUsableAccelerator('ControlLeft')).toBe(true)
    expect(isUsableAccelerator('A')).toBe(false)
  })

  it('展示时区分左右键', () => {
    expect(formatShortcutForPlatform('AltRight', 'win32')).toBe('Right Alt')
    expect(formatShortcutForPlatform('AltRight', 'darwin')).toBe('右 ⌥')
  })
})
