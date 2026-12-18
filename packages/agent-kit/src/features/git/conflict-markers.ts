/**
 * 冲突标记（`<<<<<<<` / `=======` / `>>>>>>>`）的解析与逐块采用。
 *
 * 只做纯文本变换，不碰编辑器：结果编辑器里的 CodeLens「采用当前侧 / 采用传入侧 /
 * 采用两者」拿当前文本重新解析，再按块替换。**不要改成按编辑前缓存的块索引直接替换**：
 * 用户在上面刚编过几行、CodeLens 还没刷新时，索引会指向另一个冲突块。
 */

const START = /^<{7}(?: |$)/
const BASE = /^\|{7}(?: |$)/
const SEP = /^={7}(?: |$)/
const END = /^>{7}(?: |$)/

export interface ConflictBlock {
  /** 起始标记 `<<<<<<<` 所在行（1-based，含） */
  startLine: number
  /** 结束标记 `>>>>>>>` 所在行（1-based，含） */
  endLine: number
  ours: string[]
  theirs: string[]
}

export type ConflictChoice = 'ours' | 'theirs' | 'both'

/** 解析文本里所有完整的冲突块；未闭合的标记不算块（保存仍会被冲突标记检查拦住） */
export function parseConflictBlocks(text: string): ConflictBlock[] {
  if (!/^<{7}(?: |$)/m.test(text)) return []
  const lines = text.split(/\r?\n/)
  const blocks: ConflictBlock[] = []
  let i = 0
  while (i < lines.length) {
    if (!START.test(lines[i])) {
      i++
      continue
    }
    const start = i
    const ours: string[] = []
    const theirs: string[] = []
    let phase: 'ours' | 'base' | 'theirs' = 'ours'
    let end = -1
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j]
      if (phase === 'ours' && BASE.test(line)) {
        phase = 'base'
        continue
      }
      if (phase !== 'theirs' && SEP.test(line)) {
        phase = 'theirs'
        continue
      }
      if (phase === 'theirs' && END.test(line)) {
        end = j
        break
      }
      if (phase === 'ours') ours.push(line)
      else if (phase === 'theirs') theirs.push(line)
      // diff3 风格多出来的 base 段直接丢弃
    }
    if (end < 0) {
      i = start + 1
      continue
    }
    blocks.push({ startLine: start + 1, endLine: end + 1, ours, theirs })
    i = end + 1
  }
  return blocks
}

/** 把某个冲突块替换为所选内容，保留原文本的换行风格 */
export function applyConflictChoice(text: string, block: ConflictBlock, choice: ConflictChoice): string {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(/\r?\n/)
  const replacement =
    choice === 'ours' ? block.ours : choice === 'theirs' ? block.theirs : [...block.ours, ...block.theirs]
  lines.splice(block.startLine - 1, block.endLine - block.startLine + 1, ...replacement)
  return lines.join(eol)
}
