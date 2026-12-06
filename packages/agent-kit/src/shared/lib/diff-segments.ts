/**
 * diff 行的「着色片段」：把语法 token 与行内改动区间合成渲染用的片段数组。
 *
 * 放在 `shared/lib` 而不是 diff 视图旁边，是为了能**不拖 Shiki / React 就能单测** ——
 * 真正去 tokenize 的 hook 在 `features/git/diff-highlight.ts`。
 */
import { languageOfFile } from './code-language'
import type { DiffHighlight, DiffToken } from './diff'

/** Monaco 与 Shiki 命名对不上的几个；其余 id 直接通用 */
const LANG_ALIAS: Record<string, string> = {
  shell: 'shellscript',
  makefile: 'make'
}

/** 编辑器按后缀认语言（`languageOfFile`），这几个扩展名用 Shiki 更精确的语法 */
const EXT_OVERRIDE: Record<string, string> = { tsx: 'tsx', jsx: 'jsx', vue: 'vue' }

/** 路径 → Shiki 语言 id；认不出（`plaintext`）返回 null = 不上色 */
export function shikiLanguageOf(path: string): string | null {
  const file = path.split('/').pop() ?? path
  const lower = file.toLowerCase()
  const ext = lower.includes('.') ? lower.slice(lower.lastIndexOf('.') + 1) : ''
  const base = EXT_OVERRIDE[ext] ?? languageOfFile(file)
  if (!base || base === 'plaintext') return null
  return LANG_ALIAS[base] ?? base
}

/** 渲染用的一段文字：也许带着色，也许带行内改动底色 */
export interface DiffSegment {
  text: string
  color?: string
  /** 落在行内改动区间里（渲染时叠一层底色） */
  emphasis?: boolean
}

/**
 * 合并「语法 token」与「行内改动区间」：token 决定颜色，`highlights` 决定哪几个字加底色。
 *
 * 没有 tokens 时把它当成一整段纯文本（消息流里的工具卡就是这条路）；
 * 两者都没有时原样返回一行。
 */
export function mergeTokenSegments(line: {
  text: string
  tokens?: readonly DiffToken[]
  highlights?: readonly DiffHighlight[]
}): DiffSegment[] {
  const tokens: readonly DiffToken[] = line.tokens?.length
    ? line.tokens
    : [{ text: line.text }]
  const ranges = line.highlights ?? []
  const segments: DiffSegment[] = []
  let offset = 0
  for (const token of tokens) {
    const start = offset
    const end = offset + token.text.length
    offset = end
    if (end <= start) continue
    let cursor = start
    for (const [from, to] of ranges) {
      const s = Math.max(from, cursor)
      const e = Math.min(to, end)
      if (e <= s) continue
      if (s > cursor) {
        segments.push({ text: line.text.slice(cursor, s), color: token.color })
      }
      segments.push({ text: line.text.slice(s, e), color: token.color, emphasis: true })
      cursor = e
    }
    if (cursor < end) {
      segments.push({ text: line.text.slice(cursor, end), color: token.color })
    }
  }
  // token 拼接长度短于原文（Shiki 丢弃纯空白时偶尔会这样）：余下一律按纯文本补上
  if (offset < line.text.length) {
    segments.push({ text: line.text.slice(offset) })
  }
  return segments
}
