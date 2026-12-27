/** 防止 SSH 首帧缺失的 CPU 读数被画成 0%，或内存曲线随 CPU 错位。 */
import { describe, expect, it } from 'vitest'
import { monitorTrend } from './monitor-trend'

describe('SSH 主机趋势', () => {
  it('保留 CPU 首帧空位，两条线共用固定百分比坐标', () => {
    const trend = monitorTrend([undefined, 50, 75], [25, 50, 50], 30)
    expect(trend.solidPath).toBe('M50.00,15.00 L100.00,8.00')
    expect(trend.dashedPath).toBe('M0.00,22.00 L50.00,15.00 L100.00,15.00')
  })
})
