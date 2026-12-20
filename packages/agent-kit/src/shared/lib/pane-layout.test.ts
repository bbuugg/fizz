/** 防止嵌套分屏把窗口操作区预留给下层或中间分组。 */
import { describe, expect, it } from 'vitest'
import { childPaneEdges, makeLeaf, paneGroupRects, ROOT_EDGES, type PaneSplit } from './pane-layout'

const row: PaneSplit = {
  id: 'row', type: 'split', direction: 'row', sizes: [0.2, 0.3, 0.5],
  children: ['a', 'b', 'c'].map(makeLeaf)
}
const col: PaneSplit = {
  id: 'col', type: 'split', direction: 'col', sizes: [0.5, 0.5], children: [row, makeLeaf('d')]
}

describe('childPaneEdges', () => {
  it('单组同时接触顶边和两个窗口角', () => {
    expect(childPaneEdges(ROOT_EDGES, null, 0)).toEqual({ touchesTop: true, touchesLeft: true, touchesRight: true })
  })
  it('上排所有列共享顶边，只有两端为窗口控制留位', () => {
    const top = childPaneEdges(ROOT_EDGES, col, 0)
    expect(row.children.map((_, index) => childPaneEdges(top, row, index))).toEqual([
      { touchesTop: true, touchesLeft: true, touchesRight: false },
      { touchesTop: true, touchesLeft: false, touchesRight: false },
      { touchesTop: true, touchesLeft: false, touchesRight: true }
    ])
  })
  it('右列再上下分屏，只有上半部分接触右上角，内层拆分不能恢复丢失的边界', () => {
    const right = childPaneEdges(ROOT_EDGES, row, 2)
    expect(childPaneEdges(right, col, 0)).toEqual(right)
    const lower = childPaneEdges(right, col, 1)
    expect(childPaneEdges(lower, row, 0)).toEqual({ touchesTop: false, touchesLeft: false, touchesRight: false })
    expect(childPaneEdges(lower, row, 2)).toEqual({ touchesTop: false, touchesLeft: false, touchesRight: true })
  })
})

describe('paneGroupRects', () => {
  it('单组铺满整块面板', () => {
    expect(paneGroupRects(makeLeaf('a'))).toEqual({
      a: { left: 0, top: 0, width: 1, height: 1 }
    })
  })
  it('左右分栏按 sizes 累加 left / width，上下分栏同理', () => {
    const rects = paneGroupRects(col)
    expect(rects.a).toEqual({ left: 0, top: 0, width: 0.2, height: 0.5 })
    expect(rects.b.left).toBeCloseTo(0.2)
    expect(rects.b.width).toBeCloseTo(0.3)
    expect(rects.b.height).toBe(0.5)
    expect(rects.c.left).toBeCloseTo(0.5)
    expect(rects.c.width).toBeCloseTo(0.5)
    expect(rects.d).toEqual({ left: 0, top: 0.5, width: 1, height: 0.5 })
  })
})
