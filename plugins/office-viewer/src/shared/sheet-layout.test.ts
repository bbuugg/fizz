/** 防回归：跨页合并单元格不应在下一页的每一行／列重复显示内容。 */
import { describe, expect, it } from 'vitest'
import { mergedCellPlacement } from './sheet-layout'

const merge = { masterRow: 90, masterColumn: 2, rows: 20, columns: 3, firstVisibleRow: 101, lastVisibleRow: 200, lastVisibleColumn: 100 }
describe('spreadsheet merge pagination', () => {
  it('shows a clipped continuation once at the first visible cell', () => {
    expect(mergedCellPlacement({ ...merge, row: 101, column: 2 })).toEqual({ rowSpan: 9, colSpan: 3 })
    expect(mergedCellPlacement({ ...merge, row: 102, column: 2 })).toBeNull()
    expect(mergedCellPlacement({ ...merge, row: 101, column: 3 })).toBeNull()
  })
  it('clips both the page bottom and the preview column limit', () => {
    expect(mergedCellPlacement({ ...merge, row: 90, column: 2, firstVisibleRow: 1, lastVisibleRow: 100, lastVisibleColumn: 3 })).toEqual({ rowSpan: 11, colSpan: 2 })
  })
})
