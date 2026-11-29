/**
 * 侧边栏快捷键的默认值与持久化迁移。
 *
 * 防的回归：旧 Alt+1 默认值升级后不变、迁移反复覆盖用户改键，以及改键 / 禁用后
 * Ctrl/Cmd+B 仍被应用快捷键占用。UI 原语不再自行监听，统一由应用配置决定绑定。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_AGENT_SHORTCUTS,
  findShortcutByEvent,
  loadShortcuts,
  PANEL_SCOPED_SHORTCUT_ACTIONS,
  saveShortcuts,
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
  it('首次使用与恢复默认均绑定 Ctrl/Cmd+B', () => {
    expect(sidebarAccelerator(loadShortcuts())).toBe('CommandOrControl+B')
    saveShortcuts(DEFAULT_AGENT_SHORTCUTS)
    expect(sidebarAccelerator(loadShortcuts())).toBe('CommandOrControl+B')
  })

  it.each(['Alt+S', 'CommandOrControl+B', ''])('旧侧栏自定义 / 禁用配置原样保留：%j', (accelerator) => {
    storage.set(STORAGE_KEY, JSON.stringify([
      { action: 'toggle-sidebar-alt', accelerator }
    ]))

    expect(sidebarAccelerator(loadShortcuts())).toBe(accelerator)
  })

  it('用户主动改回 Alt+1，后续加载不再覆盖', () => {
    const shortcuts = DEFAULT_AGENT_SHORTCUTS.map((shortcut) => (
      shortcut.action === 'toggle-sidebar-alt' ? { ...shortcut, accelerator: 'Alt+1' } : shortcut
    ))
    saveShortcuts(shortcuts)

    expect(sidebarAccelerator(loadShortcuts())).toBe('Alt+1')
    expect(sidebarAccelerator(loadShortcuts())).toBe('Alt+1')
  })

  it.each(['null', '{}', 'invalid'])('损坏配置回落默认值：%s', (raw) => {
    storage.set(STORAGE_KEY, raw)

    expect(loadShortcuts()).toEqual(DEFAULT_AGENT_SHORTCUTS)
  })
})

describe('侧边栏快捷键：应用配置决定匹配', () => {
  it.each([{ ctrlKey: true }, { metaKey: true }])('默认匹配 Ctrl 或 Cmd：%j', (modifiers) => {
    expect(findShortcutByEvent(loadShortcuts(), keyEvent(modifiers))?.action).toBe('toggle-sidebar-alt')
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
