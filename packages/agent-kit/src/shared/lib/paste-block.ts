/**
 * 「粘贴的一大段文本」什么时候折成卡片、卡片上显示什么。
 *
 * 单独成文件（与 `editor-snippet.ts` 同一条理由）：判据是纯函数，node 环境里直接测；
 * 编辑器的节点视图、消息区的折叠卡片都从这里取同一份阈值与预览，不各写一套。
 *
 * 只折叠**真的长**的粘贴：短粘贴折起来反而多一步「展开」，用户是把内容打进正文的。
 */
import type { ComposerPasteNode } from '@fizz/agent-kit/shared/lib/composer-doc'

/** 超过这么多字符就折成块（单行压缩过的 JSON / 长段落靠它） */
export const PASTE_BLOCK_MIN_CHARS = 800
/** 或者超过这么多行（大段代码 / 日志，字符数可能还没到） */
export const PASTE_BLOCK_MIN_LINES = 10

/** 卡片标题最多显示这么多个字符，超出省略 */
const PREVIEW_MAX_CHARS = 80

/**
 * 剪贴板文本的规范形态：CRLF → LF，去掉末尾空行。
 *
 * 末尾空行来自「复制时带走了段尾换行」，留着只会在围栏里多一行空行；**段内**空行与
 * 缩进一律原样保留（粘贴代码 / 日志的人靠它们读）。
 */
export function normalizePasteText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')
}

/** 首次粘贴是否应该折成块 */
export function shouldCollapsePaste(text: string): boolean {
  const normalized = normalizePasteText(text)
  if (!normalized.trim()) return false
  return (
    normalized.length >= PASTE_BLOCK_MIN_CHARS ||
    normalized.split('\n').length >= PASTE_BLOCK_MIN_LINES
  )
}

/** 粘贴文本 → 文档里的块节点；不够长时返回 `null`（调用方按普通文字插入） */
export function pasteBlockOf(text: string): ComposerPasteNode | null {
  if (!shouldCollapsePaste(text)) return null
  return { type: 'paste', attrs: { text: normalizePasteText(text) } }
}

/**
 * 卡片标题：第一个非空行，压成一行、超长省略（与引用 chip 的预览同一档长度）。
 *
 * 逐字符扫描而不是 `split('\n')` / `replace(/\s+/g)` 整段处理：粘贴的原文可能有几十万
 * 字符，卡片收起时只需要一行预览，不能为它分配一整份行数组（滚动时组件重挂会反复算）。
 */
export function pastePreviewOf(text: string, maxChars = PREVIEW_MAX_CHARS): string {
  let index = 0
  while (index < text.length) {
    while (index < text.length && /\s/.test(text[index]!)) index += 1
    if (index >= text.length) return ''
    const lineEnd = text.indexOf('\n', index)
    const end = lineEnd === -1 ? text.length : lineEnd
    let preview = ''
    let pendingSpace = false
    while (index < end) {
      const char = text[index]!
      if (/\s/.test(char)) {
        if (preview.length > 0) pendingSpace = true
        index += 1
        continue
      }
      if (pendingSpace) {
        if (preview.length >= maxChars) return `${preview.slice(0, maxChars)}…`
        preview += ' '
        pendingSpace = false
      }
      if (preview.length >= maxChars) return `${preview.slice(0, maxChars)}…`
      preview += char
      index += 1
    }
    return preview
  }
  return ''
}

/** 卡片角落的统计：`{行} 行 · {字} 字` */
export function pasteStatsOf(text: string): { lines: number; chars: number } {
  if (!text) return { lines: 0, chars: 0 }
  let lines = 1
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) lines += 1
  return { lines, chars: text.length }
}
