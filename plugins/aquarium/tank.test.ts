/** 防回归：多窗口同时投喂/兑奖不能覆盖存档；AI 完成与专注奖励不能重复记账。 */
import { describe, expect, it, vi } from 'vitest'
import { register } from './index'
import { applyAction, capacity, initial, population, refillMs, type Change, type Command } from './tank'
import { lighting } from './reef'

const now = new Date(2026, 4, 8, 12).getTime()
const visit = () => applyAction(initial(), { type: 'visit' }, now).state
const feed = { type: 'feed', x: .48, y: .25 } as const

describe('水族馆养成', () => {
  it('自然日只签到一次，连续 3 天、7 天赠鱼，断签不没收', () => {
    let state = visit()
    expect(applyAction(state, { type: 'visit' }, now + 500).state).toEqual(state)
    for (let i = 1; i <= 6; i++) {
      state = applyAction(state, { type: 'visit' }, now + i * 86400000).state
      expect(state.owned[5]).toBe(i >= 2)
      expect(state.owned[7]).toBe(i >= 6)
    }
    const next = applyAction(state, { type: 'visit' }, now + 10 * 86400000).state
    expect(next.streak).toBe(1)
    expect(next.owned[7]).toBe(true)
  })
  it('拒绝无效投喂，离线补给保留不足十分钟的余量并封顶', () => {
    const s = { ...visit(), food: 0 }
    expect(applyAction(s, feed, now).result).toBe('food')
    expect(applyAction(s, { ...feed, x: NaN }, now).result).toBe('invalid')
    const next = applyAction(s, feed, now + refillMs * 1.5).state
    expect(next.food).toBe(0)
    expect(next.refill).toBe(now + refillMs)
    expect(applyAction(next, { type: 'visit' }, now + refillMs * 200).state.food).toBe(30)
  })
  it('解锁只扣一次，移出后可放回；保留最后一条并限制鱼群数量', () => {
    const s = visit()
    expect(applyAction(s, { type: 'fish', index: 7 }, now).result).toBe('locked')
    const bought = applyAction(s, { type: 'fish', index: 3 }, now).state
    const removed = applyAction(bought, { type: 'remove', index: 3 }, now).state
    expect(applyAction(removed, { type: 'fish', index: 3 }, now).state).toEqual(bought)
    expect(bought.shells).toBe(s.shells - 6)
    expect(applyAction(bought, { type: 'fish', index: 4 }, now).result).toBe('funds')
    expect(applyAction({ ...s, residents: [1] }, { type: 'remove', index: 0 }, now).result).toBe('last')
    let next = s
    for (let i = 0; i < 30; i++) next = applyAction(next, { type: 'fish', index: 0 }, now).state
    expect(population(next)).toBe(capacity)
    expect(applyAction(next, { type: 'fish', index: 0 }, now).result).toBe('full')
  })
  it('每日目标只领一次，全部完成赠送沉船，隔天重置进度', () => {
    let s = visit()
    for (let i = 0; i < 3; i++) s = applyAction(s, feed, now).state
    s = applyAction(s, { type: 'task', id: 'a' }, now).state
    s = applyAction(s, { type: 'focus', id: 'b' }, now).state
    const before = s.shells
    for (const index of [1, 0, 1, 2]) s = applyAction(s, { type: 'claim', index }, now).state
    expect(s.shells).toBe(before + 12)
    expect(s.furniture[1]).toBe(true)
    expect(applyAction(s, { type: 'decor', index: 1 }, now).state.shells).toBe(s.shells)
    expect(applyAction(s, { type: 'visit' }, now + 86400000).state.daily).toEqual([0, 0, 0])
  })
  it('自动光照与手选主题分开', () => {
    expect([0, 7, 12, 18, 23].map(h => lighting(3, h))).toEqual([2, 1, 0, 1, 2])
    expect(lighting(1, 12)).toBe(1)
  })
})

function runtime(raw: string | null = null) {
  const emit = vi.fn(), writeJson = vi.fn(async () => {})
  let call!: (cmd: Command) => Promise<Change>
  let finished!: (e: { requestId: string; finishReason: string }) => void
  register({
    inject: vi.fn(), hooks: { on(_, fn) { finished = fn } },
    storage: { readText: async () => raw, writeJson }, stream: { emit },
    rpc: { handle(_, fn) { call = fn } }, logger: { warn: vi.fn() }
  })
  return { call, finished, emit, writeJson }
}
describe('共享存档与事件', () => {
  it('旧存档补齐透明偏好，重启后仍能去重，不覆盖明确关闭的偏好', async () => {
    for (const glass of [undefined, false]) {
      const state = { ...applyAction(visit(), { type: 'focus', id: 'f' }, now).state, glass }
      const { call } = runtime(JSON.stringify({ state, recent: ['focus:f'] }))
      const replay = await call({ type: 'focus', id: 'f' })
      expect(replay.state).toMatchObject({ glass: glass ?? true, minutes: 25 })
    }
  })
  it('多个视图并发操作不丢进度，重复专注事件只奖励一次', async () => {
    const { call } = runtime()
    const focus = { type: 'focus', id: 'unique' } as const
    const [, , , change] = await Promise.all([call(feed), call(focus), call(feed), call(focus)])
    expect(change.state).toMatchObject({ food: 10, minutes: 25, fed: 2, revision: 3 })
    expect(change.effect).toBeUndefined()
  })
  it('成功只奖励一次，出错喷墨，中止无奖励，不向前端传递请求 id', async () => {
    const { finished, emit, call } = runtime()
    for (const finishReason of ['done', 'done', 'error', 'aborted']) finished({ requestId: 'private-id', finishReason })
    expect((await call({ type: 'visit' })).state.tasks).toBe(1)
    expect(emit).toHaveBeenCalledWith('ink', {})
    expect(emit).toHaveBeenCalledWith('reef', expect.objectContaining({ effect: 'task' }))
    expect(JSON.stringify(emit.mock.calls)).not.toContain('private-id')
    await expect(call({ type: 'task' } as unknown as Command)).rejects.toThrow()
  })
  it('落盘失败不广播、不污染内存，下一次可重试', async () => {
    const { call, writeJson, emit } = runtime()
    writeJson.mockRejectedValueOnce(new Error('disk'))
    await expect(call(feed)).rejects.toThrow('disk')
    expect(emit).not.toHaveBeenCalled()
    expect((await call(feed)).state.fed).toBe(1)
  })
})
