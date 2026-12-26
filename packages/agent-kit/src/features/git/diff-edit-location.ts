/** diff → 当前文件编辑位置。删除行已经不存在，映射到该处在新文件里的插入点。 */
import { numberHunkLines, type DiffHunk } from '@fizz/agent-kit/shared/lib/diff'
import { diffLineKey } from './diff-find'

export function diffEditLocations(hunks: readonly DiffHunk[]): { first: number; lines: Map<string, number> } {
  const lines = new Map<string, number>()
  let first: number | undefined
  let next = 1
  const numbered = numberHunkLines(hunks)
  hunks.forEach((hunk, index) => {
    if (hunk.newStart !== undefined) {
      // +N,0 表示删除点在第 N 行之后；其余 hunk 的 N 是第一条新文件行。
      next = hunk.newStart + (/\+\d+,0 @@/.test(hunk.header ?? '') ? 1 : 0)
    }
    for (const row of numbered[index]) {
      const line = Math.max(1, row.newNo ?? next)
      lines.set(diffLineKey(row), line)
      if (first === undefined && row.type !== 'context') first = line
      if (row.newNo !== undefined) next = row.newNo + 1
    }
  })
  return { first: first ?? 1, lines }
}

/** 按 Range 的文档顺序找首条实际选中的代码行，反向拖选也一致；不把行号 / 折叠按钮算进去。 */
export function selectedDiffEditLine(root: HTMLElement, range: Range, lines: ReadonlyMap<string, number>): number | undefined {
  for (const code of root.querySelectorAll<HTMLElement>('[data-diff-code]')) {
    if (!range.intersectsNode(code)) continue
    const part = range.cloneRange()
    const content = code.ownerDocument.createRange()
    content.selectNodeContents(code)
    if (part.compareBoundaryPoints(0, content) < 0) part.setStart(content.startContainer, content.startOffset)
    if (part.compareBoundaryPoints(2, content) > 0) part.setEnd(content.endContainer, content.endOffset)
    if (!part.toString().length) continue
    const key = code.closest<HTMLElement>('[data-diff-line]')?.dataset.diffLine
    if (key) return lines.get(key)
  }
  return undefined
}
