/** 防回归：diff 面板查找覆盖折叠上下文、并排上下文只算一次命中；命中项带 gapKey 供自动展开。 */
import { describe, expect, it } from 'vitest'
import { diffRows, type DiffHunk, type DiffRowLine } from '@fizz/agent-kit/shared/lib/diff'
import { splitDiffRows } from '@fizz/agent-kit/shared/lib/diff-split'
import {
  buildDiffFindResult,
  collectSplitFindLines,
  collectUnifiedFindLines,
  diffLineKey,
  diffPanelShortcutOf
} from './diff-find'

const hunk: DiffHunk = {
  oldStart: 1,
  newStart: 1,
  lines: [
    ...Array.from({ length: 10 }, (_, i) => ({ type: 'context' as const, text: `context ${i}` })),
    { type: 'del', text: 'const Needle = old' },
    { type: 'add', text: 'const needle = new' },
    { type: 'context', text: 'needle tail needle' }
  ]
}

describe('diff 查找命中', () => {
  it('大小写不敏感，按原文顺序给每处命中编号', () => {
    const lines = collectUnifiedFindLines(diffRows([hunk]))
    const result = buildDiffFindResult(lines, '  NEEDLE ')
    expect(result.matches.map((m) => [m.line.text, m.start, m.end, m.index])).toEqual([
      ['const Needle = old', 6, 12, 0],
      ['const needle = new', 6, 12, 1],
      ['needle tail needle', 0, 6, 2],
      ['needle tail needle', 12, 18, 3]
    ])
    expect(result.ranges.get(result.matches[0]!.line)).toEqual([{ start: 6, end: 12, index: 0 }])
  })

  it('折叠的上下文也参与查询，并带上所属 gapKey', () => {
    const rows = diffRows([hunk])
    const lines = collectUnifiedFindLines(rows)
    const result = buildDiffFindResult(lines, 'context 5')
    expect(result.matches).toHaveLength(1)
    expect(result.matches[0]!.gapKey).toBeTruthy()
    const folded = rows.flat().find((row) => row.kind === 'gap' && row.lines.some((l) => l.text === 'context 5'))
    expect(result.matches[0]!.gapKey).toBe(folded?.kind === 'gap' ? folded.key : null)
  })

  it('并排视图左右共用的上下文行只登记 / 命中一次', () => {
    const lines = collectSplitFindLines(splitDiffRows([hunk]))
    const result = buildDiffFindResult(lines, 'context')
    expect(result.matches).toHaveLength(10)
    expect(result.matches.every((m) => m.start === 0 && m.end === 7)).toBe(true)
  })

  it('空白查询不产生命中；每个 diff 行 key 唯一', () => {
    const lines = collectUnifiedFindLines(diffRows([hunk]))
    expect(buildDiffFindResult(lines, '   ').matches).toHaveLength(0)
    const keys = lines.map((entry) => diffLineKey(entry.line))
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('diff 面板快捷键', () => {
  const base = { key: '', code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }
  it('Alt+Z 切折行，Ctrl / Cmd+Shift+F 查找；不带 Shift 或带多余修饰键时不触发', () => {
    expect(diffPanelShortcutOf({ ...base, key: 'z', altKey: true })).toBe('toggle-wrap')
    expect(diffPanelShortcutOf({ ...base, key: 'Z', altKey: true })).toBe('toggle-wrap')
    expect(diffPanelShortcutOf({ ...base, code: 'KeyF', ctrlKey: true })).toBeNull()
    expect(diffPanelShortcutOf({ ...base, code: 'KeyF', metaKey: true })).toBeNull()
    expect(diffPanelShortcutOf({ ...base, code: 'KeyF', ctrlKey: true, shiftKey: true })).toBe('find')
    expect(diffPanelShortcutOf({ ...base, code: 'KeyF', metaKey: true, shiftKey: true })).toBe('find')
    expect(diffPanelShortcutOf({ ...base, code: 'KeyF', ctrlKey: true, shiftKey: true, altKey: true })).toBeNull()
    expect(diffPanelShortcutOf({ ...base, key: 'z', altKey: true, shiftKey: true })).toBeNull()
  })
})

describe('diff 查找渲染高亮', () => {
  it('命中区间落在语法 token 内也会切段，并标出当前命中', async () => {
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { UnifiedRows } = await import('./DiffRows')
    const line: DiffRowLine = {
      kind: 'line',
      type: 'add',
      text: 'const needle = needle',
      oldNo: undefined,
      newNo: 1,
      tokens: [{ text: 'const ', color: '#111111' }, { text: 'needle = needle', color: '#222222' }]
    }
    const rows: DiffRowLine[] = [line]
    const lines = collectUnifiedFindLines([rows])
    const result = buildDiffFindResult(lines, 'needle')
    const html = renderToStaticMarkup(
      <UnifiedRows
        rows={rows}
        wrap={false}
        isOpen={() => false}
        onToggleGap={() => {}}
        search={{ ranges: result.ranges, active: 1 }}
      />
    )
    expect(html).toContain('data-diff-match-active="true"')
    expect(html.match(/rounded-\[2px\] bg-primary\/25/g)).toHaveLength(1)
    expect(html).toContain('data-diff-line="add::1"')
  })
})
