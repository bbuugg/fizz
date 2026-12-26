/**
 * 防回归：前端兜底不能把瞬时 `used: 0` 画成 0% 圆环，也不能跨会话沿用旧值。
 */
import { describe, expect, it } from 'vitest'
import { isUsableAcpContextUsage, pickAcpContextUsage } from './acp-context-usage'

describe('acp-context-usage', () => {
  it('只接受正的 used / size', () => {
    expect(isUsableAcpContextUsage({ used: 0, size: 200_000 })).toBe(false)
    expect(isUsableAcpContextUsage({ used: 100, size: 0 })).toBe(false)
    expect(isUsableAcpContextUsage(null)).toBe(false)
    expect(isUsableAcpContextUsage({ used: 100, size: 200_000 })).toBe(true)
  })

  it('瞬时 0 沿用上一份有效值', () => {
    expect(pickAcpContextUsage({ used: 0, size: 200_000 }, { used: 120_000, size: 200_000 })).toEqual({
      used: 120_000,
      size: 200_000,
    })
  })

  it('没有有效旧值时返回 null（不画空环）', () => {
    expect(pickAcpContextUsage({ used: 0, size: 200_000 }, null)).toBeNull()
    expect(pickAcpContextUsage(null, { used: 0, size: 200_000 })).toBeNull()
  })

  it('新的有效值优先', () => {
    expect(pickAcpContextUsage({ used: 130_000, size: 200_000 }, { used: 120_000, size: 200_000 })).toEqual({
      used: 130_000,
      size: 200_000,
    })
  })
})
