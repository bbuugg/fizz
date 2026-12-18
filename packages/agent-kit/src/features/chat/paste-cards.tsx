/**
 * 消息正文里的**粘贴原文卡片**：把 ```pasted-text 围栏换成一张可展开的卡片。
 *
 * 分三层（与 `quote-cards.tsx` 同一套写法）：
 * - `pasteCardsPlugin`：rehype 阶段把 `<pre><code class="language-pasted-text">` 换成
 *   `<paste-card>`。**必须**在默认 rehype 插件（含 sanitize / harden）之后跑：提前换成
 *   自定义标签会被 sanitize 当成未知元素拆掉；而围栏是 markdown 原生块，过完 sanitize
 *   还是标准的 `pre > code`，插件只需读它的文字。
 * - `PasteCardElement`：`components` 里同名的渲染器，负责画消息里的行内原文入口；
 *   点击弹出带液态玻璃外壳 + 边缘流光的弹层，标题栏（图标 + 标题 + 统计）与输入框里的
 *   粘贴预览同一套。
 *
 * 为什么不用 XML 标签：原文里出现一次闭合标签就会截断块，而未知标签还会被 sanitize
 * 剥掉 —— 聊天记录里只剩一大坨原文，折叠卡片根本做不出来（详见 `composer-doc.ts`
 * 里 `ComposerPasteNode` 的注释）。
 *
 * 折叠状态**不落盘**：消息列表是只读回放，展开与否属于当前视图，刷新后回到收起。
 */
import { useMemo, useState } from 'react'
import { FileText } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@fizz/ui/popover'
import { useT } from '@fizz/agent-kit/shared/lib/language'
import { cn } from '@fizz/agent-kit/shared/lib/utils'
import { PASTE_BLOCK_INFO } from '@fizz/agent-kit/shared/lib/composer-doc'
import { pastePreviewOf, pasteStatsOf } from '@fizz/agent-kit/shared/lib/paste-block'
import { useWorkspaceFileOpener } from '@fizz/agent-kit/features/files/open-file'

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
 * `<paste-card>` 的 React 渲染：行内显示预览摘要与统计（悬停下划线）。
 *
 * 点开在右侧文件面板里作为临时文件打开（可编辑 / 可另存）；没有文件面板可开时
 * （虚拟工作区 / 容器工作台）退回弹层预览。
 */
export function PasteCardElement(props: Record<string, unknown>) {
  const t = useT()
  const fileOpener = useWorkspaceFileOpener()
  const [open, setOpen] = useState(false)
  const text = typeof props.text === 'string' ? props.text : ''
  const stats = useMemo(() => pasteStatsOf(text), [text])
  const preview = useMemo(() => pastePreviewOf(text), [text]) || t('粘贴的原文')
  const statsLabel = t('{lines} 行 · {chars} 字', { lines: stats.lines, chars: stats.chars })
  const triggerClass =
    'inline cursor-pointer whitespace-normal break-all text-left text-primary underline-offset-2 hover:underline focus-visible:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring'
  const triggerContent = (
    <>
      <FileText aria-hidden="true" className="mr-1 inline size-3.5 align-[-2px] text-muted-foreground" />
      {preview}
      <span className="text-muted-foreground"> · {statsLabel}</span>
    </>
  )

  if (fileOpener?.openDraft) {
    return (
      <span data-paste-card="" className="inline text-sm">
        <button
          type="button"
          title={t('在文件面板中打开原文')}
          className={triggerClass}
          onClick={() =>
            fileOpener.openDraft?.({
              name: `${t('粘贴的原文')}.txt`,
              content: text
            })
          }
        >
          {triggerContent}
        </button>
      </span>
    )
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <span data-paste-card="" className="inline text-sm">
        <PopoverTrigger asChild>
          <button type="button" title={t('预览原文')} className={triggerClass}>
            {triggerContent}
          </button>
        </PopoverTrigger>
      </span>
      <PopoverContent
        side="top"
        align="start"
        className={cn('w-[min(34rem,calc(100vw-2rem))] gap-0 overflow-hidden rounded-xl p-0')}
      >
        {/* 标题栏与输入框粘贴预览、状态栏「保活的终端」弹层同一套：图标 + 标题 + 行尾统计 */}
        <div className="flex shrink-0 items-center gap-2 px-3 pt-3 pb-2">
          <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1">
            <div className="truncate text-sm font-medium">{t('粘贴的原文')}</div>
          </div>
          <span className="shrink-0 text-xs text-muted-foreground">{statsLabel}</span>
        </div>
        <div className="px-3 pb-3">
          <div className="max-h-[46vh] overflow-y-auto rounded-md bg-muted/30 p-2 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
            {text}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  )
}
