/** 防止只有实时网速、没有服务端网速历史时整张图消失。 */
import { describe, expect, it } from 'vitest'
import { appendNetworkSample, networkSeries, updateNetworkReading } from './network-history'
import { monitorTrend } from '../../shared/components/monitor-trend'

const first = { at: 1000, net: { rxPerSec: 81920, txPerSec: 61440 } }
const second = { at: 4000, net: { rxPerSec: 2048, txPerSec: 4096 } }

describe('网速趋势', () => {
  it('没有历史也显示当前两条线，第二帧接上真实读数', () => {
    const history = [{ at: 1000 }, { at: 3000 }]
    const initial = appendNetworkSample([], first)
    const { solid, dashed } = networkSeries(history, initial)
    expect(solid).toEqual([81920])
    expect(dashed).toEqual([61440])
    const trend = monitorTrend(solid, dashed, 30, 'auto')
    expect(trend.solidPath).toContain('L100.00,1.00')
    expect(trend.dashedPath).toContain('L100.00,8.00')
    expect(networkSeries(history, appendNetworkSample(initial, second))).toEqual({
      solid: [81920, 2048], dashed: [61440, 4096]
    })
  })

  it('服务端有网速历史时保留中间缺测，末端和实时读数一致', () => {
    const history = [{ at: 1000, ...first.net }, { at: 2000 }, { at: 3000, ...second.net }]
    expect(networkSeries(history, appendNetworkSample([], { at: 4000, net: first.net }))).toEqual({
      solid: [81920, undefined, 2048, 81920], dashed: [61440, undefined, 4096, 61440]
    })
    expect(networkSeries(history, appendNetworkSample([], { at: 3000, net: second.net })).solid)
      .toEqual([81920, undefined, 2048])
  })

  it('进程采样先到时，系统快照的数字和曲线仍取自同一帧', () => {
    const tasks = updateNetworkReading({ data: null, samples: [] }, second)
    const metrics = updateNetworkReading({ data: null, samples: [] }, first)
    expect(tasks.samples.at(-1)?.rxPerSec).toBe(second.net.rxPerSec)
    expect(metrics.samples.at(-1)?.rxPerSec).toBe(first.net.rxPerSec)
    expect(updateNetworkReading(metrics, { ...second, at: 500 })).toBe(metrics)
  })

  it('同一采样不重复记录，过期数据不再影响当前刻度', () => {
    const samples = appendNetworkSample([], first)
    expect(appendNetworkSample(samples, first)).toBe(samples)
    expect(appendNetworkSample(samples, { ...second, at: 400000 })).toHaveLength(1)
  })
})
