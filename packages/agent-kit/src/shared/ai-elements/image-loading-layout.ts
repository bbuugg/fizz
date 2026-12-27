/** 点阵跟随预览框尺寸，而不是让固定正方形画布反过来撑开加载层。 */
export function imageLoadingLayout(width: number, height: number) {
  width = Number.isFinite(width) ? Math.max(1, Math.round(width)) : 1
  height = Number.isFinite(height) ? Math.max(1, Math.round(height)) : 1
  const spacing = 18
  const columns = Math.max(1, Math.floor(width / spacing))
  const rows = Math.max(1, Math.floor(height / spacing))
  return {
    width, height, spacing, columns, rows,
    offsetX: (width - (columns - 1) * spacing) / 2,
    offsetY: (height - (rows - 1) * spacing) / 2
  }
}
