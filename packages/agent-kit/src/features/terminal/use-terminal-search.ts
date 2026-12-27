/** 搜索状态属于单个终端面板；attach 只由 xterm 创建期调用，搜索开关绝不能重建 PTY。 */
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import type { Terminal } from '@xterm/xterm'
import { buildTerminalSearchDecorations } from './terminal-theme'
import { createTerminalSearch, EMPTY_SEARCH_RESULT, isTerminalSearchRegexValid, type TerminalSearchController, type TerminalSearchOptions } from './terminal-search'

export function useTerminalSearch(termRef: RefObject<Terminal | null>, termEpoch: number, visible: boolean, themeRevision: number) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [options, setOptions] = useState<TerminalSearchOptions>({ regex: false, wholeWord: false, caseSensitive: false })
  const [result, setResult] = useState(EMPTY_SEARCH_RESULT)
  const [focusSeq, setFocusSeq] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const isOpenRef = useRef(false)
  const controllerRef = useRef<TerminalSearchController | null>(null)
  const currentRef = useRef({ open, query, options, visible })
  currentRef.current = { open, query, options, visible }
  const invalidRegex = !isTerminalSearchRegexValid(query, options.regex)

  const attach = useCallback((term: Terminal) => {
    const controller = createTerminalSearch(term, setResult, () => buildTerminalSearchDecorations(term.element))
    controllerRef.current = controller
    setResult(EMPTY_SEARCH_RESULT)
    return () => {
      controller.dispose()
      if (controllerRef.current === controller) controllerRef.current = null
    }
  }, [])
  const openSearch = useCallback(() => {
    isOpenRef.current = true
    setOpen(true)
    setFocusSeq(n => n + 1)
  }, [])
  const closeSearch = useCallback((restoreFocus = true) => {
    isOpenRef.current = false
    setOpen(false)
    controllerRef.current?.clear()
    if (restoreFocus) termRef.current?.focus()
  }, [termRef])
  const refresh = useCallback(() => {
    const current = currentRef.current
    if (isOpenRef.current && current.visible) controllerRef.current?.schedule(current.query, current.options)
  }, [])
  const navigate = useCallback((direction: 'next' | 'previous') => {
    const current = currentRef.current
    if (isOpenRef.current) controllerRef.current?.search(current.query, current.options, direction)
  }, [])

  useEffect(() => {
    if (open && visible) controllerRef.current?.schedule(query, options)
    else controllerRef.current?.clear()
  }, [open, visible, query, options, termEpoch, themeRevision])
  useEffect(() => {
    if (!open || !visible) return
    // 菜单退场会把焦点还给触发按钮，等这一帧结束后再交给搜索框。
    const frame = requestAnimationFrame(() => { inputRef.current?.focus(); inputRef.current?.select() })
    return () => cancelAnimationFrame(frame)
  }, [open, visible, focusSeq, termEpoch])

  return { open, query, setQuery, options, setOptions, result, invalidRegex, inputRef, isOpenRef, attach, openSearch, closeSearch, refresh, navigate }
}
export type TerminalSearchState = ReturnType<typeof useTerminalSearch>
