/**
 * 这条测试在防什么回归：
 *
 * 全局快捷键（Electron `globalShortcut`）录制时的可用性判定。它比应用内快捷键更严：
 * - 必须带 Ctrl / Alt / CommandOrControl 或功能键（裸字母会抢走系统输入）；
 * - 不接受单修饰键（`AltRight` 之类是应用内「按住说话」用的，系统热键注册不了）。
 */
import { describe, expect, it } from 'vitest'
import { isUsableGlobalAccelerator } from './global-shortcut'

describe('isUsableGlobalAccelerator', () => {
  it('接受带修饰键的组合与功能键', () => {
    expect(isUsableGlobalAccelerator('Alt+Space')).toBe(true)
    expect(isUsableGlobalAccelerator('CommandOrControl+Shift+K')).toBe(true)
    expect(isUsableGlobalAccelerator('F5')).toBe(true)
  })

  it('拒绝空值、裸字母与单修饰键', () => {
    expect(isUsableGlobalAccelerator('')).toBe(false)
    expect(isUsableGlobalAccelerator('A')).toBe(false)
    expect(isUsableGlobalAccelerator('AltRight')).toBe(false)
    expect(isUsableGlobalAccelerator('ControlLeft')).toBe(false)
  })
})
