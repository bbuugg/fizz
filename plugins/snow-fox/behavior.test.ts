/** 防止空闲动作刷屏、自动活动抢用户控制、审批打断后丢失睡眠，以及甩抛越界或无限弹跳。 */
import { describe, expect, it } from 'vitest'
import { advance, initial, phase, play } from './behavior'
import { restoreLife } from './life'
import { integrate, release } from './physics'

const life = restoreLife(null, 1)
describe('小麦的行为调度', () => {
  it('待机到期后按权重抽取，排除上次动作与冷却项', () => {
    const state = advance(initial(0), 18000, 'idle', true, life, 12, .999)
    expect(state.current?.pose).toBe('sleep')
    const ended = play(state, 'idle', 20000)
    expect(advance(ended, 240000, 'idle', true, life, 12, .999).current?.pose).toBe('dance')
    expect(advance({ ...ended, previous: 'paw' }, 40000, 'idle', true, life, 12, .999).current?.pose).toBe('dance')
    expect(advance(ended, 40000, 'idle', false, life, 12, .999)).toBe(ended)
  })
  it('普通工作不抢手动动作，审批让睡眠暂停，工作结束再恢复', () => {
    const sleeping = play(initial(0), 'sleep', 100)
    expect(advance(sleeping, 200, 'working', true, life, 12, 0)).toBe(sleeping)
    const waiting = advance(sleeping, 300, 'approval', true, life, 12, 0)
    expect(waiting.current).toBeUndefined()
    expect(advance(waiting, 400, 'idle', false, life, 12, 0).current?.duration).toBe(Infinity)
    const dance = play(initial(0), 'dance', 100, 'auto')
    expect(advance(dance, 200, 'working', true, life, 12, 0).current).toBeUndefined()
  })
  it('小睡经过三阶段，自动醒来并返回待机', () => {
    const nap = play(initial(0), 'sleep', 0, 'auto')
    expect([0, 500, 27999].map(t => phase(nap.current, t))).toEqual(['start', 'loop', 'end'])
    const waking = advance(nap, 28000, 'idle', true, life, 12, 0)
    expect(waking.current?.pose).toBe('wake')
    expect(advance(waking, 30000, 'idle', true, life, 12, 0).current).toBeUndefined()
  })
})

describe('甩抛', () => {
  const samples = [{ x: 1, y: 100, time: 0 }, { x: 55, y: 20, time: 45 }]
  const at = { x: 30, y: 20 }
  it('慢放、停顿或关闭力度保留手动位置', () => {
    expect(release(samples, 150, at, 1)).toBeNull()
    expect(release(samples, 46, at, 0)).toBeNull()
    expect(release([samples[0], { ...samples[0], x: 3, time: 45 }], 46, at, 1)).toBeNull()
    expect(release(samples, 46, at, .55)!.vx).toBeCloseTo(release(samples, 46, at, 1)!.vx * .55)
  })
  for (const rate of [15, 60, 144]) it(`${rate} fps 抛起后撞墙、落地，最终停止`, () => {
    let body = release(samples, 46, at, 1)!
    let impact = 0, bounced = false, done = false
    for (let i = 0; i < rate * 4 && !done; i++) {
      const result = integrate(body, { maxX: 150, maxY: 300 }, 1 / rate)
      body = result.body
      expect(body.x >= 0 && body.x <= 150 && body.y >= 0 && body.y <= 300).toBe(true)
      bounced ||= body.vx < 0
      impact = Math.max(impact, result.impact)
      done = result.done
    }
    expect(bounced && done && impact > .5).toBe(true)
  })
})
