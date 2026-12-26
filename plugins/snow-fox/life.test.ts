/** 防止小麦的饥饿值不随时间上涨、离线扣好感、存档损坏读出非法值，以及移动越界/追不上目标。 */
import { describe, expect, it } from 'vitest'
import { care, restoreLife, stepToward, type Life } from './life'

const interval = 12 * 60_000
const base: Life = { affection: 20, hunger: 25, updated: 1_000_000, outfit: 'mint', wander: true, chase: true }

describe('小麦的生活数值', () => {
  it('离线按时间片涨饥饿值，不惩罚好感度，并保留不足一片的时间', () => {
    const now = base.updated + interval * 3 + 5000
    const next = restoreLife(base, now)
    expect(next.hunger).toBe(28)
    expect(next.affection).toBe(20)
    expect(next.updated).toBe(base.updated + interval * 3)
    // 同一个时刻重复读取不能重复结算
    expect(restoreLife(next, now).hunger).toBe(28)
  })

  it('饥饿值封顶 100，未来时间戳不倒退', () => {
    expect(restoreLife({ ...base, hunger: 99 }, base.updated + interval * 5).hunger).toBe(100)
    const future = restoreLife({ ...base, updated: base.updated + interval }, base.updated)
    expect(future.updated).toBe(base.updated)
    expect(future.hunger).toBe(25)
  })

  it('损坏或缺失的存档回到默认值，并保留关闭的开关', () => {
    const now = 5000
    expect(
      restoreLife(
        { affection: Number.NaN, hunger: 'x' as never, outfit: 'ghost' as never, updated: Number.POSITIVE_INFINITY },
        now
      )
    ).toEqual({ affection: 20, hunger: 25, updated: now, outfit: 'mint', wander: true, chase: true })
    expect(restoreLife(null, now)).toEqual({ affection: 20, hunger: 25, updated: now, outfit: 'mint', wander: true, chase: true })
    expect(restoreLife({ ...base, updated: now, wander: false, chase: false }, now)).toMatchObject({ wander: false, chase: false })
  })

  it('喂食只在真的饿了时加好感并扣饥饿值，数值不越界', () => {
    expect(care(base, 'eat')).toMatchObject({ affection: 24, hunger: 0 })
    expect(care({ ...base, hunger: 0 }, 'eat')).toMatchObject({ affection: 20, hunger: 0 })
    expect(care({ ...base, hunger: 10 }, 'eat')).toMatchObject({ affection: 24, hunger: 0 })
    expect(care({ ...base, affection: 100, hunger: 99 }, 'ball')).toMatchObject({ affection: 100, hunger: 100 })
    expect(care(base, 'paw')).toMatchObject({ affection: 22, hunger: 25 })
    expect(care(base, 'dance')).toMatchObject({ affection: 22, hunger: 27 })
    expect(care(base, 'pet')).toMatchObject({ affection: 21, hunger: 25 })
    expect(care(base, 'wake')).toEqual(base)
  })
})

describe('小麦的移动', () => {
  it('到停靠距离就不再移动', () => {
    expect(stepToward({ x: 0, y: 0 }, { x: 5, y: 0 }, 4, 12)).toBeNull()
    expect(stepToward({ x: 0, y: 0 }, { x: 0, y: 0 }, 4, 1)).toBeNull()
  })

  it('单帧最多走指定距离，且停在停靠距离之外', () => {
    expect(stepToward({ x: 0, y: 0 }, { x: 100, y: 0 }, 10, 12)).toEqual({ x: 10, y: 0 })
    const near = stepToward({ x: 0, y: 0 }, { x: 100, y: 0 }, 500, 12)
    expect(near).toEqual({ x: 88, y: 0 })
    const diagonal = stepToward({ x: 0, y: 0 }, { x: 3, y: 4 }, 2, 0)!
    expect(diagonal.x).toBeCloseTo(1.2)
    expect(diagonal.y).toBeCloseTo(1.6)
  })
})
