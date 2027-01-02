/**
 * 手机 / 平板只读文本预览：不用 Monaco，渲染成可选择的原生 DOM。
 *
 * Monaco 的正文是虚拟化 span + 自己维护的鼠标选区模型，没有触摸选区的拖拽手柄：
 * 手机上拖拽会被当成滚动、长按也进不了系统原生选区。只读场景（文件预览 / 文件面板
 * 预览态）不需要编辑能力，直接渲染 `<pre><code>` 结构就能交给系统长按选词、拖手柄、
 * 复制；同时沿用 `SelectionBubbleLayer` 的「添加到会话 / 复制」气泡，与 Markdown 预览、
 * diff 正文同一套交互。
 *
 * 小文件走 Shiki；大文件按行数/字符预算分段，超长单行也分段，原文不截断。
 * 不用虚拟列表回收正在选择的 DOM，保留每一段内的系统选字/复制。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, MessageSquarePlus } from 'lucide-react'
import { codeToTokens, type BundledLanguage, type ThemeRegistrationAny } from 'shiki'
import { CodeBlock, CodeBlockContent, CodeBlockLine } from '@fizz/ui/code-block'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { languageOfFile } from '@fizz/agent-kit/shared/lib/code-language'
import { shikiLanguageOf } from '@fizz/agent-kit/shared/lib/diff-segments'
import { useCodeTheme } from '@fizz/agent-kit/shared/lib/code-theme'
import { loadCodeFontSize, subscribeCodeFontSize } from '@fizz/agent-kit/shared/lib/code-font'
import {
  SelectionBubbleLayer,
  type SelectionBubbleAction
} from '@fizz/agent-kit/shared/components/SelectionBubble'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import type { FileRevealTarget } from '@fizz/agent-kit/features/files/file-reveal-channel'
import { Button } from '@fizz/ui/button'
import { Input } from '@fizz/ui/input'
import { AUTO_HIDE_SCROLLBAR_CLASS, useAutoHideScrollbarState } from '@fizz/agent-kit/shared/components/AutoHideScrollbar'
import { buildTextLayout, canHighlightText, pageOfLine } from './read-only-text-layout'
import './read-only-file-text.css'

type LineToken = { text: string; color?: string }

/** 亮暗只看 `<html class="dark">`（与 `applyThemeClass` 一致），切换主题时重算高亮 */
function useIsDarkClass(): boolean {
  const [dark, setDark] = useState(
    () => typeof document !== 'undefined' && document.documentElement.classList.contains('dark')
  )
  useEffect(() => {
    if (typeof document === 'undefined') return
    const el = document.documentElement
    const observer = new MutationObserver(() => setDark(el.classList.contains('dark')))
    observer.observe(el, { attributes: true, attributeFilter: ['class'] })
    return () => observer.disconnect()
  }, [])
  return dark
}

/** 一行 token 渲染成 span；拼接结果与原文不一致（Shiki 偶尔丢弃纯空白）时退回纯文本 */
function renderLine(line: string, tokens: LineToken[] | undefined): ReactNode {
  if (!tokens || tokens.length === 0) return line
  if (tokens.map((token) => token.text).join('') !== line) return line
  return tokens.map((token, index) => (
    <span key={index} style={token.color ? { color: token.color } : undefined}>
      {token.text}
    </span>
  ))
}

export interface ReadOnlyFileTextProps {
  value: string
  fileName: string
  path?: string
  wordWrap: 'on' | 'off'
  lineNumbers: boolean
  reveal?: FileRevealTarget
  onInsertSnippet?: (snippet: EditorSnippet) => void
  className?: string
}

export function ReadOnlyFileText({
  value,
  fileName,
  path,
  wordWrap,
  lineNumbers,
  reveal,
  onInsertSnippet,
  className
}: ReadOnlyFileTextProps) {
  const t = useT()
  const { shiki } = useCodeTheme()
  const dark = useIsDarkClass()
  const [fontSize, setFontSize] = useState<number>(() => loadCodeFontSize())
  useEffect(() => subscribeCodeFontSize(setFontSize), [])
  const [highlight, setHighlight] = useState<{ text: string; theme: ThemeRegistrationAny; lang: string; rows: LineToken[][] } | null>(null)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const revealedNonceRef = useRef<number | null>(null)
  const { scrolling, show } = useAutoHideScrollbarState()

  const normalized = useMemo(() => value.replace(/\r\n?/g, '\n'), [value])
  const layout = useMemo(() => buildTextLayout(normalized), [normalized])
  const [pageState, setPageState] = useState({ text: normalized, index: 0 })
  useEffect(() => { setPageState({ text: normalized, index: 0 }) }, [normalized])
  const pageIndex = pageState.text === normalized ? Math.min(pageState.index, layout.pages.length - 1) : 0
  const page = layout.pages[pageIndex]
  const paged = layout.pages.length > 1
  const pageText = useMemo(() => {
    const text = normalized.slice(page.start, page.end)
    return page.endLine < layout.lineCount && text.endsWith('\n') ? text.slice(0, -1) : text
  }, [normalized, page, layout.lineCount])
  const lines = useMemo(() => pageText.split('\n'), [pageText])
  const lang = shikiLanguageOf(path ?? fileName)
  const theme = dark ? shiki[1] : shiki[0]
  const highlightAllowed = useMemo(() => !paged && canHighlightText(normalized, layout.lineCount), [paged, normalized, layout.lineCount])

  useEffect(() => {
    if (!lang || !highlightAllowed) {
      setHighlight(null)
      return
    }
    let alive = true
    void codeToTokens(normalized, { lang: lang as BundledLanguage, theme })
      .then(({ tokens }) => {
        if (!alive) return
        setHighlight({ text: normalized, lang, theme,
          rows: tokens.map((row) => row.map((token) => ({ text: token.content, color: token.color }))) })
      })
      .catch(() => {
        // 语言未打包 / 解析失败：保持纯文本，正文不能消失
        if (alive) setHighlight(null)
      })
    return () => {
      alive = false
    }
  }, [normalized, lang, theme, highlightAllowed])

  const tokenLines = highlightAllowed && highlight?.text === normalized && highlight.theme === theme && highlight.lang === lang ? highlight.rows : null
  // 滚动条显隐也会 setState；不能因此重新创建全部行与着色 span。
  const rows = useMemo(() => lines.map((line, index) => (
    <CodeBlockLine key={page.startLine + index} data-line={page.startLine + index}>
      {renderLine(line, tokenLines?.[index])}
    </CodeBlockLine>
  )), [lines, tokenLines, page.startLine])

  const revealNonce = reveal?.nonce
  const revealLine = reveal?.line
  useEffect(() => {
    if (revealNonce === undefined || revealNonce === revealedNonceRef.current) return
    if (!normalized) return
    const root = rootRef.current
    if (!root) return
    const line = Math.min(Math.max(1, Math.floor(revealLine ?? 1)), layout.lineCount)
    const targetPage = pageOfLine(layout.pages, line)
    if (targetPage !== pageIndex) {
      setPageState({ text: normalized, index: targetPage })
      return
    }
    const target = root.querySelector<HTMLElement>(`[data-line="${line}"]`)
    if (!target) return
    target.scrollIntoView({ block: 'center' })
    revealedNonceRef.current = revealNonce
  }, [revealNonce, revealLine, normalized, layout, pageIndex])

  const onInsertSnippetRef = useRef(onInsertSnippet)
  onInsertSnippetRef.current = onInsertSnippet
  const language = languageOfFile(fileName)
  const actions: SelectionBubbleAction<undefined>[] = [
    ...(onInsertSnippet && path
      ? [
          {
            id: 'insert',
            label: t('添加到会话'),
            icon: <MessageSquarePlus className="size-3.5" />,
            onSelect: (_context: undefined, selection: { text: string }) =>
              onInsertSnippetRef.current?.({ path, text: selection.text, language })
          }
        ]
      : []),
    { id: 'copy', kind: 'copy' }
  ]

  return (
    <div
      data-file-text-preview
      ref={rootRef}
      className={cn(
        'relative flex h-full min-h-0 flex-col select-text [-webkit-user-select:text]',
        className
      )}
    >
      {paged && (
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-border px-2 py-1 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1" role="status">
            {t('大文件分段预览 · 第 {page}/{total} 段 · 行 {start}–{end}', { page: pageIndex + 1, total: layout.pages.length, start: page.startLine, end: page.endLine })}
          </span>
          <form className="flex items-center gap-1" onSubmit={(event) => {
            event.preventDefault()
            const input = event.currentTarget.elements.namedItem('page') as HTMLInputElement
            const next = input.valueAsNumber
            if (Number.isFinite(next)) setPageState({ text: normalized, index: Math.max(0, Math.min(layout.pages.length - 1, Math.floor(next) - 1)) })
          }}>
            <Input variant="muted" key={pageIndex} name="page" type="number" min={1} max={layout.pages.length}
              defaultValue={pageIndex + 1} aria-label={t('预览分段页码')}
              className="h-7 w-16 px-2 text-xs text-foreground" />
            <Button type="submit" variant="ghost" size="sm">{t('跳转')}</Button>
          </form>
          <Button variant="ghost" size="icon-sm" disabled={pageIndex === 0}
            aria-label={t('上一段')} onClick={() => setPageState({ text: normalized, index: pageIndex - 1 })}>
            <ChevronLeft className="size-4" />
          </Button>
          <Button variant="ghost" size="icon-sm" disabled={pageIndex === layout.pages.length - 1}
            aria-label={t('下一段')} onClick={() => setPageState({ text: normalized, index: pageIndex + 1 })}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}
      <CodeBlock className="min-h-0 flex-auto rounded-none bg-background text-foreground">
        <CodeBlockContent
          key={page.start}
          wrap={wordWrap === 'on'}
          lineNumbers={lineNumbers}
          startLine={page.startLine}
          data-scrolling={scrolling ? 'true' : undefined}
          onScroll={show}
          className={cn('h-full min-h-0 text-foreground', AUTO_HIDE_SCROLLBAR_CLASS)}
          style={{ fontSize, tabSize: 2 }}
        >
          {rows}
        </CodeBlockContent>
      </CodeBlock>
      <SelectionBubbleLayer scopeRef={rootRef} actions={actions} />
    </div>
  )
}
