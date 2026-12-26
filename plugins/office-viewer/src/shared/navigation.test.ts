/** 防回归：header 翻页跨沙箱后仍受首尾页约束，畸形消息不能变成宿主 UI 数据或命令。 */
import { describe, expect, it } from 'vitest'
import { movePage, readNavigationCommand, readNavigationState } from './navigation'

describe('Office header navigation protocol', () => {
  it('accepts slides and worksheet states, including an empty presentation', () => {
    const slides = { page: 2, totalPages: 3, sheets: [], sheetIndex: 0 }
    expect(readNavigationState(slides)).toEqual(slides)
    const sheet = { page: 1, totalPages: 1, sheets: ['<img src=x>', 'Sheet 2'], sheetIndex: 1 }
    expect(readNavigationState(sheet)).toEqual(sheet)
    expect(readNavigationState({ ...slides, page: 0, totalPages: 0 })).not.toBeNull()
  })
  it('rejects invalid counts, selection, non-text names and arbitrary payloads', () => {
    const valid = { page: 1, totalPages: 3, sheets: ['A'], sheetIndex: 0 }
    for (const patch of [{ page: 4 }, { page: 0 }, { page: 1.2 }, { totalPages: Infinity }, { totalPages: -1 }, { sheets: [123] }, { sheetIndex: 1 }, { sheetIndex: -1 }]) {
      expect(readNavigationState({ ...valid, ...patch })).toBeNull()
    }
    expect(readNavigationState(null)).toBeNull()
    expect(readNavigationState('1/2')).toBeNull()
  })
  it('only accepts known page and sheet commands', () => {
    expect(readNavigationCommand({ type: 'page', direction: 1 })).toEqual({ type: 'page', direction: 1 })
    expect(readNavigationCommand({ type: 'sheet', index: 2 })).toEqual({ type: 'sheet', index: 2 })
    for (const value of [null, { type: 'page', direction: 2 }, { type: 'sheet', index: -1 }, { type: 'sheet', index: 1.5 }, { type: 'sheet', index: 4000 }, { type: 'load', url: 'https://example.com' }]) expect(readNavigationCommand(value)).toBeNull()
  })
  it('clamps rapid repeated page commands and empty presentations', () => {
    expect(movePage(0, 3, -1)).toBe(0)
    expect(movePage(2, 3, 1)).toBe(2)
    expect(movePage(0, 3, 1)).toBe(1)
    expect(movePage(2, 3, -1)).toBe(1)
    expect(movePage(0, 0, 1)).toBe(0)
  })
})
