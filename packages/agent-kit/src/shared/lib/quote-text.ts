/**
 * 引用的**定位口径**：把划选到的那段话记成「渲染后正文里的一段偏移 + 两侧上下文」，
 * 之后点引用时照着它把 DOM Range 还原出来（滚动 + 高亮）。
 *
 * ## 为什么不存 markdown 原文的偏移
 *
 * 消息正文是 markdown（`#`、`**`、代码围栏、链接），而高亮要落在**渲染后的 DOM** 上。
 * 两套下标对不上，只能按同一个口径来量：`readQuoteText` 把一棵消息子树读成一段纯文本
 * （块之间补 `\n`，跳过按钮 / 时间戳这类控件），**捕获与还原都用它**，下标才稳定。
 *
 * ## 为什么还要上下文
 *
 * 同一句话在一条消息里可能出现两次、被引用之后源消息也可能因为重载而重排。`prefix` /
 * `suffix` 是消歧用的：优先信任 `start` / `end`，对不上就按「原文 + 上下文」重新找，
 * 再不行才接受「原文在全篇里只出现一次」。（口径与 t3code 的 citation 一致。）
 *
 * 纯逻辑（`createQuoteTextSelector` / `findQuoteText`）不碰 DOM，有单测；
 * DOM 那几个只在浏览器里跑。
 */

/** 两侧各记多少字符的上下文（够消歧，又不至于把协议参数撑大） */
const CONTEXT_LENGTH = 64

/** 一条引用在「渲染后正文」里的位置 */
export interface QuoteTextSelector {
  /** 划走的原文（原样，含换行） */
  text: string
  /** 起点（归一化文本里的下标） */
  start: number
  /** 终点（不含） */
  end: number
  /** 起点之前的上下文 */
  prefix: string
  /** 终点之后的上下文 */
  suffix: string
}

/** 空白折叠成一个空格：块之间的换行、缩进、连续空格都不该影响定位 */
export function normalizeQuoteWhitespace(text: string): string {
  return text.replace(/\s+/g, ' ')
}

/** 下标是不是劈开了一个代理对（emoji / 生僻字），劈开了就挪一格 */
function splitsSurrogatePair(text: string, offset: number): boolean {
  const before = text.charCodeAt(offset - 1)
  const after = text.charCodeAt(offset)
  return before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff
}

/**
 * 原始文本里的 `[rawStart, rawEnd)` → 归一化下标 + 上下文。
 *
 * 空选区（只有空白）返回 `null`：那种东西引用出去没有意义。
 */
export function createQuoteTextSelector(
  text: string,
  rawStart: number,
  rawEnd: number
): QuoteTextSelector | null {
  const quote = text.slice(rawStart, rawEnd)
  if (quote.trim().length === 0) return null
  const normalized = normalizeQuoteWhitespace(text)
  let start = normalizeQuoteWhitespace(text.slice(0, rawStart)).length
  // 选区两端都贴着空白时会在归一化里被折成一格，起点随之偏 1
  if (rawStart > 0 && /\s/.test(text[rawStart - 1]!) && /\s/.test(text[rawStart]!)) start -= 1
  const end = normalizeQuoteWhitespace(text.slice(0, rawEnd)).length
  let prefixStart = Math.max(0, start - CONTEXT_LENGTH)
  let suffixEnd = Math.min(normalized.length, end + CONTEXT_LENGTH)
  if (splitsSurrogatePair(normalized, prefixStart)) prefixStart += 1
  if (splitsSurrogatePair(normalized, suffixEnd)) suffixEnd -= 1
  return {
    text: quote,
    start,
    end,
    prefix: normalized.slice(prefixStart, start),
    suffix: normalized.slice(end, suffixEnd)
  }
}

/**
 * 在一段现成文本里找回引用位置。
 *
 * 顺序：`start`/`end` 直接命中且上下文对得上 → 带上下文的重新匹配 → 原文只出现一次。
 * 都对不上返回 `null`（调用方只滚动到消息、不高亮）。
 */
export function findQuoteText(
  text: string,
  selector: QuoteTextSelector
): { start: number; end: number } | null {
  const normalized = normalizeQuoteWhitespace(text)
  const quote = normalizeQuoteWhitespace(selector.text)
  if (quote.trim().length === 0) return null
  const prefix = normalizeQuoteWhitespace(selector.prefix)
  const suffix = normalizeQuoteWhitespace(selector.suffix)
  const matchesContext = (start: number, end: number) =>
    normalized.slice(Math.max(0, start - prefix.length), start) === prefix &&
    normalized.slice(end, end + suffix.length) === suffix

  let match =
    Number.isSafeInteger(selector.start) &&
    Number.isSafeInteger(selector.end) &&
    selector.start >= 0 &&
    selector.end - selector.start === quote.length &&
    normalized.slice(selector.start, selector.end) === quote &&
    matchesContext(selector.start, selector.end)
      ? { start: selector.start, end: selector.end }
      : null
  let onlyQuote: { start: number; end: number } | null = null
  let quoteCount = 0

  for (
    let start = normalized.indexOf(quote);
    start !== -1;
    start = normalized.indexOf(quote, start + 1)
  ) {
    const end = start + quote.length
    quoteCount += 1
    onlyQuote = { start, end }
    if (!matchesContext(start, end)) continue
    if (match !== null && match.start !== start) return null
    match = { start, end }
  }

  return match ?? (quoteCount === 1 ? onlyQuote : null)
}

/** 读正文时跳过的子树：控件、装饰性内容、脚本 */
const EXCLUDED_SELECTOR =
  'button, input, textarea, select, [role=button], [contenteditable], [hidden], [aria-hidden=true], script, style, template, noscript, svg'

/** 读正文时要在前后补 `\n` 的块级元素（与 `markdown` 的段落切分对齐） */
const BLOCK_SELECTOR =
  'address, article, aside, blockquote, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, hr, li, main, nav, ol, p, pre, section, table, td, th, tr, ul'

/** 一段 DOM 正文读出来的纯文本 + 每个文本节点落在这段文本里的区间 */
export interface QuoteTextStream {
  text: string
  chunks: { node: Text; start: number; end: number }[]
}

/** 把一棵消息子树读成一段纯文本（块之间补 `\n`，控件跳过） */
export function readQuoteText(root: HTMLElement): QuoteTextStream {
  const parts: string[] = []
  const chunks: QuoteTextStream['chunks'] = []
  let length = 0
  let separator = false

  const append = (node: Text, text: string) => {
    if (separator && length > 0) {
      parts.push('\n')
      length += 1
    }
    separator = false
    chunks.push({ node, start: length, end: length + text.length })
    parts.push(text)
    length += text.length
  }

  const visit = (node: Node) => {
    if (node.nodeType === 3) {
      const text = node as Text
      if (text.length > 0) append(text, text.data)
      return
    }
    if (node.nodeType !== 1) return
    const element = node as Element
    if (element.matches(EXCLUDED_SELECTOR)) return
    const block = element.matches(BLOCK_SELECTOR)
    if (block || element.tagName === 'BR') separator = true
    for (const child of element.childNodes) visit(child)
    if (block) separator = true
  }

  visit(root)
  return { text: parts.join(''), chunks }
}

/** 归一化下标 → 原始文本下标（跳过被折叠掉的空白） */
function rawTextOffset(text: string, normalizedOffset: number): number {
  let offset = 0
  for (const match of text.matchAll(/\s+|\S+/g)) {
    const whitespace = /\s/.test(match[0][0]!)
    const length = whitespace ? 1 : match[0].length
    if (normalizedOffset <= offset + length) {
      return (
        match.index +
        (whitespace && normalizedOffset > offset ? match[0].length : normalizedOffset - offset)
      )
    }
    offset += length
  }
  return text.length
}

/**
 * 在一棵消息子树里按定位口径还原 Range。
 *
 * `null` = 那段文字已经找不到了（消息被编辑 / 删除 / 内容变了）——调用方只滚动到消息。
 */
export function resolveQuoteRange(
  root: HTMLElement,
  selector: QuoteTextSelector
): Range | null {
  const stream = readQuoteText(root)
  const match = findQuoteText(stream.text, selector)
  if (!match) return null
  const start = rawTextOffset(stream.text, match.start)
  const end = rawTextOffset(stream.text, match.end)
  const first = stream.chunks.find((chunk) => chunk.end > start)
  // `Array.prototype.findLast` 不在当前 lib 目标里：倒着找一个手写循环
  let last: QuoteTextStream['chunks'][number] | undefined
  for (let index = stream.chunks.length - 1; index >= 0; index -= 1) {
    const chunk = stream.chunks[index]!
    if (chunk.start < end) {
      last = chunk
      break
    }
  }
  if (!first || !last) return null
  const range = root.ownerDocument.createRange()
  range.setStart(first.node, Math.max(0, start - first.start))
  range.setEnd(last.node, Math.min(last.node.data.length, end - last.start))
  return range.collapsed ? null : range
}

/**
 * 当前选区 → 定位口径（在 `root` 这棵消息子树里量）。
 *
 * 选区起点 / 终点不在同一棵子树里（跨消息拖选）时返回 `null`：那种引用只能当普通
 * 引用块，跳回去也没有一个能高亮的完整范围。
 */
export function captureQuoteSelector(
  root: HTMLElement,
  range: Range
): QuoteTextSelector | null {
  if (range.collapsed) return null
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null
  const stream = readQuoteText(root)
  let rawStart: number | null = null
  let rawEnd = 0
  for (const chunk of stream.chunks) {
    if (!range.intersectsNode(chunk.node)) continue
    const start = range.startContainer === chunk.node ? range.startOffset : 0
    const end = range.endContainer === chunk.node ? range.endOffset : chunk.node.data.length
    if (start === end) continue
    rawStart ??= chunk.start + start
    rawEnd = chunk.start + end
  }
  if (rawStart === null) return null
  return createQuoteTextSelector(stream.text, rawStart, rawEnd)
}
