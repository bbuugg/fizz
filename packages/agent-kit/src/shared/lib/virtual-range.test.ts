/** 防止会话清单挂载量无界、滚动越界或占位高度算错。 */
import { describe, expect, it } from 'vitest'
import { virtualRange } from './virtual-range'
describe('virtualRange', () => {
  it('十万条清单仍只挂载视口与缓冲', () => {
    const range = virtualRange(100_000, 76, 76_000, 760)
    expect(range.end - range.start).toBe(20)
    expect(range.before + range.after + (range.end - range.start) * 76).toBe(7_600_000)
  })
  it('空清单与滚动越界安全', () => {
    expect(virtualRange(0, 32, 500, 500)).toEqual({ start: 0, end: 0, before: 0, after: 0 })
    expect(virtualRange(10, 32, 9999, 500).end).toBe(10)
    expect(virtualRange(10, 32, 9999, 500).start).toBeLessThan(10)
    expect(virtualRange(10, 32, -50, 100).start).toBe(0)
  })
})
