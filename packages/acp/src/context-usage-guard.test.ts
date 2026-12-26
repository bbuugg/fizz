/**
 * 防回归：Claude ACP 轮中会发瞬时 `used: 0` / 骤降占位帧，不能让圆环跟着闪成 0；
 * 但真实的 compact 下降（连续两帧偏低）和窗口变化仍要放行。
 */
import { describe, expect, it } from 'vitest'
import { AcpContextUsageGuard } from './context-usage-guard'
import { toAcpStreamEvent } from './acp'

describe('AcpContextUsageGuard', () => {
  it('丢弃 0 / 非法值', () => {
    const guard = new AcpContextUsageGuard()
    expect(guard.accept({ used: 0, size: 200_000 })).toBe(false)
    expect(guard.accept({ used: -1, size: 200_000 })).toBe(false)
    expect(guard.accept({ used: 100, size: 0 })).toBe(false)
    expect(guard.accept({ used: Number.NaN, size: 200_000 })).toBe(false)
  })

  it('正常递增放行，瞬时 0 被丢弃', () => {
    const guard = new AcpContextUsageGuard()
    expect(guard.accept({ used: 120_000, size: 200_000 })).toBe(true)
    expect(guard.accept({ used: 0, size: 200_000 })).toBe(false)
    expect(guard.accept({ used: 125_000, size: 200_000 })).toBe(true)
  })

  it('同一窗口骤降到 5% 以下先压住，回升则丢弃可疑帧', () => {
    const guard = new AcpContextUsageGuard()
    expect(guard.accept({ used: 100_000, size: 200_000 })).toBe(true)
    expect(guard.accept({ used: 1_000, size: 200_000 })).toBe(false)
    expect(guard.accept({ used: 101_000, size: 200_000 })).toBe(true)
    // 回升后继续正常
    expect(guard.accept({ used: 105_000, size: 200_000 })).toBe(true)
  })

  it('连续两帧显著偏低视为真实下降（如 compact）', () => {
    const guard = new AcpContextUsageGuard()
    expect(guard.accept({ used: 200_000, size: 200_000 })).toBe(true)
    expect(guard.accept({ used: 8_000, size: 200_000 })).toBe(false)
    expect(guard.accept({ used: 8_500, size: 200_000 })).toBe(true)
    expect(guard.accept({ used: 9_000, size: 200_000 })).toBe(true)
  })

  it('窗口大小变化直接接受（切换模型 / 新会话）', () => {
    const guard = new AcpContextUsageGuard()
    expect(guard.accept({ used: 150_000, size: 200_000 })).toBe(true)
    expect(guard.accept({ used: 5_000, size: 1_000_000 })).toBe(true)
  })

  it('reset 后重新建立基线', () => {
    const guard = new AcpContextUsageGuard()
    expect(guard.accept({ used: 100_000, size: 200_000 })).toBe(true)
    guard.reset()
    expect(guard.accept({ used: 5_000, size: 200_000 })).toBe(true)
  })
})

describe('toAcpStreamEvent usage_update', () => {
  it('used <= 0 不产出 context-usage 事件', () => {
    expect(
      toAcpStreamEvent({ sessionUpdate: 'usage_update', used: 0, size: 200_000 }),
    ).toEqual([])
    expect(
      toAcpStreamEvent({ sessionUpdate: 'usage_update', used: 12_000, size: 200_000 }),
    ).toEqual([{ type: 'context-usage', used: 12_000, size: 200_000 }])
  })
})
