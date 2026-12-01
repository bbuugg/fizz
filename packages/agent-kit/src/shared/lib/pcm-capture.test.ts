/**
 * 采集侧纯计算（降采样 / 响度）的护栏。
 *
 * 防的回归：
 * - 降采样**分段做**时接缝处多算或漏算采样点 → 听觉上是「咔」，模型侧是漏字；
 * - 用抽点代替滑动平均 → 48k→16k 混叠，语音发闷；
 * - 响度算成峰值 → 环境噪声也会被当成「在说话」，静音超时永远不触发。
 */
import { describe, expect, it } from 'vitest'
import { createBoxResampler, pcmLevel } from './pcm-capture'

describe('createBoxResampler', () => {
  it('48k → 16k：样本数约为原来的三分之一', () => {
    const resample = createBoxResampler(48_000, 16_000)
    const out = resample(new Float32Array(4800).fill(0.5))
    expect(out.length).toBeGreaterThan(1590)
    expect(out.length).toBeLessThanOrEqual(1600)
    // 直流信号降采样后仍然是同一个直流值（滑动平均不能改变电平）
    expect(out.every((value) => Math.abs(value - 0.5) < 1e-6)).toBe(true)
  })

  it('分段喂与一次喂的结果一致（接缝处不重复 / 不丢样本）', () => {
    const signal = new Float32Array(4800).map((_, index) => Math.sin(index / 10))
    const once = createBoxResampler(48_000, 16_000)(signal)

    const chunked: number[] = []
    const resample = createBoxResampler(48_000, 16_000)
    for (let offset = 0; offset < signal.length; offset += 320) {
      chunked.push(...resample(signal.subarray(offset, Math.min(signal.length, offset + 320))))
    }
    // 允许差一个采样点（小数读指针的边界），不允许整体漂移
    expect(Math.abs(chunked.length - once.length)).toBeLessThanOrEqual(1)
    for (let i = 0; i < Math.min(chunked.length, once.length); i++) {
      expect(Math.abs(chunked[i]! - once[i]!)).toBeLessThan(1e-5)
    }
  })

  it('采样率相同直接原样返回（不做无意义的拷贝）', () => {
    const input = new Float32Array([0.1, 0.2])
    expect(createBoxResampler(16_000, 16_000)(input)).toBe(input)
  })
})

describe('pcmLevel', () => {
  it('静音是 0，满幅接近 1', () => {
    expect(pcmLevel(new Float32Array(16))).toBe(0)
    expect(pcmLevel(new Float32Array(16).fill(1))).toBeCloseTo(1, 5)
  })

  it('算的是均方根而不是峰值（单个尖峰不会把整段判成「在说话」）', () => {
    const pcm = new Float32Array(100)
    pcm[0] = 1
    expect(pcmLevel(pcm)).toBeLessThan(0.15)
  })

  it('空数组是 0（避免 NaN 流进电平条 / 静音判断）', () => {
    expect(pcmLevel(new Float32Array(0))).toBe(0)
  })
})
