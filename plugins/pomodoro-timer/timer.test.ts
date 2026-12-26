/** 防回归：后台降频、暂停与关闭窗口不能丢计时或重复奖励，手动跳过不算完成。 */
import { expect, it } from 'vitest'
import { advance, durations, initial, left, restore } from './timer'

it('暂停保留毫秒，恢复后按真实时间结算一次', () => {
  const running = advance(initial, 100, 'toggle')
  const paused = advance(running, 1601, 'toggle')
  expect(left(paused, 9999999)).toBe(durations.focus - 1501)
  const resumed = advance(paused, 5000, 'toggle')
  const done = advance(resumed, 5000 + durations.focus - 1501, 'tick')
  expect(done).toMatchObject({ phase: 'short', completed: 1, deadline: null, finished: true })
  expect(advance(done, 99999999, 'tick')).toBe(done)
})
it('每四次完整专注才长休息，休息结束后回到专注', () => {
  const fourth = advance({ ...initial, completed: 3 }, 0, 'toggle')
  expect(advance(fourth, 1, 'skip')).toMatchObject({ phase: 'short', completed: 3 })
  const rest = restore(JSON.stringify(fourth), 99999999)
  expect(rest).toMatchObject({ phase: 'long', remaining: 900000, completed: 4 })
  const next = advance(advance(rest, 0, 'toggle'), 900000, 'tick')
  expect(next).toMatchObject({ phase: 'focus', completed: 4, remaining: 1500000 })
})
it('重置保留音效偏好和已完成次数；坏存档回落', () => {
  const muted = advance({ ...initial, completed: 2 }, 1, 'sound')
  expect(advance(advance(muted, 10, 'toggle'), 20, 'reset')).toEqual(muted)
  expect(restore('{', 10)).toEqual(initial)
  expect(restore(JSON.stringify({ ...muted, remaining: -1 }), 20)).toEqual(initial)
})
