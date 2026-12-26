/** 连续阅读的页码定位与画布预算；不依赖 DOM，便于覆盖长文档边界。 */
export function pageAtOffset(count: number, topOf: (index: number) => number, offset: number): number {
  if (count <= 0) return 1
  let low = 0
  let high = count - 1
  while (low < high) {
    const mid = Math.ceil((low + high) / 2)
    if (topOf(mid) <= offset) low = mid
    else high = mid - 1
  }
  return low + 1
}

/** 高倍缩放 / 高 DPI 时限制单页像素，避免一个画布耗尽内存。 */
export function canvasPixelRatio(width: number, height: number, deviceRatio: number): number {
  return Math.min(Math.max(1, deviceRatio), 2, Math.sqrt(8_000_000 / Math.max(1, width * height)))
}
