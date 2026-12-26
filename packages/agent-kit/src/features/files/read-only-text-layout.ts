/** 只读 DOM 预览的工作量预算。只存原文偏移，不为整份 lock 文件 split 或建立行节点。 */
export const MAX_PAGE_LINES = 400
export const MAX_PAGE_CHARS = 64 * 1024
const MAX_HIGHLIGHT_LINES = 2000
const MAX_HIGHLIGHT_CHARS = 128 * 1024
const MAX_HIGHLIGHT_LINE_CHARS = 8000

export interface TextPage {
  start: number
  end: number
  startLine: number
  endLine: number
}

export function canHighlightText(text: string, lineCount: number): boolean {
  if (text.length > MAX_HIGHLIGHT_CHARS || lineCount > MAX_HIGHLIGHT_LINES) return false
  let start = 0
  for (let i = 0; i <= text.length; i++) {
    if (i === text.length || text.charCodeAt(i) === 10) {
      if (i - start > MAX_HIGHLIGHT_LINE_CHARS) return false
      start = i + 1
    }
  }
  return true
}

export function buildTextLayout(text: string): { pages: TextPage[]; lineCount: number } {
  const pages: TextPage[] = []
  let line = 1
  let startLine = 1
  let start = 0
  let longestLine = 0
  let lineStart = 0
  for (let i = 0; i < text.length; i++) {
    const newline = text.charCodeAt(i) === 10
    if (newline) {
      longestLine = Math.max(longestLine, i - lineStart)
      lineStart = i + 1
      line++
    }
    // 代理对一起留到下一段；分段不能产生无效 Unicode。
    const highSurrogate = text.charCodeAt(i) >= 0xd800 && text.charCodeAt(i) <= 0xdbff
    if (line - startLine >= MAX_PAGE_LINES || (i + 1 - start >= MAX_PAGE_CHARS - (highSurrogate ? 1 : 0))) {
      const end = highSurrogate ? i : i + 1
      pages.push({ start, end, startLine, endLine: newline ? line - 1 : line })
      start = end
      startLine = line
    }
  }
  longestLine = Math.max(longestLine, text.length - lineStart)
  if (start < text.length || text.endsWith('\n') || pages.length === 0) {
    pages.push({ start, end: text.length, startLine, endLine: line })
  }
  const large = text.length > MAX_HIGHLIGHT_CHARS || line > MAX_HIGHLIGHT_LINES || longestLine > MAX_PAGE_CHARS
  return { pages: large ? pages : [{ start: 0, end: text.length, startLine: 1, endLine: line }], lineCount: line }
}

/** 同一超长行可占多段：默认定位该行的第一段；越界行夹到首/末段。 */
export function pageOfLine(pages: readonly TextPage[], line: number): number {
  if (line < 1 || Number.isNaN(line)) return 0
  const index = pages.findIndex((page) => line <= page.endLine)
  return index < 0 ? Math.max(0, pages.length - 1) : index
}
