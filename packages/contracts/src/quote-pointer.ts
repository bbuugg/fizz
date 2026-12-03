/**
 * 引用（划选消息里的一段话）在**正文文本**里的标记协议。
 *
 * 放在 contracts 而不是渲染端：**写**它的（输入框序列化）与**读**它的（消息里的引用 chip、
 * 跳转高亮）在 `agent-kit`，而**发给模型之前**要把它变成人话的是 `agent` —— 三边共用同一份
 * 协议，才不会出现「一边改了格式、另一边再也认不出来」。
 *
 * ## 形态：一枚普通 markdown 链接（行内）
 *
 * ```markdown
 * 看下 [会扫描本次筛选后的报名数据](./fizz-quote?m=m1&s=12&e=30&p=…&q=…&c=这段没看懂) 这句
 * ```
 *
 * - `label` = **引用原文**（压成一行）：模型 / 复制 / 任何 markdown 阅读器都直接读到被引用的话；
 * - 地址是**相对路径**：`sanitize` 的自定义协议白名单会摘掉 `fizz-quote://` 这类 href，而
 *   `./…` 相对地址不在协议检查里，能活到渲染端（harden 会把它归一成 `/fizz-quote…`，
 *   所以解析端两种前缀都认）；
 * - `m` = 来源消息 id（没有出处时省略，这条引用就只是不可跳转的引用）；
 * - `s` / `e` / `p` / `q` = 定位口径（见渲染端的 `agent-kit/shared/lib/quote-text.ts`：
 *   **渲染后正文**的归一化偏移 + 两侧上下文，不是 markdown 原文的偏移）；
 * - `c` = 批注（可选；输入框里那枚 chip 与消息里的引用 chip 都会**优先显示它**，原文仍留在
 *   label 里，随时能看到 / 复制走）；
 * - `src` = 纯显示用的来源标签（划选位置所在的工具卡文件名之类）。
 *
 * ## 为什么行内而不是引用块
 *
 * 引用要能像普通文字一样排在句子里（一行可以有多个、前后继续写字），块级的 `>` 做不到。
 * 行内之后原文只能跟着链接走 —— 这就是它进 `label` 的原因。
 *
 * ## 旧版：`> 原文` + 末行 `fizz-quote://v1/…` 指针
 *
 * 引用还是块级节点那版存下的草稿 / 已经发出去的历史消息里，它是一段引用块、出处单独一行
 * （`quoteMarkTextOf` / `quoteMarkOfText`）—— 那些内容不能再改，读的时候两种形态都要认。
 */

/** 相对路径（harden 归一化之后可能带前导 `/`） */
const QUOTE_LINK_PATHS = ['/fizz-quote?', './fizz-quote?']

/** 旧版指针行的前缀（`v1`：消息 id + 定位参数） */
const POINTER_PREFIX = 'fizz-quote://v1/'

/** 一条引用：原文 + 它指回哪儿 + 用户对它写的批注 */
export interface QuoteMark {
  /** 来源消息 id（`AgentChatMessage.id`）；空 = 没有可跳转的出处 */
  messageId: string
  /** 划走的原文（链接的 label，多行会被压成一行） */
  text: string
  /** 起点在**渲染后正文**归一化文本里的下标 */
  start: number
  /** 终点（不含） */
  end: number
  /** 起点之前的上下文，重复文本时用来消歧（见 `findQuoteText`） */
  prefix: string
  /** 终点之后的上下文 */
  suffix: string
  /** 纯显示用的来源标签（如划选位置所在的工具卡文件名）；空 = 不显示 */
  source: string
  /** 用户对这段引用的批注；空 = 没有 */
  comment: string
}

/**
 * 划选交出去的一条引用：原文 + 出处。
 *
 * `mark` 为空 = 这条引用没有可跳转的出处（跨消息划选 / 找不到源消息），
 * 序列化出来仍然是一枚引用，只是点不动。
 */
export interface QuoteDraft {
  text: string
  mark: QuoteMark | null
}

/** label 里的 `[` `]` `\` 在写出去时要转义（原文里常有这些字符） */
function escapeLabel(text: string): string {
  return text.replace(/[\\[\]]/g, (char) => `\\${char}`)
}

function unescapeLabel(text: string): string {
  return text.replace(/\\(.)/g, '$1')
}

/** 原文压成一行：链接的 label 不能带换行（markdown 会把 `]` 后的部分当正文） */
function flattenLabel(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** 一条引用 → 写进正文的那枚链接 */
export function quoteLinkOf(quote: QuoteMark): string {
  const query = new URLSearchParams({
    s: String(quote.start),
    e: String(quote.end),
    p: quote.prefix,
    q: quote.suffix
  })
  if (quote.messageId) query.set('m', quote.messageId)
  if (quote.comment) query.set('c', quote.comment)
  if (quote.source) query.set('src', quote.source)
  return `[${escapeLabel(flattenLabel(quote.text))}](./fizz-quote?${query})`
}

/**
 * 一枚链接 → 引用；不是我们写出去的引用链接时返回 `null`。
 *
 * 判据缺一条都会把手打的链接吃成引用：地址必须是 `./fizz-quote?` / `/fizz-quote?`，
 * `s` / `e` 必须是非负整数且 `e >= s`，label 不能是空的。
 */
export function quoteMarkOfLink(label: string, href: string): QuoteMark | null {
  const path = QUOTE_LINK_PATHS.find((prefix) => href.startsWith(prefix))
  if (!path) return null
  const query = new URLSearchParams(href.slice(path.length))
  const start = query.get('s')
  const end = query.get('e')
  if (!start || !end || !/^\d{1,16}$/.test(start) || !/^\d{1,16}$/.test(end)) return null
  const from = Number(start)
  const to = Number(end)
  if (to < from) return null
  const text = unescapeLabel(label).trim()
  if (!text) return null
  return {
    messageId: query.get('m') ?? '',
    text,
    start: from,
    end: to,
    prefix: query.get('p') ?? '',
    suffix: query.get('q') ?? '',
    source: query.get('src') ?? '',
    comment: query.get('c') ?? ''
  }
}

/**
 * 旧版引用块的**末行指针**：`fizz-quote://v1/<消息 id>?s=…&e=…&p=…&q=…&src=…`。
 *
 * 原文不在指针里（它在上面那几行 `> 原文`），所以解析回来 `text` 是空串 —— 调用方拿
 * 那几行拼上。消息 id 可能带空格 / `#` / 中文，必须整个过一遍 `encodeURIComponent`。
 */
export function quoteMarkTextOf(mark: Omit<QuoteMark, 'text'>): string {
  const query = new URLSearchParams({
    s: String(mark.start),
    e: String(mark.end),
    p: mark.prefix,
    q: mark.suffix
  })
  if (mark.source) query.set('src', mark.source)
  return `${POINTER_PREFIX}${encodeURIComponent(mark.messageId)}?${query}`
}

/**
 * 一行文字 → 旧版指针；不是指针行时返回 `null`。
 *
 * 「整行就是指针」才算：正文里提到这个 scheme 的句子（`参见 fizz-quote://…`）不动。
 */
export function quoteMarkOfText(line: string): QuoteMark | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith(POINTER_PREFIX)) return null
  const rest = trimmed.slice(POINTER_PREFIX.length)
  const mark = rest.indexOf('?')
  if (mark <= 0) return null
  let messageId: string
  try {
    messageId = decodeURIComponent(rest.slice(0, mark))
  } catch {
    return null
  }
  if (!messageId) return null
  const query = new URLSearchParams(rest.slice(mark + 1))
  const start = query.get('s')
  const end = query.get('e')
  if (!start || !end || !/^\d{1,16}$/.test(start) || !/^\d{1,16}$/.test(end)) return null
  const from = Number(start)
  const to = Number(end)
  if (to < from) return null
  return {
    messageId,
    text: '',
    start: from,
    end: to,
    prefix: query.get('p') ?? '',
    suffix: query.get('q') ?? '',
    source: query.get('src') ?? '',
    comment: ''
  }
}

/** `> ` 前缀（旧版引用块的一行） */
const QUOTED_LINE = /^>\s?(.*)$/

/** 旧版指针行（可能带 `> ` 前缀） → 指针 */
function pointerOfLine(line: string): QuoteMark | null {
  const quoted = QUOTED_LINE.exec(line)
  return quoteMarkOfText(quoted ? (quoted[1] ?? '') : line)
}

/**
 * 正文 → 去掉旧版指针行的那份（指针只服务渲染端，进模型上下文只是噪音）。
 *
 * 只删「整行就是指针」的行；正文里提到这个 scheme 的句子不动。
 */
export function stripQuotePointers(text: string): string {
  if (!text.includes('fizz-quote://')) return text
  return text
    .split('\n')
    .filter((line) => !pointerOfLine(line))
    .join('\n')
}

/** 正文里的引用链接（label 允许 `\]` 这类转义） */
const QUOTE_LINK = /\[((?:\\[\s\S]|[^\\\]])*)\]\((\/fizz-quote\?[^()\s]*|\.\/fizz-quote\?[^()\s]*)\)/g

/**
 * 发给模型 / 外部 agent 的正文：把引用还原成**人话**。
 *
 * 两种形态都认：
 * - 行内链接 → `> 原文`，有批注再补一行 `批注：…`（批注也是用户写的话，模型必须看到）；
 * - 旧版块引用 → 指针行整行删掉，`> 原文` 原样留着。
 *
 * 地址里的偏移 / 来源标签对模型没有意义，一并丢掉。
 */
export function quotesToPlainText(text: string): string {
  if (!text.includes('fizz-quote')) return text
  const links = text.replace(QUOTE_LINK, (whole: string, label: string, href: string) => {
    const quote = quoteMarkOfLink(label, href)
    if (!quote) return whole
    const lines = `> ${flattenLabel(quote.text)}`
    return quote.comment ? `${lines}\n批注：${flattenLabel(quote.comment)}` : lines
  })
  return stripQuotePointers(links)
}
