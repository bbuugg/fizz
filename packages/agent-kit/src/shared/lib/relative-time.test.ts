/**
 * 防回归：会话列表刚建出来 / 刚发完消息时会算出「0 秒前」。
 *
 * 不足 1 秒必须说「刚刚」（key 在 i18n 的 agent 字典里，这里用假 translate 只验分支）。
 * 侧栏的会话行与定时任务的「上次触发」共用这一份。
 */
import { describe, expect, it } from 'vitest'
import { relativeTime } from './relative-time'

/** 假 translate：把变量值拼进 key，便于断言走的是哪一支 */
const translate = (key: string, vars?: Record<string, string | number>): string =>
  vars?.n === undefined ? key : `${key}#${vars.n}`

describe('relativeTime', () => {
  it('不足 1 秒说「刚刚」，不说 0 秒前', () => {
    expect(relativeTime(1_000, 1_000, translate)).toBe('刚刚')
    expect(relativeTime(1_000, 1_500, translate)).toBe('刚刚')
    // 时钟回拨（from 在未来）同样落到「刚刚」，不出现负数
    expect(relativeTime(2_000, 1_000, translate)).toBe('刚刚')
  })

  it('1 秒起照旧按秒 / 分钟 / 小时 / 天走', () => {
    expect(relativeTime(0, 5_000, translate)).toBe('{n} 秒前#5')
    expect(relativeTime(0, 90_000, translate)).toBe('{n} 分钟前#1')
    expect(relativeTime(0, 3 * 3_600_000, translate)).toBe('{n} 小时前#3')
    expect(relativeTime(0, 2 * 86_400_000, translate)).toBe('{n} 天前#2')
  })
})
