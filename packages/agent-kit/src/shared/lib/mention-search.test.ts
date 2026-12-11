/**
 * `@` 文件搜索的客户端节流 / 缓存的单测。
 *
 * 防的回归：
 * - 缓存没命中 → 退格回到上一个词又打一次接口；
 * - 节流没生效 → 连着敲时请求挤在一起，服务端排队、结果倒着跳；
 * - 换工作区没清缓存 → 旧工作区的路径被当成新工作区的命中。
 *
 * 时间与等待全部注入，测试里不真的 sleep。
 */
import { describe, expect, it } from 'vitest'
import { createMentionSearcher } from './mention-search'

/** 每次都成功的假接口，顺手记录调用顺序 */
function recorder() {
  const calls: string[] = []
  return {
    calls,
    search: async (query: string) => {
      calls.push(query)
      return { entries: [{ path: `${query}.ts`, name: `${query}.ts`, kind: 'file' as const }] }
    }
  }
}

describe('createMentionSearcher', () => {
  it('同一个查询只打一次接口', async () => {
    const api = recorder()
    const searcher = createMentionSearcher({ search: api.search, minIntervalMs: 0 })
    await searcher.search('event')
    await searcher.search('event')
    expect(api.calls).toEqual(['event'])
  })

  it('大小写与首尾空白算同一条查询', async () => {
    const api = recorder()
    const searcher = createMentionSearcher({ search: api.search, minIntervalMs: 0 })
    await searcher.search('Event')
    await searcher.search('  event ')
    expect(api.calls).toEqual(['Event'])
  })

  it('同一条查询并发时只发一次', async () => {
    const api = recorder()
    const searcher = createMentionSearcher({ search: api.search, minIntervalMs: 0 })
    await Promise.all([searcher.search('a'), searcher.search('a'), searcher.search('a')])
    expect(api.calls).toEqual(['a'])
  })

  it('两次真实请求之间拉开最小间隔（节流）', async () => {
    const api = recorder()
    let clock = 0
    const waits: number[] = []
    const searcher = createMentionSearcher({
      search: api.search,
      minIntervalMs: 200,
      now: () => clock,
      wait: async (ms) => {
        waits.push(ms)
        clock += ms
      }
    })
    await searcher.search('a')
    await searcher.search('b')
    // 第一次不等待，第二次补足 200ms
    expect(waits).toEqual([200])
    expect(api.calls).toEqual(['a', 'b'])
  })

  it('离上次请求够久就不再等', async () => {
    const api = recorder()
    let clock = 0
    const waits: number[] = []
    const searcher = createMentionSearcher({
      search: api.search,
      minIntervalMs: 200,
      now: () => clock,
      wait: async (ms) => {
        waits.push(ms)
        clock += ms
      }
    })
    await searcher.search('a')
    clock += 500
    await searcher.search('b')
    expect(waits).toEqual([])
  })

  it('缓存到上限后淘汰最久未用的查询', async () => {
    const api = recorder()
    const searcher = createMentionSearcher({ search: api.search, minIntervalMs: 0, cacheLimit: 2 })
    await searcher.search('a')
    await searcher.search('b')
    await searcher.search('a') // 命中：a 变成最近使用
    await searcher.search('c') // 挤掉 b
    await searcher.search('b') // 只能重新请求
    expect(api.calls).toEqual(['a', 'b', 'c', 'b'])
  })

  it('缓存过期后重新请求（新建的文件不能一直被老结果挡住）', async () => {
    const api = recorder()
    let clock = 0
    const searcher = createMentionSearcher({
      search: api.search,
      minIntervalMs: 0,
      cacheTtlMs: 10_000,
      now: () => clock
    })
    await searcher.search('a')
    clock += 9_000
    await searcher.search('a')
    expect(api.calls).toEqual(['a'])
    clock += 2_000
    await searcher.search('a')
    expect(api.calls).toEqual(['a', 'a'])
  })

  it('reset 之后缓存与节流窗口一起作废', async () => {
    const api = recorder()
    let clock = 0
    const waits: number[] = []
    const searcher = createMentionSearcher({
      search: api.search,
      minIntervalMs: 200,
      now: () => clock,
      wait: async (ms) => {
        waits.push(ms)
        clock += ms
      }
    })
    await searcher.search('a')
    searcher.reset()
    clock += 10
    await searcher.search('a')
    expect(api.calls).toEqual(['a', 'a'])
    // reset 把 lastStartedAt 也清了，这一次不该再等
    expect(waits).toEqual([])
  })

  it('reset 后旧请求返回也不能污染新工作区的缓存', async () => {
    let calls = 0
    let markFirstStarted!: () => void
    const firstStarted = new Promise<void>((resolve) => {
      markFirstStarted = resolve
    })
    let releaseFirst!: (result: {
      entries: Array<{ path: string; name: string; kind: 'file' | 'dir' }>
    }) => void
    const firstResult = new Promise<{
      entries: Array<{ path: string; name: string; kind: 'file' | 'dir' }>
    }>((resolve) => {
      releaseFirst = resolve
    })
    const searcher = createMentionSearcher({
      minIntervalMs: 0,
      search: async (query) => {
        calls += 1
        if (calls === 1) {
          markFirstStarted()
          return await firstResult
        }
        return { entries: [{ path: 'workspace-b.ts', name: 'b.ts', kind: 'file' as const }] }
      }
    })

    const oldRequest = searcher.search('same')
    await firstStarted
    searcher.reset()
    await searcher.search('same')

    releaseFirst({ entries: [{ path: 'workspace-a.ts', name: 'a.ts', kind: 'file' }] })
    await oldRequest
    await searcher.search('same')

    expect(calls).toBe(2)
  })
})
