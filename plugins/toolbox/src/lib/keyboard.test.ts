// 防回归：键盘测试不能在标签隐藏时吞掉工作台输入，也不能拦截退出和导航快捷键。
import { describe, expect, it } from 'vitest'
import { shouldCaptureKeyboardKey } from './keyboard'
const key = { key: 'a', ctrlKey: false, metaKey: false }
describe('keyboard tester isolation', () => {
  it('测试区外的按键不捕获', () => { expect(shouldCaptureKeyboardKey(key, false)).toBe(false) })
  it('测试区内普通按键可以捕获', () => { expect(shouldCaptureKeyboardKey(key, true)).toBe(true) })
  it('保留键盘焦点导航', () => { expect(shouldCaptureKeyboardKey({ ...key, key: 'Tab' }, true)).toBe(false) })
  it('保留退出键', () => { expect(shouldCaptureKeyboardKey({ ...key, key: 'Escape' }, true)).toBe(false) })
  it('保留工作台 Ctrl 快捷键', () => { expect(shouldCaptureKeyboardKey({ ...key, ctrlKey: true }, true)).toBe(false) })
  it('保留工作台 Command 快捷键', () => { expect(shouldCaptureKeyboardKey({ ...key, metaKey: true }, true)).toBe(false) })
})
