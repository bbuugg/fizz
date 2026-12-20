/** 防回归：截图增删后索引有效，前后导航可循环，对比始终选中两张不同的图。 */
import { describe, expect, it } from 'vitest'
import { galleryComparisonIndex, galleryIndex, stepGalleryIndex } from './browser-gallery-state'

describe('截图轮播索引', () => {
  it('删除末张后落在仍存在的截图上，空列表不会产生负数', () => {
    expect(galleryIndex(3, 3)).toBe(2)
    expect(galleryIndex(1, 0)).toBe(0)
    expect(galleryIndex(-1, 3)).toBe(0)
  })

  it('前后导航在首尾循环，单张和空列表保持原位', () => {
    expect(stepGalleryIndex(0, -1, 4)).toBe(3)
    expect(stepGalleryIndex(3, 1, 4)).toBe(0)
    expect(stepGalleryIndex(1, 1, 4)).toBe(2)
    expect(stepGalleryIndex(0, 1, 1)).toBe(0)
    expect(stepGalleryIndex(0, -1, 0)).toBe(0)
  })

  it('切主图撞上对比图时自动选择另一张，增删后对比索引仍合法', () => {
    expect(galleryComparisonIndex(1, 1, 3)).toBe(2)
    expect(galleryComparisonIndex(2, 2, 3)).toBe(0)
    expect(galleryComparisonIndex(0, 7, 3)).toBe(2)
    expect(galleryComparisonIndex(0, 1, 1)).toBe(0)
  })
})
