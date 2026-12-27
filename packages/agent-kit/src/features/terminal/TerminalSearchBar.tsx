/** 当前终端内的非模态查找栏：覆盖显示，不挤压 xterm 网格，也不改变 PTY 尺寸。 */
import { useId, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, CaseSensitive, Regex, WholeWord, X } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { IconTip } from '@fizz/agent-kit/shared/components/IconTip'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { TERMINAL_SEARCH_LIMIT, terminalSearchKeyAction, type TerminalSearchOptions } from './terminal-search'
import type { TerminalSearchState } from './use-terminal-search'

export function TerminalSearchBar({ search }: { search: TerminalSearchState }) {
  const tr = useT()
  const id = useId()
  const { query, options, result, invalidRegex } = search
  const count = result.resultCount >= TERMINAL_SEARCH_LIMIT ? `${TERMINAL_SEARCH_LIMIT}+` : String(result.resultCount)
  const status = invalidRegex ? tr('正则表达式无效')
    : !query ? tr('输入内容开始搜索')
    : result.resultCount === 0 ? tr('没有匹配结果')
    : `${result.resultIndex >= 0 ? result.resultIndex + 1 : '—'} / ${count}`
  const navigationDisabled = !query || invalidRegex
  const optionButton = (key: keyof TerminalSearchOptions, label: string, icon: ReactNode) => (
    <IconTip label={label}>
      <Button type="button" size="icon-sm" variant={options[key] ? 'secondary' : 'ghost'}
        className="pointer-coarse:min-h-10 pointer-coarse:min-w-10" aria-label={label} aria-pressed={Boolean(options[key])}
        onClick={() => search.setOptions(previous => ({ ...previous, [key]: !previous[key] }))}>
        {icon}
      </Button>
    </IconTip>
  )
  return (
    <div className="absolute inset-x-2 top-2 z-40 ml-auto max-w-sm space-y-1 rounded-lg border border-border bg-popover p-2 text-popover-foreground shadow-md"
      role="search" aria-label={tr('搜索终端内容')}
      onKeyDown={event => {
        const action = terminalSearchKeyAction(event.nativeEvent)
        if (!action) return
        event.preventDefault()
        event.stopPropagation()
        if (action === 'close') search.closeSearch()
        else if (action === 'focus') { search.inputRef.current?.focus(); search.inputRef.current?.select() }
        else search.navigate(action)
      }}>
      <div className="flex items-center gap-1">
        <label htmlFor={id} className="sr-only">{tr('搜索终端内容')}</label>
        <Input id={id} ref={search.inputRef} variant="muted" value={query}
          onChange={event => search.setQuery(event.target.value)}
          placeholder={tr('搜索当前终端…')} autoComplete="off" spellCheck={false} autoCapitalize="none" enterKeyHint="search"
          aria-invalid={invalidRegex || undefined} aria-describedby={`${id}-hint ${id}-status`}
          className="h-8 min-w-0 flex-1 text-base sm:text-xs" />
        <IconTip label={tr('关闭搜索')}>
          <Button type="button" size="icon-sm" variant="ghost" className="pointer-coarse:min-h-10 pointer-coarse:min-w-10"
            aria-label={tr('关闭搜索')} onClick={() => search.closeSearch()}><X aria-hidden="true" /></Button>
        </IconTip>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {optionButton('caseSensitive', tr('区分大小写'), <CaseSensitive aria-hidden="true" />)}
        {optionButton('wholeWord', tr('全词匹配'), <WholeWord aria-hidden="true" />)}
        {optionButton('regex', tr('正则表达式'), <Regex aria-hidden="true" />)}
        <span id={`${id}-status`} role="status" aria-atomic="true" className="min-w-0 flex-1 text-right text-xs text-muted-foreground">{status}</span>
        <IconTip label={tr('上一个匹配（Shift+Enter）')}>
          <Button type="button" size="icon-sm" variant="ghost" className="pointer-coarse:min-h-10 pointer-coarse:min-w-10"
            disabled={navigationDisabled} aria-label={tr('上一个匹配（Shift+Enter）')} onClick={() => search.navigate('previous')}><ArrowUp aria-hidden="true" /></Button>
        </IconTip>
        <IconTip label={tr('下一个匹配（Enter）')}>
          <Button type="button" size="icon-sm" variant="ghost" className="pointer-coarse:min-h-10 pointer-coarse:min-w-10"
            disabled={navigationDisabled} aria-label={tr('下一个匹配（Enter）')} onClick={() => search.navigate('next')}><ArrowDown aria-hidden="true" /></Button>
        </IconTip>
      </div>
      <p id={`${id}-hint`} className="text-xs leading-relaxed text-muted-foreground">
        {tr('仅搜索当前终端保留的屏幕与滚动缓冲。')}
        {result.resultCount >= TERMINAL_SEARCH_LIMIT && <> {tr('最多高亮 {count} 处匹配，仍可继续跳转。', { count: TERMINAL_SEARCH_LIMIT })}</>}
      </p>
    </div>
  )
}
