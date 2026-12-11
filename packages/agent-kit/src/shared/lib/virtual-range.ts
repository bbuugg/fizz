/** 可视列表的纯计算：超大清单只实例化视口与前后缓冲。 */
export function virtualRange(count: number, rowHeight: number, top: number, height: number, overscan = 5) {
  const size = Math.max(1, rowHeight)
  // 筛选使列表缩短时浏览器尚未钳制 scrollTop，也要留样本供下一帧测量。
  const offset = Math.min(Math.max(0, top), Math.max(0, count * size - height))
  const start = Math.max(0, Math.floor(offset / size) - overscan)
  const end = Math.min(count, Math.max(start, Math.ceil((offset + height) / size) + overscan))
  return { start, end, before: start * size, after: (count - end) * size }
}
