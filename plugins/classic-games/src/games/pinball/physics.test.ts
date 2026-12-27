// 防止低帧率弹球穿墙、反向重复计分以及挡板无法将球弹起。
import { describe, expect, it } from 'vitest'
import { hitBumper, integrate, reflectSegment } from './physics'

describe('native pinball physics', () => {
  it('向墙移动的球反弹并移出墙面', () => {
    const ball = { x: 12, y: 100, vx: -80, vy: 0 }
    expect(reflectSegment(ball, { x: 10, y: 20 }, { x: 10, y: 200 })).toBe(true)
    expect(ball.x).toBe(17)
    expect(ball.vx).toBeGreaterThan(0)
  })
  it('已离开碰撞面的球不再次获得反弹和分数', () => {
    const ball = { x: 12, y: 100, vx: 80, vy: 0 }
    expect(reflectSegment(ball, { x: 10, y: 20 }, { x: 10, y: 200 })).toBe(false)
    expect(ball.vx).toBe(80)
  })
  it('主动挡板能向上击球', () => {
    const ball = { x: 50, y: 97, vx: 0, vy: 100 }
    expect(reflectSegment(ball, { x: 10, y: 100 }, { x: 90, y: 100 }, 420)).toBe(true)
    expect(ball.vy).toBeLessThanOrEqual(-420)
  })
  it('碰撞柱将来球弹开，离开后不重复计分', () => {
    const ball = { x: 50, y: 76, vx: 0, vy: 100 }
    expect(hitBumper(ball, { x: 50, y: 100, radius: 20 })).toBe(true)
    expect(ball.vy).toBe(-310)
    expect(hitBumper(ball, { x: 50, y: 100, radius: 20 })).toBe(false)
  })
  it('积分限制超高速度，重力继续向下生效', () => {
    const ball = { x: 50, y: 100, vx: 1000, vy: 0 }
    integrate(ball, 1 / 240)
    expect(Math.hypot(ball.vx, ball.vy)).toBeCloseTo(600)
    expect(ball.vy).toBeGreaterThan(0)
    expect(ball.x - 50).toBeLessThanOrEqual(2.5)
  })
})
