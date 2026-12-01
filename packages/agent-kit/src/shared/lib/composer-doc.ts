/**
 * 输入框文档 ⇄ 正文文本的**文本协议**（跨边界只有这一层）。
 *
 * ## 为什么要有这一层
 *
 * 输入框要换成 Tiptap（点名 / 引用是真正的节点），但**跨出输入框的东西只有正文文本**：
 * 草稿存档、发送给服务端、队列 / 插话 / 编辑重发回填、消息列表渲染（Streamdown，流式
 * markdown，不可能挂编辑器）。所以节点的形态必须由我们自己定死成一段 markdown：
 *
 * | 节点 | 文本形态 |
 * | --- | --- |
 * | 点名（文件） | `[basename](./相对路径)` |
 * | 引用块 | `> 原文`（逐行前缀，空行写作 `>`） |
 * | 普通文字 | 原样 |
 *
 * 这里只做**纯 JSON 与字符串**的互转，不引 Tiptap / 不碰 React —— 节点形状与
 * `@tiptap/core` 的 `JSONContent` 一致（`doc` / `paragraph` / `blockquote` / `text`），
 * 编辑器可以直接 `setContent`，于是这一层能在 node 环境里单测（见同名 `.test.ts`）。
 *
 * ## 点名为什么是 `[basename](./路径)` 而不是 `@路径`
 *
 * `@路径` 是「正文里的一段字」，渲染端只能靠**猜**（早先那版就是靠 `looksLikeMentionPath`
 * 的正则，用户报过「@ 后面跟任何内容都被解析成文件」）。链接形态自带「这段是选过的」这个
 * 事实，渲染端只需校验 `label === basename(路径)`，不用猜。
 *
 * 为什么必须带 `./` 前缀：Streamdown 的 `rehype-harden` 只把 `/`、`./`、`../` 开头的地址
 * 当合法 URL，**裸相对地址（`src/a.ts`）会被替换成「Blocked URL」文本**（已实测）。
 * 反过来，只认 `./` / `/` 开头的链接也顺带挡住了手打的 `[x](y)` 与所有外链。
 *
 * ## 引用为什么逐行前缀
 *
 * 与 `lib/quotes.ts` 的 `buildQuoteBlock` 完全同一个形态 —— 发出去的文本、模型看到的
 * 文本、用户划选什么就引用什么，三者不变；编辑器里它是一块可编辑的引用块，回填时按
 * `>` 前缀还原成块。
 */
import { mentionNameOf } from '@fizz/agent-kit/shared/lib/file-mentions'

/** 行内纯文字 */
export interface ComposerTextNode {
  type: 'text'
  text: string
}

/** 行内点名（atom）：只带路径，显示成 `@文件名` */
export interface ComposerMentionNode {
  type: 'mention'
  attrs: { path: string }
}

export type ComposerInlineNode = ComposerTextNode | ComposerMentionNode

export interface ComposerParagraphNode {
  type: 'paragraph'
  content?: ComposerInlineNode[]
}

/** 引用块：内容是可编辑的段落，`messageId` 只有本次会话内引用时才有 */
export interface ComposerQuoteNode {
  type: 'blockquote'
  attrs: { messageId: string | null }
  content: ComposerParagraphNode[]
}

export type ComposerBlockNode = ComposerParagraphNode | ComposerQuoteNode

/** 与 Tiptap 的 `JSONContent` 同形，`editor.commands.setContent(doc)` 可以直接吃 */
export interface ComposerDoc {
  type: 'doc'
  content: ComposerBlockNode[]
}

/** 工作区相对路径的规范形态：正斜杠、无前导 `./` / `/` */
function normalizePath(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/^\/+/, '')
}

/** 一行引用：`>` 或 `> 内容`（`>x` 不算 —— 那是用户手打的正文，不能悄悄变成引用块） */
const QUOTE_LINE = /^>(?: (.*))?$/
/** `[label](url)`；url 允许 `<...>` 包裹（路径里有空格 / 括号时我们就是这么写的） */
const LINK_RUN = /\[([^\]]*)\]\(\s*(<[^<>]*>|[^()\s]*)\s*\)/g

/** label 里的 `[` `]` `\` 在写出去时要转义 */
function escapeLabel(text: string): string {
  return text.replace(/[\\[\]]/g, (char) => `\\${char}`)
}

function unescapeLabel(text: string): string {
  return text.replace(/\\(.)/g, '$1')
}

/**
 * 一个路径写成点名链接的形态：`[文件名](./相对路径)`。
 *
 * 路径里有空白或括号时用 `<...>` 包住 URL（CommonMark 的写法，渲染后 URL 里的空格会
 * 变成 `%20`，解析时再 `decodeURIComponent` 还原）。
 */
export function mentionLinkOf(path: string): string {
  const clean = normalizePath(path)
  const name = mentionNameOf(clean)
  const url = /[\s()<>]/.test(clean) ? `<./${clean}>` : `./${clean}`
  return `[${escapeLabel(name)}](${url})`
}

/**
 * 链接 → 工作区相对路径；不是「点名链接」时返回 `null`。
 *
 * 判据（缺一条都会把普通链接吃成文件 chip）：
 * 1. 不能是外链 / 锚点（有 scheme 或 `#` 开头）；
 * 2. 必须以 `./` 或 `/` 开头 —— 裸相对地址是用户手打的普通链接，Streamdown 也会把它
 *    当不合法 URL，不参与点名；
 * 3. `label` 必须等于路径的最后一段 —— 这正是不用再猜的那条判据。
 */
export function mentionPathOfLink(label: string, url: string): string | null {
  const href = url.startsWith('<') && url.endsWith('>') ? url.slice(1, -1) : url
  if (!href) return null
  if (/^[A-Za-z][A-Za-z0-9+.-]*:/.test(href)) return null
  if (href.startsWith('#') || href.startsWith('..')) return null
  if (!href.startsWith('./') && !href.startsWith('/')) return null
  let decoded: string
  try {
    decoded = decodeURIComponent(href)
  } catch {
    return null
  }
  const path = normalizePath(decoded)
  if (!path) return null
  return mentionNameOf(path) === unescapeLabel(label) ? path : null
}

/** 一行正文 → 行内节点（只切我们自己写出去的那种链接，其余原样是文字） */
function parseInline(line: string): ComposerInlineNode[] {
  const nodes: ComposerInlineNode[] = []
  let cursor = 0
  for (const match of line.matchAll(LINK_RUN)) {
    const start = match.index ?? 0
    const path = mentionPathOfLink(match[1] ?? '', match[2] ?? '')
    if (!path) continue
    if (start > cursor) nodes.push({ type: 'text', text: line.slice(cursor, start) })
    nodes.push({ type: 'mention', attrs: { path } })
    cursor = start + match[0].length
  }
  if (cursor < line.length) nodes.push({ type: 'text', text: line.slice(cursor) })
  return nodes
}

function paragraphOf(content: ComposerInlineNode[]): ComposerParagraphNode {
  return content.length ? { type: 'paragraph', content } : { type: 'paragraph' }
}

/**
 * 正文文本 → 文档。
 *
 * 空文本也返回一个空段落（Tiptap 的 `doc` 至少要有一块）。
 * 结尾的换行会落成末尾的空段落，所以「用户刚按了回车」这一状态往返不丢。
 */
export function parseComposerDoc(text: string): ComposerDoc {
  const blocks: ComposerBlockNode[] = []
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    if (QUOTE_LINE.test(lines[index] ?? '')) {
      const paragraphs: ComposerParagraphNode[] = []
      while (index < lines.length) {
        const match = QUOTE_LINE.exec(lines[index] ?? '')
        if (!match) break
        paragraphs.push(paragraphOf(parseInline(match[1] ?? '')))
        index += 1
      }
      // 内层循环停在第一行非引用上，外层还要从它继续
      index -= 1
      blocks.push({ type: 'blockquote', attrs: { messageId: null }, content: paragraphs })
      continue
    }
    blocks.push(paragraphOf(parseInline(lines[index] ?? '')))
  }
  if (blocks.length === 0) blocks.push({ type: 'paragraph' })
  return { type: 'doc', content: blocks }
}

/** 段落 / 引用里的一行 → 文本（点名写成链接，其余原样） */
function inlineText(node: ComposerParagraphNode): string {
  return (node.content ?? [])
    .map((inline) =>
      inline.type === 'text' ? inline.text : mentionLinkOf(inline.attrs.path)
    )
    .join('')
}

function blockText(block: ComposerBlockNode): string {
  if (block.type === 'blockquote') {
    const paragraphs = block.content.length ? block.content : [{ type: 'paragraph' as const }]
    return paragraphs
      .map((paragraph) => {
        const line = inlineText(paragraph)
        return line ? `> ${line}` : '>'
      })
      .join('\n')
  }
  return inlineText(block)
}

/** 文档 → 正文文本；与 `parseComposerDoc` 互逆（见单测的往返用例） */
export function serializeComposerDoc(doc: ComposerDoc): string {
  const blocks: ComposerBlockNode[] = doc.content.length ? doc.content : [{ type: 'paragraph' }]
  return blocks.map(blockText).join('\n')
}

/** 划选的一段原文 → 引用块节点（每行一个段落，空行也是一个空段落） */
export function quoteBlockOf(text: string, messageId: string | null = null): ComposerQuoteNode {
  return {
    type: 'blockquote',
    attrs: { messageId },
    content: text.split('\n').map((line) => paragraphOf(parseInline(line)))
  }
}

/**
 * 正文文本 → **纯给人看的一行字**：点名链接还原成 `@路径`（消息目录、编辑提示条、复制）。
 *
 * 这些地方不渲染 markdown（也不需要 chip），直接把 `[Tag.php](./src/api/Tag.php)` 摆出来
 * 又长又吵；还原成 `@src/api/Tag.php` 与用户在输入框里看到的一致。
 * 引用块的 `>` 前缀原样保留 —— 那里本来就该看出「这是引用」。
 */
export function plainTextOfComposer(text: string): string {
  if (!text.includes('](')) return text
  return text.replace(LINK_RUN, (whole: string, label: string, url: string) => {
    const path = mentionPathOfLink(label, url)
    return path ? `@${path}` : whole
  })
}
