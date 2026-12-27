/** 防止图片加载点阵再按固定正方形绘制，越过横图、竖图或窄网格的预览边界。 */
import { describe, expect, it } from 'vitest'
import { imageLoadingLayout } from './image-loading-layout'

describe('imageLoadingLayout', () => {
  it('横图按预览框宽高分配点阵，不保留正方形画布', () => {
    const layout = imageLoadingLayout(256, 144)
    expect(layout.width).toBe(256)
    expect(layout.height).toBe(144)
    expect(layout.columns).toBeGreaterThan(layout.rows)
    expect(layout.offsetX).toBeGreaterThan(0)
    expect(layout.offsetX + (layout.columns - 1) * layout.spacing).toBeLessThan(layout.width)
    expect(layout.offsetY + (layout.rows - 1) * layout.spacing).toBeLessThan(layout.height)
  })

  it('竖图按高度扩展行数，点阵在框内居中', () => {
    const layout = imageLoadingLayout(80, 240)
    expect(layout.rows).toBeGreaterThan(layout.columns)
    expect(layout.offsetX * 2 + (layout.columns - 1) * layout.spacing).toBe(layout.width)
    expect(layout.offsetY * 2 + (layout.rows - 1) * layout.spacing).toBe(layout.height)
  })

  it('很小的预览框也至少保留一个居中的点', () => {
    expect(imageLoadingLayout(4, 2)).toMatchObject({ columns: 1, rows: 1, offsetX: 2, offsetY: 1 })
  })

  it('初始不可见或无效尺寸回落到最小画布，不产生无效坐标', () => {
    expect(imageLoadingLayout(0, Number.NaN)).toMatchObject({ width: 1, height: 1, columns: 1, rows: 1 })
  })
})
