// 防的回归：
// 1. 行内高亮把整个标识符切开（只给 `$reg` 加底色，而不是 `$registrations`）；
// 2. 上下文折叠把行号也一起「折」掉（展开后行号必须还从原来的位置继续）；
// 3. 多 hunk / 多段上下文的 diff，折叠后剩余行数与位置不对。
// 4. CRLF 或大文件局部编辑被工具卡误报为整文件重写。
import { describe, expect, it } from 'vitest'
import {
  annotateInlineChanges,
  diffGutterWidth,
  diffLines,
  diffStat,
  diffRows,
  parseUnifiedDiff,
  type DiffHunk,
  type DiffLine
} from './diff'
import { splitDiffRows } from './diff-split'

describe('工具卡行级对比', () => {
  it('纯换行风格转换不计增删', () => {
    const lines = diffLines('a\r\n  b\r\n', 'a\n  b\n')
    expect(diffStat([{ lines }])).toEqual({ adds: 0, dels: 0 })
  })
  it('超过搜索预算也只统计被重写的中段', () => {
    const lines = diffLines(`first\n${'old\n'.repeat(1500)}last`, `first\nnew\nlast`)
    expect(diffStat([{ lines }])).toEqual({ adds: 1, dels: 1500 })
  })
  it('忽略混合 CRLF / LF，保留缩进、尾空格和行内回车', () => {
    const lines = diffLines('a\r\nb\nc\rd\r\n', 'a\nb \r\nc\rd\n')
    expect(lines.filter(line => line.type !== 'context')).toEqual([{ type: 'del', text: 'b' }, { type: 'add', text: 'b ' }])
    expect(lines).toContainEqual({ type: 'context', text: 'c\rd' })
  })
  it('空文件不产生虚假删除，末尾换行不多计一行，保留真实空行', () => {
    expect(diffStat([{ lines: diffLines('', 'a\r\n\r\n') }])).toEqual({ adds: 2, dels: 0 })
  })
  it('大文件两端有改动，中间数千行重复内容也能正确对齐', () => {
    const before = ['old', ...Array(4000).fill('same'), 'end']
    const after = ['new', 'insert', ...Array(4000).fill('same'), 'changed']
    const lines = diffLines(before.join('\n'), after.join('\n'))
    expect(diffStat([{ lines }])).toEqual({ adds: 3, dels: 2 })
    expect(lines.filter(l => l.type !== 'add').map(l => l.text)).toEqual(before)
    expect(lines.filter(l => l.type !== 'del').map(l => l.text)).toEqual(after)
  })
})

describe('annotateInlineChanges', () => {
  it('删 / 增配对后，行内改动扩到整词', () => {
    const lines: DiffLine[] = [
      { type: 'del', text: '$events = $this->query->with()' },
      { type: 'add', text: '$registrations = $this->query->with()' }
    ]
    const [del, add] = annotateInlineChanges(lines)
    expect(del.highlights).toEqual([[0, '$events'.length]])
    expect(add.highlights).toEqual([[0, '$registrations'.length]])
  })

  it('完全相同的行、以及没有公共前后缀的行都不标', () => {
    const [same, rewritten] = annotateInlineChanges([
      { type: 'del', text: 'foo()' },
      { type: 'add', text: 'foo()' }
    ])
    expect(same.highlights).toBeUndefined()
    expect(rewritten.highlights).toBeUndefined()
    const [, changed] = annotateInlineChanges([
      { type: 'del', text: 'aaa' },
      { type: 'add', text: 'bbb' }
    ])
    expect(changed.highlights).toBeUndefined()
  })

  it('context 行不参与标注，且不改入参', () => {
    const input: DiffLine[] = [
      { type: 'context', text: 'const a = 1' },
      { type: 'del', text: 'const b = 2' },
      { type: 'add', text: 'const b = 3' }
    ]
    const out = annotateInlineChanges(input)
    expect(out[0].highlights).toBeUndefined()
    expect(input[1].highlights).toBeUndefined()
    expect(out[2].highlights).toEqual([[10, 11]])
  })

  it('长词里只追加一两个字时，只标真正变的那几个字符', () => {
    const [, add] = annotateInlineChanges([
      { type: 'del', text: 'abc' },
      { type: 'add', text: 'abcd' }
    ])
    expect(add.highlights).toEqual([[3, 4]])
  })
})

describe('diffRows', () => {
  it('按 unified diff 规则分配新旧行号', () => {
    const hunks = parseUnifiedDiff(
      ['@@ -40,4 +40,5 @@', ' keep', '-old', '+new', '+extra', ' tail'].join('\n')
    )
    const rows = diffRows(hunks)[0].filter((row) => row.kind === 'line')
    expect(rows.map((row) => [row.oldNo, row.newNo])).toEqual([
      [40, 40],
      [41, undefined],
      [undefined, 41],
      [undefined, 42],
      [42, 43]
    ])
  })

  it('长上下文只折中间：首尾各留 3 行，展开用的原行还在', () => {
    const lines: DiffLine[] = [
      ...Array.from({ length: 10 }, (_, i) => ({ type: 'context' as const, text: String(i) })),
      { type: 'add', text: 'x' }
    ]
    const rows = diffRows([{ lines }])[0]
    expect(rows.map((row) => row.kind)).toEqual([
      'line',
      'line',
      'line',
      'gap',
      'line',
      'line',
      'line',
      'line'
    ])
    const gap = rows[3]
    if (gap.kind !== 'gap') throw new Error('期望折叠行')
    expect(gap.count).toBe(4)
    expect(gap.lines.map((line) => line.text)).toEqual(['3', '4', '5', '6'])
    // 折叠行之后仍接上真正的新增行，行号不受影响
    expect(rows[7]).toMatchObject({ kind: 'line', type: 'add', newNo: 11 })
  })

  it('6 行上下文不折，7 行才折中间 1 行', () => {
    const six: DiffLine[] = Array.from({ length: 6 }, (_, i) => ({
      type: 'context' as const,
      text: String(i)
    }))
    expect(diffRows([{ lines: six }])[0].every((row) => row.kind === 'line')).toBe(true)

    const seven: DiffLine[] = Array.from({ length: 7 }, (_, i) => ({
      type: 'context' as const,
      text: String(i)
    }))
    const gap = diffRows([{ lines: seven }])[0][3]
    if (gap.kind !== 'gap') throw new Error('期望折叠行')
    expect(gap.count).toBe(1)
    expect(gap.lines[0].text).toBe('3')
  })

  it('没有 oldStart 的片段（工具卡）从 1 连续累加', () => {
    const before = 'a\nb\nc'
    const after = 'a\nB\nc'
    const rows = diffRows([{ lines: diffLines(before, after) }])[0]
    const numbered = rows.filter((row) => row.kind === 'line')
    expect(numbered.map((row) => [row.oldNo, row.newNo])).toEqual([
      [1, 1],
      [2, undefined],
      [undefined, 2],
      [3, 3]
    ])
  })
})

describe('splitDiffRows', () => {
  it('删 / 增按顺序左右配对，多出的一侧留空', () => {
    const hunks = parseUnifiedDiff(
      ['@@ -1,3 +1,4 @@', '-a', '-b', '+A', '+B', '+C', ' keep'].join('\n')
    )
    const rows = splitDiffRows(hunks)[0].filter((row) => row.kind === 'row')
    expect(rows.map((row) => [row.left?.text, row.right?.text])).toEqual([
      ['a', 'A'],
      ['b', 'B'],
      [undefined, 'C'],
      ['keep', 'keep']
    ])
  })

  it('两侧行号各显示各的（旧行号在左、新行号在右）', () => {
    const hunks = parseUnifiedDiff(['@@ -40,2 +40,2 @@', '-old', '+new', ' tail'].join('\n'))
    const rows = splitDiffRows(hunks)[0].filter((row) => row.kind === 'row')
    expect(rows.map((row) => [row.left?.oldNo, row.right?.newNo])).toEqual([
      [40, 40],
      [41, 41]
    ])
  })

  it('长上下文同样折中间，展开用的行还在', () => {
    const lines: DiffLine[] = [
      ...Array.from({ length: 7 }, (_, i) => ({ type: 'context' as const, text: String(i) })),
      { type: 'add', text: 'x' }
    ]
    const entries = splitDiffRows([{ lines }])[0]
    expect(entries[3].kind).toBe('gap')
    const gap = entries[3]
    if (gap.kind !== 'gap') throw new Error('期望折叠行')
    expect(gap.count).toBe(1)
    expect(gap.rows.map((row) => row.left?.text)).toEqual(['3'])
  })
})

describe('diffGutterWidth', () => {
  it('行号位数决定列宽（5 位数按 5ch 算，不再被写死的 36px 卡住）', () => {
    const hunks = parseUnifiedDiff(['@@ -12345,3 +12345,3 @@', '-a', '+b', ' c'].join('\n'))
    expect(diffGutterWidth(hunks)).toBe('max(5ch + 0.5rem + 2px, 2.25rem)')
  })

  it('小 diff 至少保留原来的 36px（`2.25rem` 下限）', () => {
    const hunks = parseUnifiedDiff(['@@ -1,1 +1,2 @@', '-a', '+b'].join('\n'))
    expect(diffGutterWidth(hunks)).toBe('max(1ch + 0.5rem + 2px, 2.25rem)')
  })

  it('CRLF diff 解析不带入行尾 CR，但保留行内回车', () => {
    const hunks = parseUnifiedDiff(
      '@@ -1,3 +1,4 @@\r\n line1\r\n-old\r\n+new\r\n+added\r\n c\rd\r\n'
    )
    expect(hunks).toHaveLength(1)
    expect(hunks[0].header).toBe('@@ -1,3 +1,4 @@')
    expect(hunks[0].lines).toEqual([
      { type: 'context', text: 'line1' },
      { type: 'del', text: 'old' },
      { type: 'add', text: 'new' },
      { type: 'add', text: 'added' },
      { type: 'context', text: 'c\rd' }
    ])
    expect(diffStat(hunks)).toEqual({ adds: 2, dels: 1 })
  })

  it('工具卡那种没有 hunk 头的片段按行数估（取旧 / 新两侧较大的那个）', () => {
    const hunks: DiffHunk[] = [
      { lines: Array.from({ length: 120 }, (_, i) => ({ type: 'context' as const, text: String(i) })) }
    ]
    expect(diffGutterWidth(hunks)).toBe('max(3ch + 0.5rem + 2px, 2.25rem)')
  })
})
