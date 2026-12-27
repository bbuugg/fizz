/** 当前 xterm 缓冲搜索：不读 PTY、不另存日志；输出更新由官方 addon 自带的 200ms 防抖处理。 */
import { SearchAddon, type ISearchOptions, type ISearchResultChangeEvent } from '@xterm/addon-search'
import type { Terminal } from '@xterm/xterm'
import { isPanelFindKey } from '@fizz/agent-kit/shared/lib/panel-find-shortcut'

export const TERMINAL_SEARCH_LIMIT = 1000
export type TerminalSearchOptions = Pick<ISearchOptions, 'regex' | 'wholeWord' | 'caseSensitive'>
export const EMPTY_SEARCH_RESULT: ISearchResultChangeEvent = { resultIndex: -1, resultCount: 0 }

export function isTerminalSearchRegexValid(query: string, regex?: boolean): boolean {
  if (!regex || !query) return true
  try { new RegExp(query); return true } catch { return false }
}

/** Safari 的 IME 确认可能在 compositionend 后才派发；229 是兼容兜底，不能误触跳转或关闭。 */
export function terminalSearchKeyAction(event: Pick<KeyboardEvent, 'key' | 'isComposing' | 'keyCode' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>): 'next' | 'previous' | 'close' | 'focus' | null {
  if (event.isComposing || event.keyCode === 229) return null
  if (event.key === 'Escape') return 'close'
  if (event.key === 'Enter' && !event.ctrlKey && !event.metaKey && !event.altKey) return event.shiftKey ? 'previous' : 'next'
  // 搜索框已打开时再按当前配置的面板查找键，重新聚焦输入框并全选（不涉及 PTY）。
  if (isPanelFindKey(event)) return 'focus'
  return null
}

export function createTerminalSearch(
  term: Terminal,
  onResults: (result: ISearchResultChangeEvent) => void,
  decorations: () => NonNullable<ISearchOptions['decorations']>
) {
  const addon = new SearchAddon({ highlightLimit: TERMINAL_SEARCH_LIMIT })
  term.loadAddon(addon)
  let disposed = false
  let hasSearchSelection = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const subscription = addon.onDidChangeResults(onResults)
  const cancelPending = () => { clearTimeout(timer); timer = undefined }
  const clear = () => {
    cancelPending()
    if (disposed) return
    // 面板显隐和主题变化也会触发 clear；没有搜索时不得抹掉用户手动选中的终端文本。
    if (hasSearchSelection) {
      addon.clearDecorations()
      term.clearSelection()
      hasSearchSelection = false
    }
    onResults(EMPTY_SEARCH_RESULT)
  }
  const search = (query: string, options: TerminalSearchOptions, direction: 'next' | 'previous' | 'refresh') => {
    cancelPending()
    if (disposed) return
    if (!query || !isTerminalSearchRegexValid(query, options.regex)) { clear(); return }
    const config: ISearchOptions = { ...options, decorations: decorations(), incremental: direction === 'refresh' }
    hasSearchSelection = true
    if (direction === 'previous') addon.findPrevious(query, config)
    else addon.findNext(query, config)
  }
  return {
    clear,
    search,
    schedule(query: string, options: TerminalSearchOptions) {
      clear()
      if (!disposed && query && isTerminalSearchRegexValid(query, options.regex)) {
        timer = setTimeout(() => search(query, options, 'refresh'), 120)
      }
    },
    dispose() {
      if (disposed) return
      cancelPending()
      disposed = true
      subscription.dispose()
      // 从 xterm 的 addon 管理器移除；Terminal.dispose() 不会再重复销毁它。
      addon.dispose()
    }
  }
}
export type TerminalSearchController = ReturnType<typeof createTerminalSearch>
