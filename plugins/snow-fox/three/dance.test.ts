// 防止舞蹈被定时器提前截断，或减少动态效果时仍整圈旋转、腾空。
import { describe, expect, it } from 'vitest'
import { DANCE_BPM, poseTimes } from '../pose'
import { danceFrame } from './dance'

const frame = (beat: number, reduced = false) => danceFrame(beat * 60 / DANCE_BPM, reduced)

describe('小麦舞蹈', () => {
  it('32 拍内左右提膝、转一圈、跳起落地后定格', () => {
    expect(poseTimes.dance * DANCE_BPM / 60000).toBe(32)
    expect(frame(8).kneeL).toBeGreaterThan(1)
    expect(frame(12).kneeR).toBeGreaterThan(1)
    expect(frame(23).rootRotY).toBeCloseTo(2 * Math.PI)
    expect(frame(29.5).rootY).toBeGreaterThan(.1)
    expect(frame(30).rootY).toBe(0)
    expect(frame(32)).toEqual(frame(31))
  })

  it('减少动态效果时不转圈、不跳跃', () => {
    for (let beat = 0; beat <= 32; beat += .125) {
      const pose = frame(beat, true)
      expect(Math.abs(pose.rootRotY)).toBeLessThan(.15)
      expect(pose.rootY).toBe(0)
    }
  })
})
