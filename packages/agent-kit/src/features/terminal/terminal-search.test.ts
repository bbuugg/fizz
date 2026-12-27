/** 防回归：搜索只操作当前 xterm、输入防抖/取消不留回调，错误正则和输入法确认不得触发搜索导航。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Terminal } from '@xterm/xterm'
import { SearchAddon, type ISearchResultChangeEvent } from '@xterm/addon-search'
const mocks = vi.hoisted(() => ({ createAddon: vi.fn() }))
vi.mock('@xterm/addon-search', () => ({ SearchAddon: vi.fn(function () { return mocks.createAddon() }) }))
import { createTerminalSearch, EMPTY_SEARCH_RESULT, isTerminalSearchRegexValid, terminalSearchKeyAction, TERMINAL_SEARCH_LIMIT } from './terminal-search'

function setup() {
  let notify: ((result: ISearchResultChangeEvent) => void) | undefined
  const unsubscribe = vi.fn()
  const addon = {
    findNext: vi.fn(() => true), findPrevious: vi.fn(() => true), clearDecorations: vi.fn(), dispose: vi.fn(),
    onDidChangeResults: vi.fn((callback: typeof notify) => { notify = callback; return { dispose: unsubscribe } })
  }
  mocks.createAddon.mockReturnValue(addon)
  const term = { loadAddon: vi.fn(), clearSelection: vi.fn() }
  const onResults = vi.fn()
  const decorations = { matchBorder: '#008080', matchOverviewRuler: '#008080', activeMatchColorOverviewRuler: '#008080' }
  const search = createTerminalSearch(term as unknown as Terminal, onResults, () => decorations)
  return { search, addon, term, onResults, decorations, unsubscribe, notify: (result: ISearchResultChangeEvent) => notify?.(result) }
}
beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers() })
afterEach(() => vi.useRealTimers())

describe('当前终端缓冲搜索', () => {
  it('为当前终端挂载独立 addon 并转发匹配计数；同页多个终端互不串结果', () => {
    const first = setup(), second = setup()
    expect(first.term.loadAddon).toHaveBeenCalledWith(first.addon)
    first.notify({ resultIndex: 2, resultCount: 7 })
    expect(first.onResults).toHaveBeenLastCalledWith({ resultIndex: 2, resultCount: 7 })
    expect(second.onResults).not.toHaveBeenCalled()
    expect(first.addon).not.toBe(second.addon)
    expect(SearchAddon).toHaveBeenCalledWith({ highlightLimit: TERMINAL_SEARCH_LIMIT })
  })
  it('连续输入只搜索最后一次，刷新使用 incremental 并传入三种选项和装饰', () => {
    const { search, addon, decorations } = setup()
    search.schedule('a', {})
    vi.advanceTimersByTime(60)
    search.schedule('ab', { regex: true, caseSensitive: true, wholeWord: true })
    vi.advanceTimersByTime(119)
    expect(addon.findNext).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(addon.findNext).toHaveBeenCalledExactlyOnceWith('ab', {
      regex: true, caseSensitive: true, wholeWord: true, incremental: true, decorations
    })
  })
  it('回车或按钮立即导航，取消待执行的增量搜索，不能再跳第二次', () => {
    const { search, addon, decorations } = setup()
    search.schedule('needle', {})
    search.search('needle', {}, 'next')
    vi.runAllTimers()
    expect(addon.findNext).toHaveBeenCalledExactlyOnceWith('needle', { incremental: false, decorations })
    search.search('needle', { caseSensitive: true }, 'previous')
    expect(addon.findPrevious).toHaveBeenCalledExactlyOnceWith('needle', { caseSensitive: true, incremental: false, decorations })
  })
  it('空搜索清空高亮、选区和计数，旧输入不能在关闭后重新出现', () => {
    const { search, addon, term, onResults } = setup()
    search.search('previous result', {}, 'next')
    addon.findNext.mockClear()
    search.schedule('old', {})
    search.schedule('', {})
    vi.runAllTimers()
    expect(addon.findNext).not.toHaveBeenCalled()
    expect(addon.clearDecorations).toHaveBeenCalled()
    expect(term.clearSelection).toHaveBeenCalled()
    expect(onResults).toHaveBeenLastCalledWith(EMPTY_SEARCH_RESULT)
  })
  it('搜索未启用时不清理用户选区，避免显隐或换主题抹掉手动选择', () => {
    const { search, term, addon } = setup()
    search.clear()
    expect(term.clearSelection).not.toHaveBeenCalled()
    expect(addon.clearDecorations).not.toHaveBeenCalled()
    search.search('active', {}, 'next')
    search.clear()
    expect(term.clearSelection).toHaveBeenCalledOnce()
    // 关闭搜索后，下一次显隐/换主题不能再次清掉用户新选的文本。
    search.clear()
    expect(term.clearSelection).toHaveBeenCalledOnce()
  })
  it('错误正则不交给 addon，不保留旧结果；普通文本的同一内容仍可以查找', () => {
    const { search, addon } = setup()
    search.schedule('old', {})
    search.schedule('[', { regex: true })
    search.search('[', { regex: true }, 'next')
    vi.runAllTimers()
    expect(addon.findNext).not.toHaveBeenCalled()
    expect(isTerminalSearchRegexValid('[', true)).toBe(false)
    expect(isTerminalSearchRegexValid('', true)).toBe(true)
    expect(isTerminalSearchRegexValid('err(or)?', true)).toBe(true)
    search.search('[', { regex: false }, 'next')
    expect(addon.findNext).toHaveBeenCalledOnce()
  })
  it('关闭会取消排队搜索，销毁后不再调用已释放的 xterm；允许重复清理', () => {
    const { search, addon, term, unsubscribe } = setup()
    search.schedule('pending', {})
    search.clear()
    vi.runAllTimers()
    expect(addon.findNext).not.toHaveBeenCalled()
    search.schedule('pending again', {})
    search.dispose()
    const clearCount = term.clearSelection.mock.calls.length
    search.dispose()
    search.clear()
    search.search('late', {}, 'next')
    vi.runAllTimers()
    expect(addon.findNext).not.toHaveBeenCalled()
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(addon.dispose).toHaveBeenCalledOnce()
    expect(term.clearSelection).toHaveBeenCalledTimes(clearCount)
  })
})

const key = (overrides: Partial<KeyboardEvent> = {}) => ({
  key: 'Enter', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, isComposing: false, keyCode: 13, ...overrides
})
describe('搜索栏按键', () => {
  it('Enter 下一个、Shift+Enter 上一个、Esc 关闭；Ctrl/Cmd+Shift+F 重新聚焦搜索框', () => {
    expect(terminalSearchKeyAction(key())).toBe('next')
    expect(terminalSearchKeyAction(key({ shiftKey: true }))).toBe('previous')
    expect(terminalSearchKeyAction(key({ key: 'Escape' }))).toBe('close')
    expect(terminalSearchKeyAction(key({ key: 'f', ctrlKey: true }))).toBeNull()
    expect(terminalSearchKeyAction(key({ key: 'f', metaKey: true }))).toBeNull()
    expect(terminalSearchKeyAction(key({ key: 'F', ctrlKey: true, shiftKey: true }))).toBe('focus')
    expect(terminalSearchKeyAction(key({ key: 'F', metaKey: true, shiftKey: true }))).toBe('focus')
    expect(terminalSearchKeyAction(key({ key: 'a' }))).toBeNull()
    expect(terminalSearchKeyAction(key({ ctrlKey: true }))).toBeNull()
  })
  it('中文输入法确认和取消不触发导航；兼容 Safari compositionend/keydown 乱序', () => {
    expect(terminalSearchKeyAction(key({ isComposing: true }))).toBeNull()
    expect(terminalSearchKeyAction(key({ keyCode: 229 }))).toBeNull()
    expect(terminalSearchKeyAction(key({ key: 'Escape', isComposing: true }))).toBeNull()
  })
})
