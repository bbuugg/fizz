/** 防回归：日志面板的「错误」虚拟分组必须聚合所有命名空间的 error 级条目，且不影响命名空间筛选与搜索。 */
import { describe, expect, it } from 'vitest'
import type { AppLogEntry } from '@fizz/contracts/agent-api'
import { filterLogEntries, LOG_ALL_SCOPE, LOG_ERRORS_SCOPE } from './log-filter'

const entry = (
  seq: number,
  scope: string,
  level: AppLogEntry['level'],
  message: string,
  detail?: string
): AppLogEntry => ({ seq, ts: seq, scope, level, message, ...(detail ? { detail } : {}) })

const entries: AppLogEntry[] = [
  entry(1, 'ssh', 'info', '已连接'),
  entry(2, 'ssh', 'error', 'SSH 连接失败', 'Channel open failure'),
  entry(3, 'git', 'error', '请求失败'),
  entry(4, 'chat', 'warn', '模型不可用')
]

describe('filterLogEntries', () => {
  it('错误分组聚合所有命名空间的 error 条目，并按最新在前排序', () => {
    expect(filterLogEntries(entries, LOG_ERRORS_SCOPE, '').map((e) => e.seq)).toEqual([3, 2])
  })

  it('全部 / 命名空间分组语义不变', () => {
    expect(filterLogEntries(entries, LOG_ALL_SCOPE, '').map((e) => e.seq)).toEqual([4, 3, 2, 1])
    expect(filterLogEntries(entries, 'ssh', '').map((e) => e.seq)).toEqual([2, 1])
  })

  it('错误分组下关键词仍同时匹配正文与 detail', () => {
    expect(filterLogEntries(entries, LOG_ERRORS_SCOPE, 'channel').map((e) => e.seq)).toEqual([2])
    expect(filterLogEntries(entries, LOG_ERRORS_SCOPE, '请求失败').map((e) => e.seq)).toEqual([3])
  })
})
