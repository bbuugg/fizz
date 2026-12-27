/** 防止网速被百分比上限截平、上下行各自缩放或采样中断被误画为零流量。 */
import { describe, expect, it } from 'vitest'
import { monitorTrend } from './monitor-trend'

describe('monitorTrend', () => {
  it('CPU 和内存固定按 0–100% 画，未满载时不放大', () => {
    const trend = monitorTrend([0, 50, 75], [], 30, 'percent')
    expect(trend.solidPath).toBe('M0.00,29.00 L50.00,15.00 L100.00,8.00')
    expect(trend.dashedPath).toBe('')
  })

  it('上下行共用较大方向的峰值，按实际速率比例画线', () => {
    const trend = monitorTrend([1024, 2048], [4096, 0], 30, 'auto')
    expect(trend.solidPath).toBe('M0.00,22.00 L100.00,15.00')
    expect(trend.dashedPath).toBe('M0.00,1.00 L100.00,29.00')
  })

  it('只有实时速率时也显示两条短线，不会只有 SVG 移动指令', () => {
    const trend = monitorTrend([81920], [61440], 30, 'auto')
    expect(trend.solidPath).toContain('L100.00,1.00')
    expect(trend.dashedPath).toContain('L100.00,8.00')
  })

  it('双向空闲时画在底部，避免除以零', () => {
    const trend = monitorTrend([0, 0], [0, 0], 30, 'auto')
    expect(trend.solidPath).toBe('M0.00,29.00 L100.00,29.00')
    expect(trend.dashedPath).toBe(trend.solidPath)
  })

  it('缺失样本保留时间位置并断线', () => {
    const values = [undefined, 100, 0, undefined, 0, 100]
    const trend = monitorTrend(values, [], 30, 'auto')
    expect(trend.solidPath).toBe('M20.00,1.00 L40.00,29.00 M80.00,29.00 L100.00,1.00')
  })
})
