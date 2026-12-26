/** 防止连续阅读页码边界错误，以及高 DPI / 大页面造成无界画布分配。 */
import { describe, expect, it } from 'vitest'
import { canvasPixelRatio, pageAtOffset } from './page-layout'

describe('continuous PDF page layout', () => {
  it('locates pages with mixed heights, gaps and out-of-range offsets', () => {
    const tops = [12, 824, 1248, 2200]
    for (const [offset, expected] of [[0, 1], [823, 1], [824, 2], [1300, 3], [9999, 4]]) {
      expect(pageAtOffset(tops.length, (i) => tops[i], offset)).toBe(expected)
    }
    expect(pageAtOffset(0, () => 0, 100)).toBe(1)
  })
  it('finds a page in a long document without scanning every placeholder', () => {
    let reads = 0
    expect(pageAtOffset(100_000, (i) => { reads++; return i * 800 }, 72000000)).toBe(90001)
    expect(reads).toBeLessThan(20)
  })
  it('bounds canvas allocation while retaining CSS page size', () => {
    expect(canvasPixelRatio(600, 800, 1)).toBe(1)
    expect(canvasPixelRatio(600, 800, 3)).toBe(2)
    const ratio = canvasPixelRatio(4000, 6000, 3)
    expect(4000 * 6000 * ratio ** 2).toBeLessThanOrEqual(8_000_001)
  })
})
