/**
 * 消息正文里的**引用 chip**：把正文里的引用（`./fizz-quote?…` 行内链接，或老版本的
 * `> 原文` + 末行指针）换成带引号图标的小 chip，点一下跳回被引用的原文并闪烁高亮。
 *
 * 分三层，互不依赖：
 * - `quoteCardsPlugin`：rehype 阶段把引用（链接 / 引用块）换成 `<quote-card>`。
 *   写在 hast 上而不是先改 markdown 文本：代码块里的 `>` 与链接天然不受影响。
 * - `QuoteCardElement`：`components` 里同名的渲染器，负责画 chip。
 * - `QuoteJumpContext`：消息区（`ChatSurface`）提供的「跳到那段并高亮」，chip 与输入框里
 *   的引用 chip 共用 —— 谁都不必逐层传回调。
 *
 * ⚠️ 插件排在默认 rehype 插件（含 sanitize allowlist / harden）**之后**：提前换成
 * `<quote-card>` 会被 sanitize 当成未知标签拆掉；而 `./fizz-quote?…` 会被 harden 归一成
 * `/fizz-quote?…`（两种前缀 `quoteMarkOfLink` 都认）。
 *
 * chip 是**可折行的行内文字**：先按 20rem 预算生成省略预览，再由浏览器利用当前行余量、
 * 必要时逐字折行；原文后的批注仍接在后面，和输入框里的引用保持一致。
 *
 * 外观与输入框里的引用 chip、以及正文里的 `@文件` 同一档：**无底色、无边框**，只有主色
 * 文字 + 引号图标，可跳转时 hover 加下划线。引用够长了，再垫一块底只会把整段正文切碎。
 */
import { createContext, useContext, type ReactNode } from 'react'
import { Quote } from 'lucide-react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { quoteMarkOfLink, quoteMarkOfText, type QuoteMark } from '@fizz/contracts/quote-pointer'
import { useQuotePreview } from './quote-preview'

/** hast 节点的最小形状（只声明这里用到的字段） */
interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

/** 点击引用 → 跳回源消息并高亮；没有消息区（片段渲染 / 工作台）时不在 Provider 里 */
const QuoteJumpContext = createContext<((mark: QuoteMark) => void) | null>(null)

export function QuoteJumpProvider({
  value,
  children
}: {
  value: (mark: QuoteMark) => void
  children: ReactNode
}) {
  return <QuoteJumpContext.Provider value={value}>{children}</QuoteJumpContext.Provider>
}

/** 取「跳到引用」的回调；没有宿主时返回 `null`（chip 仍然渲染，只是不可点） */
export function useQuoteJump(): ((mark: QuoteMark) => void) | null {
  return useContext(QuoteJumpContext)
}

/** hast 子树 → 纯文本（链接的 label 只有文字，这里兜底摊平） */
function textOf(node: HastNode): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

/**
 * 旧版引用块 → 逐行文本。
 *
 * ⚠️ markdown 里连续几行 `>` 是**一个段落 + 软换行**，不是几个段落 —— 引用原文和末尾的
 * 指针常常落在同一个 `<p>` 里（指针前面没有空行）。所以这里按「段落切行 + `<br>` 切行」
 * 把整块摊平成行，再按行判定，而不是要求「最后一个 `<p>` 就是指针」。
 */
function quoteLines(node: HastNode): string[] {
  const parts: string[] = []
  const walk = (item: HastNode): void => {
    if (item.type === 'text') {
      parts.push(item.value ?? '')
      return
    }
    if (item.tagName === 'br') {
      parts.push('\n')
      return
    }
    const block = item.tagName === 'p' || item.tagName === 'div'
    for (const child of item.children ?? []) walk(child)
    if (block) parts.push('\n')
  }
  for (const child of node.children ?? []) walk(child)
  const lines = parts.join('').replace(/\n$/, '').split('\n')
  // 末尾的空行不算内容（空行是段落的边界，不是引用的一部分）
  while (lines.length > 0 && !lines[lines.length - 1]!.trim()) lines.pop()
  return lines
}

/** 一条引用 → `<quote-card>` 节点（子节点留可读原文：选中复制拿到的不是空标签） */
function cardOf(mark: QuoteMark): HastNode {
  return {
    type: 'element',
    tagName: 'quote-card',
    properties: {
      text: mark.text,
      comment: mark.comment,
      source: mark.source,
      messageId: mark.messageId,
      start: mark.start,
      end: mark.end,
      prefix: mark.prefix,
      suffix: mark.suffix
    },
    children: [{ type: 'text', value: mark.comment || mark.text }]
  }
}

/**
 * 一个引用 → `<quote-card>`；不是引用时返回 `null`。
 *
 * 两种形态：
 * - **行内链接**（新）：`<a href="/fizz-quote?…">原文</a>` —— `quoteMarkOfLink` 判据；
 * - **引用块**（旧）：整块摊平之后**最后一行**能解析出 `fizz-quote://` 指针。普通引用块
 *   （用户历史消息里手打的 `> 原文`）最后一行不是指针，原样保留。
 */
export function quoteCardOf(node: HastNode): HastNode | null {
  if (node.type !== 'element') return null
  if (node.tagName === 'a') {
    const mark = quoteMarkOfLink(textOf(node), String(node.properties?.href ?? ''))
    return mark ? cardOf(mark) : null
  }
  if (node.tagName !== 'blockquote') return null
  const lines = quoteLines(node)
  const last = lines[lines.length - 1]
  if (!last) return null
  const mark = quoteMarkOfText(last)
  if (!mark) return null
  const text = lines.slice(0, -1).join('\n').trim()
  if (!text) return null
  return cardOf({ ...mark, text })
}

/** rehype 插件本体：就地替换 children（与 `mentionChipsPlugin` 同一个写法） */
export function quoteCardsPlugin() {
  return (tree: HastNode) => {
    const visit = (node: HastNode): void => {
      if (!node.children) return
      node.children = node.children.map((child) => {
        const card = quoteCardOf(child)
        if (card) return card
        visit(child)
        return child
      })
    }
    visit(tree)
  }
}

const toNumber = (value: unknown): number => {
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * `<quote-card>` 的 React 渲染。
 *
 * - **行内可折行**：先按与输入框相同的文字宽度预算缩短预览，再用当前行余量并允许长词折行；
 * - 原文预览后显示批注，与输入框的顺序一致；
 * - 前面一枚引号图标，后面一句可读文字，点一下跳回源消息、那段原文会闪烁高亮；
 * - **不垫底色**（与 `FileMentionChip` 同档）：`bg-transparent p-0`，只靠主色文字区分。
 *
 * 没有跳转通道时退化成静态 chip —— 按了没反应比不可点更糟（与 `FileMentionChip` 同一条）。
 */
export function QuoteCardElement(props: Record<string, unknown>) {
  const t = useT()
  const jump = useQuoteJump()
  const text = typeof props.text === 'string' ? props.text : ''
  const comment = typeof props.comment === 'string' ? props.comment : ''
  /** 输入框同样把引用与批注压成单行，再交给浏览器自然折行。 */
  const displayText = text.replace(/\s+/g, ' ').trim()
  const displayComment = comment.replace(/\s+/g, ' ').trim()
  const preview = useQuotePreview(displayText || t('（空引用）'))
  const source = typeof props.source === 'string' ? props.source : ''
  const messageId = typeof props.messageId === 'string' ? props.messageId : ''
  const mark: QuoteMark = {
    messageId,
    text,
    start: toNumber(props.start),
    end: toNumber(props.end),
    prefix: typeof props.prefix === 'string' ? props.prefix : '',
    suffix: typeof props.suffix === 'string' ? props.suffix : '',
    source,
    comment
  }
  /** 没有出处（跨消息划选 / 老草稿）的引用点不动，就别给手型光标 —— 按了没反应更糟 */
  const canJump = messageId ? jump : null
  const onJump = () => canJump?.(mark)
  const className = cn(
    'mx-0.5 inline whitespace-normal break-all bg-transparent p-0 align-baseline text-left text-sm text-primary',
    canJump ? 'cursor-pointer underline-offset-2 hover:underline' : ''
  )
  const title = source ? `${source} · ${text}` : text
  const body = (
    <>
      <Quote aria-hidden="true" className="mr-0.5 inline size-3 align-[-0.15em]" />
      <span className="sr-only">{displayText || t('（空引用）')}</span>
      <span ref={preview.ref} aria-hidden="true" className="select-none">{preview.text}</span>
    </>
  )
  return (
    <>
      {canJump ? (
        <button
          type="button"
          onClick={onJump}
          data-quote-card=""
          title={title}
          className={cn(className, 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring')}
        >
          {body}
        </button>
      ) : (
        <span data-quote-card="" title={title} className={className}>
          {body}
        </span>
      )}
      {displayComment && (
        <span className="mx-0.5 inline whitespace-normal break-all text-foreground" title={comment}>
          {displayComment}
        </span>
      )}
    </>
  )
}
