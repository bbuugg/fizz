/** 分页表格的合并区域裁剪：延续页只在首个可见格展示一次，避免逐行重复文本。 */
export function mergedCellPlacement(options: {
  row: number
  column: number
  masterRow: number
  masterColumn: number
  rows: number
  columns: number
  firstVisibleRow: number
  lastVisibleRow: number
  lastVisibleColumn: number
}): { rowSpan: number; colSpan: number } | null {
  const o = options
  if (o.row !== Math.max(o.masterRow, o.firstVisibleRow) || o.column !== o.masterColumn) return null
  return {
    rowSpan: Math.min(o.masterRow + o.rows - 1, o.lastVisibleRow) - o.row + 1,
    colSpan: Math.min(o.columns, o.lastVisibleColumn - o.column + 1)
  }
}
