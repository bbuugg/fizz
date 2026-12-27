/**
 * diff 面板内的内容查找（Ctrl/Cmd + F）—— 纯逻辑放这里，不拖 React 就能单测。
 *
 * 搜索覆盖**全部逻辑行**（包括折叠起来的未修改上下文），这样「无结果」不会因为某个
 * 上下文块正收着就误报；命中折叠行时由视图自动展开那一块（`gapKey` 交给调用方）。
 *
 * 并排视图里上下文行左右两栏共用同一个 `DiffRowLine` 对象：这里只登记一次，
 * 渲染时两栏都会拿到同一份高亮区间（不会在计数里出现「一处命中算两次」）。
 */
import type { DiffRow, DiffRowLine } from '@fizz/agent-kit/shared/lib/diff'
import type { DiffSplitEntry, DiffSplitRow } from '@fizz/agent-kit/shared/lib/diff-split'
import { isPanelFindKey } from '@fizz/agent-kit/shared/lib/panel-find-shortcut'

/** 一行参与搜索的文本；`gapKey` 表示它当前折叠在哪个 gap 里 */
export interface DiffFindLine {
  line: DiffRowLine
  gapKey?: string
}

export interface DiffFindRange {
  start: number
  end: number
  /** 在整个命中列表里的下标（决定哪一处是当前命中） */
  index: number
}

/** 一条命中 */
export interface DiffFindMatch {
  line: DiffRowLine
  start: number
  end: number
  gapKey?: string
  index: number
}

export interface DiffFindResult {
  matches: DiffFindMatch[]
  /** 按行对象归并的命中区间，渲染时直接按 `line` 取（并排上下文两侧共用） */
  ranges: Map<DiffRowLine, DiffFindRange[]>
}

export interface DiffFindHighlight {
  ranges: Map<DiffRowLine, DiffFindRange[]>
  /** 当前命中下标（-1 = 没有命中） */
  active: number
}

export const EMPTY_DIFF_FIND_RESULT: DiffFindResult = { matches: [], ranges: new Map() }

/** diff 面板快捷键判定（Alt+Z 切折行 / Ctrl/Cmd+Shift+F 查找）；消息流工具卡不挂这套监听 */
export type DiffPanelShortcut = 'find' | 'toggle-wrap'

export function diffPanelShortcutOf(event: {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}): DiffPanelShortcut | null {
  if (isPanelFindKey(event)) return 'find'
  if (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'z'
  ) {
    return 'toggle-wrap'
  }
  return null
}

/** 给 DOM 用来定位当前命中行：行号在同一个 diff 里唯一（上下文左右侧共用同一个 key） */
export function diffLineKey(line: DiffRowLine): string {
  return `${line.type}:${line.oldNo ?? ''}:${line.newNo ?? ''}`
}

/** 统一视图：所有 hunk 里的普通行 + 折叠块里的行（折叠的也算，命中时自动展开） */
export function collectUnifiedFindLines(hunks: readonly (readonly DiffRow[])[]): DiffFindLine[] {
  const lines: DiffFindLine[] = []
  for (const hunk of hunks) {
    for (const row of hunk) {
      if (row.kind === 'line') {
        lines.push({ line: row })
      } else {
        for (const line of row.lines) lines.push({ line, gapKey: row.key })
      }
    }
  }
  return lines
}

function pushSplitRow(lines: DiffFindLine[], row: DiffSplitRow, gapKey?: string): void {
  // 上下文行左右共用同一个对象，只登记一次；删 / 增两侧是不同对象，各算各的
  if (row.left) lines.push({ line: row.left, gapKey })
  if (row.right && row.right !== row.left) lines.push({ line: row.right, gapKey })
}

/** 并排视图：同上，按左侧优先、右侧补充的顺序展开 */
export function collectSplitFindLines(hunks: readonly (readonly DiffSplitEntry[])[]): DiffFindLine[] {
  const lines: DiffFindLine[] = []
  for (const hunk of hunks) {
    for (const entry of hunk) {
      if (entry.kind === 'row') {
        pushSplitRow(lines, entry)
      } else {
        for (const row of entry.rows) pushSplitRow(lines, row, entry.key)
      }
    }
  }
  return lines
}

/**
 * 大小写不敏感的字面量查找（与会话内查找同一口径：trim 后按原文找，不解释正则）。
 */
export function buildDiffFindResult(lines: readonly DiffFindLine[], query: string): DiffFindResult {
  const needle = query.trim().toLowerCase()
  if (!needle) return EMPTY_DIFF_FIND_RESULT
  const matches: DiffFindMatch[] = []
  const ranges = new Map<DiffRowLine, DiffFindRange[]>()
  for (const entry of lines) {
    const text = entry.line.text
    if (!text) continue
    const haystack = text.toLowerCase()
    let from = 0
    while (from <= haystack.length - needle.length) {
      const start = haystack.indexOf(needle, from)
      if (start < 0) break
      const end = start + needle.length
      const index = matches.length
      matches.push({ line: entry.line, start, end, gapKey: entry.gapKey, index })
      const list = ranges.get(entry.line)
      const range: DiffFindRange = { start, end, index }
      if (list) list.push(range)
      else ranges.set(entry.line, [range])
      from = end
    }
  }
  return { matches, ranges }
}
