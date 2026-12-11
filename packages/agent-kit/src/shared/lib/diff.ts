/**
 * 极简行级 diff（LCS），用来在工具卡里渲染「修改前 → 修改后」的 git 风格对比。
 *
 * 为什么自己写一个而不是引库：
 * - 项目里没有 `diff` 依赖，为这么一个工具卡加一个依赖不划算；
 * - 我们只在工具卡里用，输入是「edit 的 old_string/new_string 片段」或「write 的整文件」，
 *   规模小、对性能不敏感，一个 O(n·m) 的 LCS 足够（见 `MIN_LCS_COST` 兜底）。
 *
 * 产出的是扁平的「行类型 + 文本」列表，由视图层负责拼成带 `@@` 头与配色的 unified diff。
 * 行内（词级）高亮在 `diff-inline.ts`，这里只负责行级对齐与上下文折叠。
 */
import { annotateInlineChanges } from './diff-inline'

export type DiffLineType = 'context' | 'del' | 'add'

/** 行内改动区间：字符下标，左闭右开（GitHub 那种「整词加深底色」） */
export type DiffHighlight = readonly [start: number, end: number]

/** 语法高亮的 token（Shiki 输出）：同一行里 `text` 拼起来必须等于行文本 */
export interface DiffToken {
  text: string
  /** 已经按当前主题解析好的颜色（`#rrggbb`）；解析不出来就不带 */
  color?: string
}

export interface DiffLine {
  type: DiffLineType
  text: string
  /** 与配对的增 / 删行相比**真正变了**的字符区间；空 = 整行没有可强调的局部改动 */
  highlights?: DiffHighlight[]
  /** 可选的语法 token（只有面板里的 diff 会去算；见 `features/git/diff-highlight`） */
  tokens?: DiffToken[]
}

/**
 * 一个 diff 片段。
 *
 * `header` 是 `@@ -a,b +c,d @@` 那一行 —— **只留在数据里**（`diffRefreshIsNoop` 之类的
 * 对比要用），视图不画它：行号已经说清位置，那行只有计数。
 * `oldStart` / `newStart` 是这一段的起始行号 —— `git diff` 的多个 hunk 各有各的起点，
 * 缺省（工具卡那种片段对比）则沿用「整段从 1 连续累加」的老行为。
 */
export interface DiffHunk {
  header?: string
  lines: DiffLine[]
  oldStart?: number
  newStart?: number
}

/**
 * 把 `git diff` 的 unified 文本解析成 hunks。
 *
 * 只认 `@@ -a,b +c,d @@` 头与紧随其后的 ` `/`+`/`-` 行；`diff --git` / `index` /
 * `---` / `+++` / `\ No newline at end of file` 这些元信息行丢掉（视图用不上）。
 * 二进制文件的 diff 里没有 hunk，会解析成空数组，由视图提示「没有可展示的文本差异」。
 */
export function parseUnifiedDiff(text: string): DiffHunk[] {
  const hunks: DiffHunk[] = []
  let current: DiffHunk | null = null
  for (const line of text.split('\n')) {
    if (line.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
      current = {
        header: line,
        lines: [],
        oldStart: m ? Number(m[1]) : undefined,
        newStart: m ? Number(m[2]) : undefined
      }
      hunks.push(current)
      continue
    }
    if (!current) continue
    if (line.startsWith('+')) current.lines.push({ type: 'add', text: line.slice(1) })
    else if (line.startsWith('-')) current.lines.push({ type: 'del', text: line.slice(1) })
    else if (line.startsWith(' ')) current.lines.push({ type: 'context', text: line.slice(1) })
    // `\` / 结尾空行等元信息一律忽略
  }
  return hunks
}

/**
 * 超过这个格子数对就放弃逐行对齐，直接「原样全删 / 新样全加」。
 * 正常代码改动远到不了（一个 2000 行的片段也就 4M 次比较），只防极端大输入卡住 UI。
 */
const MIN_LCS_COST = 2_000_000

/**
 * 统计一组 hunk 的增删行数（`+N / −M`）。
 *
 * 两处用：对比视图顶部的计数（`FileDiffView`）与工具卡头部的计数（`PartView` 传给
 * `ToolHeader` 的 `detailExtra`）——**必须是同一个口径**，否则同一处改动在两个地方显示
 * 不同的数字。只数 `add` / `del`，`context` 行两边都不算。
 */
export function diffStat(hunks: DiffHunk[]): { adds: number; dels: number } {
  let adds = 0
  let dels = 0
  for (const h of hunks) {
    for (const l of h.lines) {
      if (l.type === 'add') adds++
      else if (l.type === 'del') dels++
    }
  }
  return { adds, dels }
}

export function diffLines(before: string, after: string): DiffLine[] {
  const a = before.split('\n')
  const b = after.split('\n')

  if (a.length * b.length > MIN_LCS_COST) {
    const lines: DiffLine[] = []
    for (const t of a) lines.push({ type: 'del', text: t })
    for (const t of b) lines.push({ type: 'add', text: t })
    return lines
  }

  // 后缀对齐的 LCS 表：dp[i][j] = a[i..] 与 b[j..] 的最长公共子序列长度
  const n = a.length
  const m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }

  const lines: DiffLine[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      lines.push({ type: 'context', text: a[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      lines.push({ type: 'del', text: a[i] })
      i++
    } else {
      lines.push({ type: 'add', text: b[j] })
      j++
    }
  }
  while (i < n) lines.push({ type: 'del', text: a[i++] })
  while (j < m) lines.push({ type: 'add', text: b[j++] })
  return lines
}

/**
 * 行内高亮的实现搬到了 `diff-inline.ts`（和行级 LCS 分开，各自可读可测）；
 * 这里转出，保持老引用可用。
 */
export { annotateInlineChanges }

/** 已经算好行号 / 行内高亮的一行 */
export interface DiffRowLine {
  kind: 'line'
  type: DiffLineType
  text: string
  highlights?: DiffHighlight[]
  /** 语法 token（渲染时与 `highlights` 合并成着色片段） */
  tokens?: DiffToken[]
  /** 旧文件行号（`add` 行没有） */
  oldNo?: number
  /** 新文件行号（`del` 行没有） */
  newNo?: number
}

/** 被折叠的连续上下文（GitHub 的「N unmodified lines」那一行） */
export interface DiffRowGap {
  kind: 'gap'
  count: number
  /** 展开 / 收起用的稳定 key（hunk 序号 + 起始行下标） */
  key: string
  /** 展开时原样渲染的这些行 */
  lines: DiffRowLine[]
}

export type DiffRow = DiffRowLine | DiffRowGap

/**
 * 折叠长上下文时，靠改动一侧留几行可见。
 *
 * 全折掉的话，一打开 diff 只剩改动行本身、判断不出它在函数里的位置；
 * 留 3 行正好是 `git diff` 默认的上下文量，观感与 GitHub 的 hunk 边界一致。
 */
export const DIFF_CONTEXT_KEEP = 3

/** 连续上下文超过「首尾各留 KEEP 行、中间至少还藏 1 行」才折 */
export const DIFF_CONTEXT_COLLAPSE_AT = DIFF_CONTEXT_KEEP * 2

/**
 * 把一段连续上下文切成「首 3 行 + 折叠条 + 尾 3 行」；不够长就原样返回。
 *
 * 统一视图与并排视图共用这一份切法，两边的折叠位置才不会不一致。
 * `key` 取这段里第一条被藏起来的行下标，diff 刷新后位置不变就能保持展开状态。
 */
export function foldContextRun(run: readonly DiffRowLine[], key: string): DiffRow[] {
  if (run.length <= DIFF_CONTEXT_COLLAPSE_AT) return [...run]
  const hidden = run.slice(DIFF_CONTEXT_KEEP, run.length - DIFF_CONTEXT_KEEP)
  return [
    ...run.slice(0, DIFF_CONTEXT_KEEP),
    { kind: 'gap', count: hidden.length, key, lines: hidden },
    ...run.slice(run.length - DIFF_CONTEXT_KEEP)
  ]
}

/**
 * 把 hunks 摊成「带行号 + 行内高亮的行」，仍按 hunk 分组（视图再决定怎么排）。
 *
 * 行号规则按 unified diff：context / del 走旧文件行号，context / add 走新文件行号；
 * hunk 带 `oldStart` / `newStart` 就从它起算，否则（工具卡的片段）从 1 连续累加。
 */
export function numberHunkLines(hunks: readonly DiffHunk[]): DiffRowLine[][] {
  let oldNo = 1
  let newNo = 1
  return hunks.map((hunk) => {
    if (hunk.oldStart !== undefined) oldNo = hunk.oldStart
    if (hunk.newStart !== undefined) newNo = hunk.newStart
    return annotateInlineChanges(hunk.lines).map((line) => {
      const row: DiffRowLine = {
        kind: 'line',
        type: line.type,
        text: line.text,
        oldNo: line.type === 'add' ? undefined : oldNo++,
        newNo: line.type === 'del' ? undefined : newNo++
      }
      if (line.highlights?.length) row.highlights = line.highlights
      if (line.tokens?.length) row.tokens = line.tokens
      return row
    })
  })
}

/**
 * 行号列宽（CSS 长度）：等宽字体下 `1ch` 正好一个数字，按「最大行号的位数」算。
 *
 * - `ch` 是相对单位，Ctrl+滚轮放大字号时列宽一起长；
 * - `0.5rem` 是左右 `px-1`，`2px` 是第一格左侧那道增删色条（border 算在宽度里）；
 * - `max(…, 2.25rem)` 保住小文件的行号列不窄于原来的 36px。
 *
 * 之前写死 `w-9`（36px），上到 5 位数（1 万行以上的文件）行号就压到代码上了。
 */
export function diffGutterWidth(hunks: readonly DiffHunk[]): string {
  let digits = 1
  for (const hunk of hunks) {
    const last = Math.max(hunk.oldStart ?? 1, hunk.newStart ?? 1) + hunk.lines.length
    digits = Math.max(digits, String(last).length)
  }
  return `max(${digits}ch + 0.5rem + 2px, 2.25rem)`
}

/**
 * 把 hunks 摊成「可直接渲染的行」：行号、行内高亮、上下文折叠三件事一次算完。
 */
export function diffRows(hunks: readonly DiffHunk[]): DiffRow[][] {
  return numberHunkLines(hunks).map((lineRows, hi) => {
    const rows: DiffRow[] = []
    let i = 0
    while (i < lineRows.length) {
      if (lineRows[i].type !== 'context') {
        rows.push(lineRows[i++])
        continue
      }
      let end = i
      while (end < lineRows.length && lineRows[end].type === 'context') end++
      rows.push(
        ...foldContextRun(lineRows.slice(i, end), `${hi}:${i + DIFF_CONTEXT_KEEP}`)
      )
      i = end
    }
    return rows
  })
}
