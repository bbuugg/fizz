/** 防回归：不同鱼种不能又变回相同的匀速直线游动，互动和静态模式优先于自主动作。 */
import { describe, expect, it, vi } from 'vitest'
import { wander } from './behavior'
import { swim, syncSchool } from './school'

const makeSchool = () => syncSchool([], [1, 1, 3, 1, 1, 1, 1, 1], 650, 360)

describe('鱼群行为', () => {
  it('同样的随机输入产生各鱼种的特色路线', () => {
    const school = makeSchool()
    for (const f of school) wander(f, school[2], 650, 360, 1, 1, () => 0)
    expect(school.map(f => f.move)).toEqual([
      'circle', 'sweep', 'shoal', 'shoal', 'shoal', 'rise', 'graze', 'hover', 'dart', 'sweep'
    ])
  })
  it('短冲到期后收尾滑行，不连续抽到冲刺', () => {
    const f = makeSchool()[8]
    const burst = wander(f, undefined, 650, 360, 1, 1, () => 0)
    const glide = wander(f, undefined, 650, 360, 1, f.until, () => 0)
    expect(f.move).toBe('glide')
    expect(glide.power).toBeLessThan(burst.power / 3)
    expect(glide.speed).toBeLessThan(burst.speed)
  })
  it('锦鲤觅食时俯身啄食，审批时收起姿态', () => {
    const koi = makeSchool()[6]
    wander(koi, undefined, 650, 360, 1, 1, () => 0)
    const time = 1 + (koi.until - 1) / 12
    expect(wander(koi, undefined, 650, 360, 1, time).tilt).toBeLessThan(-.5)
    koi.tilt = -.5
    swim([koi], [], null, 'approval', false, 650, 360, .05, time, true, vi.fn())
    expect(koi.tilt).toBeGreaterThan(-.5)
  })
  it('红绿灯鱼跟随领鱼，保持侧后方间距', () => {
    const [leader, follower] = makeSchool().slice(2)
    leader.x = 300; leader.face = 1
    const first = wander(follower, leader, 650, 360, 1, 1, () => 0)
    expect(first.target.x).toBeLessThan(leader.x)
    leader.x += 40
    const next = wander(follower, leader, 650, 360, 1, 1.1)
    expect(next.target.x - first.target.x).toBeCloseTo(40)
  })
  it('同种鱼节奏独立，暂停时行为计时和胸鳍一起冻结', () => {
    const fish = makeSchool().slice(2, 4)
    fish.forEach((f, i) => { f.tempo = .85 + .3*i; f.fin = 0; f.until = 5 })
    swim(fish, [], null, 'idle', false, 650, 360, .04, 1, true, vi.fn())
    expect(fish[0].fin).toBeLessThan(fish[1].fin)
    const before = structuredClone(fish)
    swim(fish, [], null, 'idle', false, 650, 360, .04, 8, false, vi.fn())
    expect(fish).toEqual(before)
  })
})
