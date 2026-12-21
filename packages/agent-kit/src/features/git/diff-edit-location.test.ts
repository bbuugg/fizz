/** 防回归：编辑跳转使用新文件行号，跳过 hunk 开头上下文，删除不能直接拿旧行号。 */
import { describe, expect, it } from 'vitest'
import { parseUnifiedDiff } from '@fizz/agent-kit/shared/lib/diff'
import { diffEditLocations, selectedDiffEditLine } from './diff-edit-location'

describe('diff edit locations', () => {
  it('跳过上下文，替换块的删除和新增都定位到新文件改动首行', () => {
    const result = diffEditLocations(parseUnifiedDiff('@@ -90,4 +100,4 @@\n same\n-old\n-older\n+new\n+newer\n tail'))
    expect(result.first).toBe(101)
    expect(result.lines.get('del:91:')).toBe(101)
    expect(result.lines.get('del:92:')).toBe(101)
    expect(result.lines.get('add::102')).toBe(102)
    expect(result.lines.get('context:93:103')).toBe(103)
  })
  it('纯删除的零行 hunk 指向删除点之后，文件开头至少是第 1 行', () => {
    expect(diffEditLocations(parseUnifiedDiff('@@ -20,2 +19,0 @@\n-a\n-b')).first).toBe(20)
    expect(diffEditLocations(parseUnifiedDiff('@@ -1,2 +0,0 @@\n-a\n-b')).first).toBe(1)
  })
  it('多 hunk 各自按新行号起算，不把两个块之间的省略当连续行', () => {
    const result = diffEditLocations(parseUnifiedDiff('@@ -1 +1 @@\n-a\n+b\n@@ -300 +200 @@\n-old\n+new'))
    expect(result.first).toBe(1)
    expect(result.lines.get('del:300:')).toBe(200)
    expect(result.lines.get('add::200')).toBe(200)
  })
  it('无差异回落第 1 行', () => {
    expect(diffEditLocations([]).first).toBe(1)
  })
})

// 最小 Range 替身：用同一条文本轴的偏移模拟交集，不依赖 DOM 环境。
type Code = { start: number; end: number; key: string }
function selectionFixture(codes: Code[], start: number, end: number) {
  function range(from: number, to: number): Range {
    return {
      get startOffset() { return from },
      get endOffset() { return to },
      startContainer: {} as Node,
      endContainer: {} as Node,
      intersectsNode(node) { const code = node as unknown as Code; return from <= code.end && to >= code.start },
      cloneRange() { return range(from, to) },
      selectNodeContents(node) { const code = node as unknown as Code; from = code.start; to = code.end },
      compareBoundaryPoints(how, other) { return how === 0 ? from - other.startOffset : to - other.endOffset },
      setStart(_node, offset) { from = offset },
      setEnd(_node, offset) { to = offset },
      toString() { return 'x'.repeat(Math.max(0, to - from)) }
    } as Range
  }
  const root = {
    querySelectorAll: () => codes.map(code => ({
      ...code,
      ownerDocument: { createRange: () => range(0, 0) },
      closest: () => ({ dataset: { diffLine: code.key } })
    }))
  } as unknown as HTMLElement
  return { root, range: range(start, end) }
}

describe('selection first code line', () => {
  const lines = new Map([['left', 30], ['right', 70], ['next', 71]])
  const codes = [{ key: 'left', start: 0, end: 10 }, { key: 'right', start: 10, end: 20 }, { key: 'next', start: 20, end: 30 }]
  it('选区刚好从上一行末尾开始时，跳过零长交集，取真正选中的首行', () => {
    const selected = selectionFixture(codes, 10, 25)
    expect(selectedDiffEditLine(selected.root, selected.range, lines)).toBe(70)
  })
  it('选中并排右侧的多行文字时，不误用左侧第一行', () => {
    const selected = selectionFixture(codes, 13, 27)
    expect(selectedDiffEditLine(selected.root, selected.range, lines)).toBe(70)
  })
  it('只选到行号 / 折叠控件而没有代码交集时不伪造行号', () => {
    const selected = selectionFixture(codes, 31, 40)
    expect(selectedDiffEditLine(selected.root, selected.range, lines)).toBeUndefined()
  })
})
