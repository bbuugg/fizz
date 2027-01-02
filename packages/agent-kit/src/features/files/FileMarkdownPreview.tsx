/**
 * Markdown 文件预览：把工作区里的 `.md` 渲染成和聊天正文**同一套**样子。
 *
 * 共用 `lib/streamdown.ts` 的 `useStreamdownOptions()` —— 代码高亮主题 / 表格 / mermaid / cjk
 * 与 `MessageResponse`（正文）、`ReasoningContent`（思考）完全一致，不会出现「文件里的代码块
 * 和聊天里的代码块两个配色」。外壳带 `sd-md`：`styles.css` 里「代码块 / 表格收敛」那组覆盖
 * 的作用域锚点（拆卡片、单层描边、13px）。
 *
 * 图片走 Streamdown 默认渲染之外的 `MarkdownImage`（可放大 + 悬浮下载），它已被
 * `useStreamdownOptions().components.img` 接管，这里不用再配。
 *
 * 划选正文 → 通用选区气泡（`SelectionBubbleLayer`）浮出「添加到会话 / 复制」；只有调用方
 * 给了 `onInsertSnippet`（会话里的文件标签）才出现「添加到会话」。
 *
 * 正文有至少两个标题时，右侧贴边显示目录按钮：渲染后扫描 `h1`–`h6` 补锚点 id，
 * 点目录项平滑滚到对应标题，并随滚动高亮当前章节。目录只作用于文件预览，不影响聊天正文。
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ListTree, MessageSquarePlus } from 'lucide-react'
import { Streamdown } from 'streamdown'
import { Button } from '@fizz/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@fizz/ui/popover'
import { useStreamdownOptions } from '@fizz/agent-kit/shared/lib/streamdown'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import type { EditorSnippet } from '@fizz/agent-kit/shared/lib/editor-snippet'
import {
  SelectionBubbleLayer,
  type SelectionBubbleAction
} from '@fizz/agent-kit/shared/components/SelectionBubble'
import { assignTocIds, type MarkdownTocItem } from '@fizz/agent-kit/features/files/markdown-toc'
import {
  MarkdownImageSourceContext,
  markdownBaseDirOf,
  rehypeWorkspaceImages,
  type MarkdownImageSource
} from '@fizz/agent-kit/features/files/markdown-image-source'
import type { HtmlPreviewSource } from '@fizz/agent-kit/features/files/FileHtmlPreview'

/** 找最近的纵向滚动容器（文件面板 / 预览弹窗的外壳） */
function findScrollContainer(start: HTMLElement): HTMLElement | null {
  let node = start.parentElement
  while (node) {
    const overflowY = getComputedStyle(node).overflowY
    if (overflowY === 'auto' || overflowY === 'scroll') return node
    node = node.parentElement
  }
  return null
}

export function FileMarkdownPreview({
  markdown,
  className,
  path,
  source,
  onInsertSnippet
}: {
  markdown: string
  className?: string
  /** 工作区相对路径：相对图片解析基准 + 气泡「添加到会话」的出处 */
  path?: string
  /** markdown 里相对图片的数据源（与 HTML 预览同一份 `FilesSource.mediaUrl`） */
  source?: HtmlPreviewSource
  /** 「添加到会话」（会话里的文件标签才传） */
  onInsertSnippet?: (snippet: EditorSnippet) => void
}) {
  const t = useT()
  const baseDir = path !== undefined ? markdownBaseDirOf(path) : null
  /**
   * 相对图片必须在 `harden` 之前改写成中间协议（见 `rehypeWorkspaceImages`）：`harden`
   * 会把裸相对路径直接替换成 `[Image blocked: …]`，`./` 也会被归一成根路径丢掉所在目录。
   */
  const preHardenRehypePlugins = useMemo(
    () => (baseDir === null ? undefined : [rehypeWorkspaceImages(baseDir)]),
    [baseDir]
  )
  const streamdownOptions = useStreamdownOptions({
    beforeHardenRehypePlugins: preHardenRehypePlugins
  })
  const rootRef = useRef<HTMLDivElement | null>(null)
  const onInsertSnippetRef = useRef(onInsertSnippet)
  onInsertSnippetRef.current = onInsertSnippet
  /**
   * 相对图片解析上下文：必须 memo（`MarkdownImage` 的 effect 依赖它，每次渲染换新对象
   * 会反复 revoke / 重拉图片）。`path` 缺省时不提供，行为退回「相对引用原样交给 img」。
   */
  const imageSource = useMemo<MarkdownImageSource | null>(
    () =>
      source && baseDir !== null
        ? { baseDir, mediaUrl: (rel) => source.mediaUrl(rel) }
        : null,
    [source, baseDir]
  )
  const rawId = useId()
  const tocPrefix = useMemo(
    () => `md-toc-${rawId.replace(/[^a-zA-Z0-9_-]/g, '') || 'doc'}`,
    [rawId]
  )
  const headingElsRef = useRef(new Map<string, HTMLElement>())
  const [headings, setHeadings] = useState<MarkdownTocItem[]>([])
  const [tocOpen, setTocOpen] = useState(false)
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null)

  // 标题由 Streamdown 渲染，渲染后扫 DOM 收集（自动跳过代码块里的假标题）
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const nodes = Array.from(root.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6'))
    const texts = nodes.map((node) => node.textContent?.replace(/\s+/g, ' ').trim() ?? '')
    const ids = assignTocIds(texts, tocPrefix)
    const els = new Map<string, HTMLElement>()
    const next: MarkdownTocItem[] = []
    nodes.forEach((node, index) => {
      const text = texts[index]
      if (!text) return
      const id = ids[index]
      node.id = id
      node.style.scrollMarginTop = '12px'
      els.set(id, node)
      next.push({ id, text, level: Number(node.tagName.slice(1)) })
    })
    headingElsRef.current = els
    setHeadings(next)
    setActiveHeadingId((prev) => (prev && els.has(prev) ? prev : next[0]?.id ?? null))
  }, [markdown, tocPrefix])

  // 滚动时高亮当前章节（取视口顶部之前的最后一个标题）
  useEffect(() => {
    if (headings.length === 0) return
    const root = rootRef.current
    if (!root) return
    const scroller = findScrollContainer(root)
    if (!scroller) return
    let raf = 0
    const update = (): void => {
      raf = 0
      const els = headingElsRef.current
      const line = scroller.getBoundingClientRect().top + 32
      let active: string | null = null
      for (const item of headings) {
        const el = els.get(item.id)
        if (!el) continue
        if (el.getBoundingClientRect().top <= line) active = item.id
        else break
      }
      setActiveHeadingId(active ?? headings[0]?.id ?? null)
    }
    const schedule = (): void => {
      if (raf) return
      raf = requestAnimationFrame(update)
    }
    update()
    scroller.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      scroller.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [headings])

  const jumpToHeading = (id: string): void => {
    const el = headingElsRef.current.get(id)
    if (!el) return
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' })
    setActiveHeadingId(id)
    setTocOpen(false)
  }

  const showToc = headings.length >= 2
  const minLevel = headings.reduce((min, item) => Math.min(min, item.level), 6)
  const actions: SelectionBubbleAction<undefined>[] = [
    ...(onInsertSnippet && path
      ? [
          {
            id: 'insert',
            label: t('添加到会话'),
            icon: <MessageSquarePlus className="size-3.5" />,
            onSelect: (_context: undefined, selection: { text: string }) =>
              onInsertSnippetRef.current?.({
                path,
                text: selection.text,
                language: 'markdown'
              })
          }
        ]
      : []),
    { id: 'copy', kind: 'copy' }
  ]
  return (
    <MarkdownImageSourceContext.Provider value={imageSource}>
      <div ref={rootRef} className={cn('min-h-full px-4 py-3', className)}>
      {showToc && (
        <div className="pointer-events-none sticky top-1/5 z-20 -mr-4 -mb-9 flex h-9 justify-end">
          <Popover open={tocOpen} onOpenChange={setTocOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="floating"
                size="icon"
                className="pointer-events-auto w-5 rounded-r-none border-r-0 bg-background text-muted-foreground shadow-sm hover:bg-muted hover:text-foreground"
                aria-label={t('文档目录')}
                title={t('文档目录')}
              >
                <ListTree className="size-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              side="left"
              align="start"
              sideOffset={6}
              collisionPadding={8}
              className="w-64 gap-0 overflow-hidden rounded-xl p-0"
              initialFocus={false}
            >
              <div className="no-scrollbar max-h-[min(420px,var(--available-height,420px))] overflow-y-auto overscroll-contain p-2">
                <div className="px-2 pb-1.5 pt-1 text-xs font-medium text-muted-foreground">
                  {t('文档目录')}
                </div>
                <nav aria-label={t('文档目录')} className="space-y-0.5">
                  {headings.map((heading) => (
                    <button
                      key={heading.id}
                      type="button"
                      title={heading.text}
                      onClick={() => jumpToHeading(heading.id)}
                      style={{
                        paddingLeft: `${8 + Math.max(0, heading.level - minLevel) * 12}px`
                      }}
                      className={cn(
                        'flex w-full items-center rounded-md py-1 pr-2 text-left text-sm transition-colors',
                        heading.id === activeHeadingId
                          ? 'bg-foreground/5 font-medium text-foreground'
                          : 'text-muted-foreground hover:bg-foreground/5 hover:text-foreground'
                      )}
                    >
                      <span className="truncate">{heading.text}</span>
                    </button>
                  ))}
                </nav>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      )}
      <Streamdown
        className="sd-md [&>*:first-child]:mt-0 [&>*:last-child]:mb-0"
        {...streamdownOptions}
      >
        {markdown}
      </Streamdown>
      <SelectionBubbleLayer scopeRef={rootRef} actions={actions} />
      </div>
    </MarkdownImageSourceContext.Provider>
  )
}
