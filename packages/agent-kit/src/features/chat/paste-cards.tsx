/**
 * 消息正文里的**粘贴原文卡片**：把 ```pasted-text 围栏换成一张可展开的卡片。
 *
 * 分三层（与 `quote-cards.tsx` 同一套写法）：
 * - `pasteCardsPlugin`：rehype 阶段把 `<pre><code class="language-pasted-text">` 换成
 *   `<paste-card>`。**必须**在默认 rehype 插件（含 sanitize / harden）之后跑：提前换成
 *   自定义标签会被 sanitize 当成未知元素拆掉；而围栏是 markdown 原生块，过完 sanitize
 *   还是标准的 `pre > code`，插件只需读它的文字。
 * - `PasteCardElement`：`components` 里同名的渲染器，负责画卡片与展开 / 收起。
 *
 * 为什么不用 XML 标签：原文里出现一次闭合标签就会截断块，而未知标签还会被 sanitize
 * 剥掉 —— 聊天记录里只剩一大坨原文，折叠卡片根本做不出来（详见 `composer-doc.ts`
 * 里 `ComposerPasteNode` 的注释）。
 *
 * 折叠状态**不落盘**：消息列表是只读回放，展开与否属于当前视图，刷新后回到收起。
 */
import { useState } from 'react'
import { ChevronDown, FileText } from 'lucide-react'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { PASTE_BLOCK_INFO } from '@fizz/agent-kit/shared/lib/composer-doc'
import { pastePreviewOf, pasteStatsOf } from '@fizz/agent-kit/shared/lib/paste-block'

/** hast 节点的最小形状（与插件内部那份同构，测试里自己声明一份） */
interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

/** hast 子树 → 纯文本（`code` 里只有文字，这里兜底摊平） */
function textOf(node: HastNode): string {
  if (node.type === 'text') return node.value ?? ''
  return (node.children ?? []).map(textOf).join('')
}

function classListOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(String)
  return typeof value === 'string' ? value.split(/\s+/).filter(Boolean) : []
}

/**
 * 一个 `<pre>` → `<paste-card>`；不是粘贴围栏时返回 `null`。
 *
 * 只认 `language-pasted-text` 这一个语言标记：普通代码块（含用户自己粘的）原样保留，
 * 不能被误折成卡片。
 */
export function pasteCardOf(node: HastNode): HastNode | null {
  if (node.type !== 'element' || node.tagName !== 'pre') return null
  const code = node.children?.find((child) => child.tagName === 'code')
  if (!code) return null
  if (!classListOf(code.properties?.className).includes(`language-${PASTE_BLOCK_INFO}`)) return null
  const text = textOf(code)
  if (!text) return null
  // 子节点留可读原文：选中复制拿到的不是空标签
  return {
    type: 'element',
    tagName: 'paste-card',
    properties: { text },
    children: [{ type: 'text', value: text }]
  }
}

/** rehype 插件本体：就地替换 children（与 `quoteCardsPlugin` 同一个写法） */
export function pasteCardsPlugin() {
  return (tree: HastNode) => {
    const visit = (node: HastNode): void => {
      if (!node.children) return
      node.children = node.children.map((child) => {
        const card = pasteCardOf(child)
        if (card) return card
        visit(child)
        return child
      })
    }
    visit(tree)
  }
}

/**
 * `<paste-card>` 的 React 渲染：收起时只显示首行标题与统计，点开看全文。
 *
 * 卡片宽度跟着消息气泡（`w-fit max-w-full`），标题单行截断；展开后的正文按原文换行、
 * 长词断行（日志 / 单行 JSON 不横向撑破气泡）。
 */
export function PasteCardElement(props: Record<string, unknown>) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const text = typeof props.text === 'string' ? props.text : ''
  const stats = pasteStatsOf(text)
  const preview = pastePreviewOf(text) || t('粘贴的原文')
  const statsLabel = t('{lines} 行 · {chars} 字', { lines: stats.lines, chars: stats.chars })

  return (
    <div
      data-paste-card=""
      className="my-1 w-fit max-w-full rounded-lg border border-border bg-card text-sm"
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        title={open ? t('收起') : t('展开全文')}
        className="flex w-full max-w-full cursor-pointer items-start gap-2 px-2.5 py-2 text-left"
      >
        <FileText aria-hidden="true" className="mt-px size-5 shrink-0 text-primary" />
        <span className="min-w-0 flex-1">
          <span className={cn('block text-foreground', open ? '' : 'truncate')}>{preview}</span>
          <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <ChevronDown
              aria-hidden="true"
              className={cn('size-3 transition-transform', open && 'rotate-180')}
            />
            <span>{open ? t('收起') : t('展开全文')}</span>
            <span aria-hidden="true">·</span>
            <span>{statsLabel}</span>
          </span>
        </span>
      </button>
      {open && (
        <div className="max-h-96 overflow-y-auto border-border border-t px-2.5 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
          {text}
        </div>
      )}
    </div>
  )
}
