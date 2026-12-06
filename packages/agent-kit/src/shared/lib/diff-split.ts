/**
 * 并排（split）视图的排版：把一对对删 / 增行放到左右两栏。
 *
 * 和统一视图（`diff.ts` 的 `diffRows`）共用同一套「带行号 + 行内高亮的行」，
 * 所以并排视图里的行内高亮、上下文折叠与统一视图完全一致。
 *
 * 配对规则：一段连续改动里第 k 条 `del` 对第 k 条 `add`，多出来的一侧留空。
 * 上下文行左右都放同一行（两边的行号各自显示旧的 / 新的）。
 */
import {
  DIFF_CONTEXT_KEEP,
  foldContextRun,
  numberHunkLines,
  type DiffHunk,
  type DiffRowLine
} from './diff'

export interface DiffSplitRow {
  kind: 'row'
  left?: DiffRowLine
  right?: DiffRowLine
}

export interface DiffSplitGap {
  kind: 'gap'
  count: number
  key: string
  rows: DiffSplitRow[]
}

export type DiffSplitEntry = DiffSplitRow | DiffSplitGap

/** 上下文行左右都放同一行（两边的行号各自显示旧的 / 新的） */
function contextPair(line: DiffRowLine): DiffSplitRow {
  return { kind: 'row', left: line, right: line }
}

export function splitDiffRows(hunks: readonly DiffHunk[]): DiffSplitEntry[][] {
  return numberHunkLines(hunks).map((lineRows, hi) => {
    const entries: DiffSplitEntry[] = []
    let i = 0
    while (i < lineRows.length) {
      if (lineRows[i].type === 'context') {
        let end = i
        while (end < lineRows.length && lineRows[end].type === 'context') end++
        // 与统一视图共用同一份折叠切法，两种视图的折叠位置与行数一致
        for (const piece of foldContextRun(
          lineRows.slice(i, end),
          `${hi}:${i + DIFF_CONTEXT_KEEP}`
        )) {
          if (piece.kind === 'gap') {
            entries.push({
              kind: 'gap',
              count: piece.count,
              key: piece.key,
              rows: piece.lines.map(contextPair)
            })
          } else {
            entries.push(contextPair(piece))
          }
        }
        i = end
        continue
      }
      let end = i
      const dels: DiffRowLine[] = []
      const adds: DiffRowLine[] = []
      while (end < lineRows.length && lineRows[end].type !== 'context') {
        if (lineRows[end].type === 'del') dels.push(lineRows[end])
        else adds.push(lineRows[end])
        end++
      }
      const pairs = Math.max(dels.length, adds.length)
      for (let k = 0; k < pairs; k++) {
        const row: DiffSplitRow = { kind: 'row' }
        if (dels[k]) row.left = dels[k]
        if (adds[k]) row.right = adds[k]
        entries.push(row)
      }
      i = end
    }
    return entries
  })
}
