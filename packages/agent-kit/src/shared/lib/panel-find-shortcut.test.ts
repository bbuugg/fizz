/**
 * 防回归：面板内查找的按键来自快捷键设置（默认 Ctrl/Cmd+Shift+F），且可按配置自定义 / 禁用。
 *
 * 所有面板统一只用这同一颗键；默认的 Ctrl/Cmd+F 不再被应用占用，
 * 终端里要原样交给 PTY（less / vim 的下一页）。
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { isPanelFindKey } from './panel-find-shortcut'
import { DEFAULT_AGENT_SHORTCUTS, setShortcuts } from './shortcuts'

const key = (overrides: Record<string, unknown> = {}) => ({
  key: 'f',
  code: 'KeyF',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  isComposing: false,
  keyCode: 70,
  ...overrides
})

const withFindAccelerator = (accelerator: string) =>
  DEFAULT_AGENT_SHORTCUTS.map((s) =>
    s.action === 'panel-find' ? { ...s, accelerator } : { ...s }
  )

beforeEach(() => {
  setShortcuts(withFindAccelerator('CommandOrControl+Shift+F'))
})

describe('面板内查找按键', () => {
  it('默认：所有面板统一只认 Ctrl/Cmd+Shift+F', () => {
    expect(isPanelFindKey(key({ ctrlKey: true, shiftKey: true }))).toBe(true)
    expect(isPanelFindKey(key({ metaKey: true, shiftKey: true }))).toBe(true)
    expect(isPanelFindKey(key({ ctrlKey: true }))).toBe(false)
    expect(isPanelFindKey(key({ metaKey: true }))).toBe(false)
    expect(isPanelFindKey(key({ shiftKey: true }))).toBe(false)
  })

  it('按设置改键后只认新组合；清空绑定则彻底禁用', () => {
    setShortcuts(withFindAccelerator('Alt+G'))
    expect(isPanelFindKey(key({ key: 'g', code: 'KeyG', altKey: true }))).toBe(true)
    expect(isPanelFindKey(key({ ctrlKey: true, shiftKey: true }))).toBe(false)

    setShortcuts(withFindAccelerator(''))
    expect(isPanelFindKey(key({ key: 'g', code: 'KeyG', altKey: true }))).toBe(false)
    expect(isPanelFindKey(key({ ctrlKey: true, shiftKey: true }))).toBe(false)
  })

  it('输入法组合中 / 异常修饰键 / 其他键不命中', () => {
    expect(isPanelFindKey(key({ ctrlKey: true, shiftKey: true, isComposing: true }))).toBe(false)
    expect(isPanelFindKey(key({ ctrlKey: true, shiftKey: true, keyCode: 229 }))).toBe(false)
    expect(isPanelFindKey(key({ ctrlKey: true, shiftKey: true, altKey: true }))).toBe(false)
    expect(isPanelFindKey(key({ ctrlKey: true, metaKey: true, shiftKey: true }))).toBe(false)
    expect(isPanelFindKey(key({ ctrlKey: true, shiftKey: true, key: 'a', code: 'KeyA' }))).toBe(false)
    expect(isPanelFindKey(key())).toBe(false)
  })
})
