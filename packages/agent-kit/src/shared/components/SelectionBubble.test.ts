/**
 * 这条测试在防什么回归：手机端长按 / 拖动选区都是触摸 pointerdown，绝不能在这里清选区；
 * 鼠标左键点别处才清（shift 扩选除外）。改用 pointerType 分流后不再依赖会被 WebView
 * 补发兼容 mousedown 误伤的旧路径。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { shouldClearSelectionOnPointerDown } from './SelectionBubble'

describe('shouldClearSelectionOnPointerDown', () => {
  it('触摸不清选区（长按 / 滚动 / 拖手柄都走触摸 pointerdown）', () => {
    expect(shouldClearSelectionOnPointerDown({ pointerType: 'touch', button: 0, shiftKey: false })).toBe(false)
  })

  it('鼠标左键单击清选区，shift 扩选 / 右键不清', () => {
    expect(shouldClearSelectionOnPointerDown({ pointerType: 'mouse', button: 0, shiftKey: false })).toBe(true)
    expect(shouldClearSelectionOnPointerDown({ pointerType: 'pen', button: 0, shiftKey: false })).toBe(true)
    expect(shouldClearSelectionOnPointerDown({ pointerType: 'mouse', button: 0, shiftKey: true })).toBe(false)
    expect(shouldClearSelectionOnPointerDown({ pointerType: 'mouse', button: 2, shiftKey: false })).toBe(false)
  })

  it('浮层层级必须高于手机壳内容页的 z-[100]（否则选了字整个气泡被页面盖住）', () => {
    const source = readFileSync(new URL('./SelectionBubble.tsx', import.meta.url), 'utf8')
    expect(source).toContain("'fixed z-[120] -translate-x-1/2'")
    expect(source).not.toContain("'fixed z-50 -translate-x-1/2'")
  })
})
