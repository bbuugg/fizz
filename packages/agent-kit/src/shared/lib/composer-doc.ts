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
 * | 引用 | `[原文](./fizz-quote?…)`（行内链接，协议见 `@fizz/contracts/quote-pointer`） |
 * | 普通文字 | 原样 |
 *
 * 这里只做**纯 JSON 与字符串**的互转，不引 Tiptap / 不碰 React —— 节点形状与
 * `@tiptap/core` 的 `JSONContent` 一致（`doc` / `paragraph` / `text` + 我们那两种行内节点），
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
 * ## 引用为什么是一枚行内链接
 *
 * 引用要能像普通文字一样排在句子里（一行可以有多个、前后继续写字），块级的 `>` 做不到。
 * 原文因此跟着链接的 label 走，出处与批注放在地址的参数里 —— 发出去的文本、模型看到的
 * 文本、用户划选什么就引用什么，三者不变（模型那一份由 `quotesToPlainText` 还原成
 * `> 原文` + `批注：…`）。
 *
 * 旧草稿 / 已发送的历史消息里还有块级形态（`> 原文` + 末行指针），`parseComposerDoc`
 * 照旧认：解析成一枚「只有原文、没有出处」的引用 chip，内容不丢。
 */
import { mentionNameOf } from '@fizz/agent-kit/shared/lib/file-mentions'
import {
  quoteLinkOf,
  quoteMarkOfLink,
  quoteMarkOfText,
  type QuoteMark
} from '@fizz/contracts/quote-pointer'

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

/**
 * 行内引用（atom）：原文 + 出处 + 批注全在 attrs 里。
 *
 * 行内是**必须的**：引用要能像普通文字一样排在句子里（一行可以有多个、前后继续写字），
 * 块级引用做不到。原文因此只能跟着节点走，序列化成一枚链接的 label
 * （协议见 `@fizz/contracts/quote-pointer`）。
 */
export interface ComposerQuoteNode {
  type: 'quote'
  attrs: {
    /** 引用原文（多行用 `\n`；写进正文时压成一行） */
    text: string
    /** 来源消息；空 = 没有可跳转的出处 */
    messageId: string | null
    start: number | null
    end: number | null
    prefix: string
    suffix: string
    /** 纯显示用的来源标签（划选位置所在工具卡的文件名等），不参与定位 */
    source: string
    /** 用户对这段引用的批注（chip 与消息卡片优先显示它） */
    comment: string
  }
}

export type ComposerInlineNode = ComposerTextNode | ComposerMentionNode | ComposerQuoteNode

export interface ComposerParagraphNode {
  type: 'paragraph'
  content?: ComposerInlineNode[]
}

/** 一条引用的出处处境；没有出处时除原文外全空 */
export type ComposerQuoteAttrs = ComposerQuoteNode['attrs']

export const EMPTY_QUOTE_ATTRS: ComposerQuoteAttrs = {
  text: '',
  messageId: null,
  start: null,
  end: null,
  prefix: '',
  suffix: '',
  source: '',
  comment: ''
}

export type ComposerBlockNode = ComposerParagraphNode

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
/**
 * `[label](url)`；url 允许 `<...>` 包裹（路径里有空格 / 括号时我们就是这么写的）。
 *
 * label 允许 `\]` 这类转义：引用原文里常有 `arr[0]`、`a[i]`，写出去时 `[` `]` `\` 都被
 * 转义（见协议层的 `escapeLabel`），不认转义的话回填就会把整枚引用变成一段生文本。
 */
const LINK_RUN = /\[((?:\\[\s\S]|[^\\\]])*)\]\(\s*(<[^<>]*>|[^()\s]*)\s*\)/g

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
    const label = match[1] ?? ''
    const href = match[2] ?? ''
    // 引用与点名都是我们自己写出去的链接形态，先认引用（它的 label 是任意原文）
    const quote = quoteMarkOfLink(label, href)
    const path = quote ? null : mentionPathOfLink(label, href)
    if (!quote && !path) continue
    if (start > cursor) nodes.push({ type: 'text', text: line.slice(cursor, start) })
    nodes.push(
      quote
        ? {
            type: 'quote',
            attrs: {
              text: quote.text,
              messageId: quote.messageId || null,
              // 没有出处时 s / e 只是写出去的占位（0），读回来还原成 null，
              // 这样「没出处」与「从第 0 个字符开始」在 doc 里是两个明确的状态
              start: quote.messageId ? quote.start : null,
              end: quote.messageId ? quote.end : null,
              prefix: quote.prefix,
              suffix: quote.suffix,
              source: quote.source,
              comment: quote.comment
            }
          }
        : { type: 'mention', attrs: { path: path! } }
    )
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
 *
 * `> 原文` 这种**老引用块**（引用还是块级节点那版存下的草稿 / 编辑重发的旧消息）仍然认：
 * 解析成一段「只有一个引用 chip」的段落；末行若带指针就把出处一并还原（没有就点不动，
 * 但内容不丢）。
 */
export function parseComposerDoc(text: string): ComposerDoc {
  const blocks: ComposerBlockNode[] = []
  const lines = text.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    if (QUOTE_LINE.test(lines[index] ?? '')) {
      const quoted: string[] = []
      /** 旧版块引用的出处写在末行指针里；有就还原成可跳转的引用 */
      let mark: QuoteMark | null = null
      while (index < lines.length) {
        const match = QUOTE_LINE.exec(lines[index] ?? '')
        if (!match) break
        const line = match[1] ?? ''
        const pointer = quoteMarkOfText(line)
        if (pointer) mark = pointer
        else quoted.push(line)
        index += 1
      }
      // 内层循环停在第一行非引用上，外层还要从它继续
      index -= 1
      const text = quoted.join('\n').replace(/\n+$/, '')
      blocks.push(
        paragraphOf([
          {
            type: 'quote',
            attrs: mark
              ? { ...EMPTY_QUOTE_ATTRS, ...mark, text }
              : { ...EMPTY_QUOTE_ATTRS, text }
          }
        ])
      )
      continue
    }
    blocks.push(paragraphOf(parseInline(lines[index] ?? '')))
  }
  if (blocks.length === 0) blocks.push({ type: 'paragraph' })
  return { type: 'doc', content: blocks }
}

/** 段落里的一行 → 文本（点名 / 引用写成链接，其余原样） */
function inlineText(node: ComposerParagraphNode): string {
  return (node.content ?? [])
    .map((inline) => {
      if (inline.type === 'text') return inline.text
      if (inline.type === 'mention') return mentionLinkOf(inline.attrs.path)
      return quoteLinkOf({
        ...inline.attrs,
        messageId: inline.attrs.messageId ?? '',
        start: inline.attrs.start ?? 0,
        end: inline.attrs.end ?? 0
      })
    })
    .join('')
}

function blockText(block: ComposerBlockNode): string {
  return inlineText(block)
}

/**
 * 文档 → 正文文本；与 `parseComposerDoc` 互逆（见单测的往返用例）。
 *
 * 引用是**行内**节点，跟着段落一起走，所以这里不再需要「引用块与下一段之间补空行」那套：
 * 段落之间本来就只隔一个换行。
 */
export function serializeComposerDoc(doc: ComposerDoc): string {
  const blocks: ComposerBlockNode[] = doc.content.length ? doc.content : [{ type: 'paragraph' }]
  return blocks.map(blockText).join('\n')
}

/** 划选的一段原文 → 引用节点（带出处时能跳回源消息并高亮） */
export function quoteBlockOf(text: string, mark: Omit<QuoteMark, 'text'> | null = null): ComposerQuoteNode {
  return {
    type: 'quote',
    attrs: mark
      ? {
          text,
          messageId: mark.messageId,
          start: mark.start,
          end: mark.end,
          prefix: mark.prefix,
          suffix: mark.suffix,
          source: mark.source,
          comment: mark.comment
        }
      : { ...EMPTY_QUOTE_ATTRS, text }
  }
}

/**
 * 正文文本 → **纯给人看的一行字**：点名链接还原成 `@路径`（消息目录、编辑提示条、复制）。
 *
 * 这些地方不渲染 markdown（也不需要 chip），直接把 `[Tag.php](./src/api/Tag.php)` 摆出来
 * 又长又吵；还原成 `@src/api/Tag.php` 与用户在输入框里看到的一致。
 * 引用链接还原成 `> 原文`、旧版指针行整行去掉 —— 人读的那一份里本来就该看出「这是引用」，
 * 而不是一串 percent-encoded 参数。
 */
export function plainTextOfComposer(text: string): string {
  if (!text.includes('](') && !text.includes('fizz-quote')) return text
  const withoutPointers = text
    .split('\n')
    .filter((line) => {
      const quoted = QUOTE_LINE.exec(line)
      return !(quoted && quoteMarkOfText(quoted[1] ?? ''))
    })
    .join('\n')
  return withoutPointers.replace(LINK_RUN, (whole: string, label: string, url: string) => {
    const path = mentionPathOfLink(label, url)
    if (path) return `@${path}`
    const quote = quoteMarkOfLink(label, url)
    return quote ? `> ${quote.text.replace(/\s+/g, ' ').trim()}` : whole
  })
}
