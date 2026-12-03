/**
 * 行内（词级）改动标注：给配对好的删 / 增行算出「真正变了」的字符区间。
 *
 * 和 `diff.ts` 的行级 LCS 分开：那边负责「哪几行变了」，这边负责「这一行里哪个词变了」。
 * 只做公共前后缀裁剪 + 词边界修正，不做逐词 LCS —— 视觉上已经够指出改动位置，
 * 代价是 O(行长) 而不是 O(词数²)。
 */
import type { DiffHighlight, DiffLine } from './diff'

/** 超过这个字符数就不做行内标注：长行（压缩后的 CSS / JSON）整行变色比拆词更清楚，也省得算 */
const INLINE_MAX_LINE = 600

/** 词字符：行内区间落在词中间时向两侧扩到词边界，避免只加粗半个标识符 */
function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && /[0-9A-Za-z_$]/.test(ch)
}

/** 一行数据里定不出「从哪变到哪」：没有公共前后缀就不标（整行底色已经说明问题了） */
function pairHighlight(
  before: string,
  after: string
): { before: DiffHighlight[]; after: DiffHighlight[] } | null {
  if (before === after) return null
  if (before.length > INLINE_MAX_LINE || after.length > INLINE_MAX_LINE) return null
  const max = Math.min(before.length, after.length)
  let prefix = 0
  while (prefix < max && before[prefix] === after[prefix]) prefix++
  let suffix = 0
  while (
    suffix < max - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix++
  }
  if (prefix === 0 && suffix === 0) return null
  const beforeEnd = before.length - suffix
  const afterEnd = after.length - suffix
  const expand = (text: string, start: number, end: number): DiffHighlight[] => {
    if (end <= start) return []
    let s = start
    let e = end
    while (s > 0 && isWordChar(text[s - 1])) s--
    while (e < text.length && isWordChar(text[e])) e++
    // 扩出来的公共字比改动本身还多，说明只是「长词里追加了一两个字」，
    // 整词标反而看不出改了什么 —— 退回只标真正变的那几个字符
    const changed = end - start
    if (e - s - changed > changed) return [[start, end]]
    return [[s, e]]
  }
  return {
    before: expand(before, prefix, beforeEnd),
    after: expand(after, prefix, afterEnd)
  }
}

/**
 * 给「删 / 增」行补上行内高亮区间（返回新数组，不改入参）。
 *
 * 配对规则：同一段连续改动的行里，第 k 条 `del` 对第 k 条 `add`（git / GitHub 同款）。
 */
export function annotateInlineChanges(lines: readonly DiffLine[]): DiffLine[] {
  const out = lines.map((l) => ({ ...l }))
  let i = 0
  while (i < out.length) {
    if (out[i].type === 'context') {
      i++
      continue
    }
    let end = i
    const dels: number[] = []
    const adds: number[] = []
    while (end < out.length && out[end].type !== 'context') {
      if (out[end].type === 'del') dels.push(end)
      else adds.push(end)
      end++
    }
    const pairs = Math.min(dels.length, adds.length)
    for (let k = 0; k < pairs; k++) {
      const del = out[dels[k]]
      const add = out[adds[k]]
      const ranges = pairHighlight(del.text, add.text)
      if (!ranges) continue
      if (ranges.before.length) del.highlights = ranges.before
      if (ranges.after.length) add.highlights = ranges.after
    }
    i = end
  }
  return out
}
