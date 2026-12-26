/** 防止动画回归：更新鱼种不重置已有轨迹，鱼不越界，抢食只结算一次。 */
import { describe, expect, it, vi } from 'vitest'
import { swim, syncSchool } from './school'

describe('鱼群运动', () => {
  it('关闭动画后投喂和审批不再移动鱼群或积压饲料', () => {
    const school = syncSchool([], [2], 400, 200)
    const before = structuredClone(school)
    const food = [{ x: 180, y: 20, age: 0 }]
    swim(school, food, null, 'approval', false, 400, 200, .04, 1, false, vi.fn())
    expect(school).toEqual(before)
    expect(food).toHaveLength(0)
  })
  it('调整种群保留已有鱼的运动状态', () => {
    const school = syncSchool([], [1, 2], 400, 200)
    const next = syncSchool(school, [2, 1], 400, 200)
    expect(next[0]).toBe(school[0])
    expect(next[2]).toBe(school[1])
  })
  it('争抢同一份饲料只能由一条鱼吃掉', () => {
    const school = syncSchool([], [3], 400, 200)
    const eat = vi.fn(), food = [{ x: 120, y: 100, age: 0 }]
    school.forEach(f => { f.x = 120; f.y = 100 })
    swim(school, food, null, 'idle', false, 400, 200, .016, 0, true, eat)
    expect(eat).toHaveBeenCalledOnce()
    expect(food).toHaveLength(0)
  })
  it('迷你缸内全品种追逐鼠标不越界，减少动画时停止游动', () => {
    const school = syncSchool([], [2, 2, 4, 2, 2, 2, 2, 2], 210, 140)
    for (let i = 0; i < 250; i++) {
      swim(school, [], { x: 0, y: 0 }, 'working', false, 210, 140, .04, i / 25, true, vi.fn())
      expect(school.every(f => f.x >= 0 && f.y >= 0 && f.x <= 210 && f.y <= 140 && Math.abs(f.face) <= 1)).toBe(true)
    }
    const before = school.map(f => f.x)
    swim(school, [], null, 'idle', true, 210, 140, .05, 11, false, vi.fn())
    expect(school.map(f => f.x)).toEqual(before)
  })
})
