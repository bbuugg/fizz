/** 截图导航与标注共享的索引规则；不把轮播手势挂到标注画布。 */
export function galleryIndex(index: number, count: number): number {
  return Math.max(0, Math.min(index, count - 1))
}

export function stepGalleryIndex(index: number, step: number, count: number): number {
  if (!count) return 0
  return (galleryIndex(index, count) + step + count) % count
}

export function galleryComparisonIndex(index: number, before: number, count: number): number {
  const selected = galleryIndex(before, count)
  return count > 1 && selected === index ? stepGalleryIndex(index, 1, count) : selected
}
