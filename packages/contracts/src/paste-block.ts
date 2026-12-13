/**
 * 粘贴原文的文本协议：前端草稿 / 消息复制与服务端标题共用，不依赖编辑器或 DOM。
 * 只有完整、等长闭合的 pasted-text 围栏才是粘贴块；未闭合的按普通正文保留。
 */
export const PASTE_BLOCK_INFO = 'pasted-text'

const PASTE_OPEN_LINE = /^(`{3,})\s*pasted-text\s*$/

/** 围栏长过原文里最长的反引号，原文自带的代码围栏不会提前闭合它。 */
export function codeFenceOf(text: string): string {
  const runs = text.match(/`+/g) ?? []
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0)
  return '`'.repeat(Math.max(3, longest + 1))
}

export function pasteFenceText(text: string): string {
  const normalized = text.replace(/\r\n?/g, '\n')
  const fence = codeFenceOf(normalized)
  return [`${fence}${PASTE_BLOCK_INFO}`, normalized, fence].join('\n')
}

/** 从指定行读取完整粘贴块；end 是闭合围栏的行号，原文空行与缩进不动。 */
export function readPasteBlock(
  lines: readonly string[],
  index: number
): { text: string; end: number } | null {
  const open = PASTE_OPEN_LINE.exec(lines[index] ?? '')
  if (!open) return null
  const close = new RegExp('^' + open[1]! + '\\s*$')
  let end = index + 1
  while (end < lines.length && !close.test(lines[end] ?? '')) end += 1
  return end < lines.length ? { text: lines.slice(index + 1, end).join('\n'), end } : null
}

/**
 * 按协议切分普通正文与原文。片段间恰好一个换行，片段内部的首尾空行原样保留。
 * 消费方只转换 text 片段，paste 片段必须当作不透明原文，不能再做链接 / 引用解析。
 */
export function splitPasteBlocks(text: string): { type: 'text' | 'paste'; text: string }[] {
  const lines = text.split('\n')
  const segments: { type: 'text' | 'paste'; text: string }[] = []
  let start = 0
  for (let index = 0; index < lines.length; index += 1) {
    const block = readPasteBlock(lines, index)
    if (!block) continue
    if (index > start) segments.push({ type: 'text', text: lines.slice(start, index).join('\n') })
    segments.push({ type: 'paste', text: block.text })
    index = block.end
    start = index + 1
  }
  if (start < lines.length) segments.push({ type: 'text', text: lines.slice(start).join('\n') })
  return segments
}
