/**
 * diff 面板右上角的查找条（Ctrl/Cmd + Shift + F 打开）。
 *
 * 只吃受控状态；匹配 / 高亮 / 自动展开折叠块在 `FileDiffView` + `diff-find.ts` 里。
 * 观感与会话内查找条（`chat-find.tsx`）保持一致，方便在两个面板之间切换时不用重新认。
 */
import type { RefObject } from 'react'
import { ChevronDown, ChevronUp, Search, X } from 'lucide-react'
import { Button } from '@fizz/ui/button'
import { useT } from '@fizz/agent-kit/shared/lib/language'

export function DiffFindBar({
  inputRef,
  query,
  onQueryChange,
  count,
  active,
  onGoto,
  onClose,
  belowHeader = true
}: {
  inputRef: RefObject<HTMLInputElement | null>
  query: string
  onQueryChange: (value: string) => void
  count: number
  active: number
  onGoto: (delta: number) => void
  onClose: () => void
  /** 上方有固定的文件头（h-10）时让出那一截；隐藏文件头的 diff（提交详情）贴顶即可 */
  belowHeader?: boolean
}) {
  const t = useT()
  const needle = query.trim()
  return (
    <div
      role="search"
      className="absolute right-2 z-30 flex max-w-[calc(100%_-_1rem)] items-center gap-0.5 rounded-lg border border-border/70 bg-popover/95 py-1 pr-1 pl-1.5 text-popover-foreground shadow-md backdrop-blur-sm animate-in fade-in slide-in-from-top-1 duration-150"
      style={{ top: belowHeader ? '2.75rem' : '0.5rem' }}
    >
      <Search className="size-3.5 shrink-0 text-muted-foreground" />
      <input
        ref={inputRef}
        value={query}
        onChange={(event) => onQueryChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          event.stopPropagation()
          onGoto(event.shiftKey ? -1 : 1)
        }}
        placeholder={t('在 diff 中查找')}
        aria-label={t('在 diff 中查找')}
        spellCheck={false}
        autoComplete="off"
        className="h-6 w-40 max-w-[38vw] min-w-0 bg-transparent px-1 text-sm outline-none placeholder:text-muted-foreground"
      />
      <span className="shrink-0 px-1 text-xs text-muted-foreground tabular-nums">
        {needle === '' ? '' : count === 0 ? t('无结果') : `${active + 1}/${count}`}
      </span>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-6 shrink-0"
        aria-label={t('上一个匹配')}
        disabled={count === 0}
        onClick={() => onGoto(-1)}
      >
        <ChevronUp className="size-3.5" />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-6 shrink-0"
        aria-label={t('下一个匹配')}
        disabled={count === 0}
        onClick={() => onGoto(1)}
      >
        <ChevronDown className="size-3.5" />
      </Button>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        className="size-6 shrink-0"
        aria-label={t('关闭查找')}
        onClick={onClose}
      >
        <X className="size-3.5" />
      </Button>
    </div>
  )
}
