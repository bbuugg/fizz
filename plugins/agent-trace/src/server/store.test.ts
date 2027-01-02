/** 防回归：诊断写盘串行、保留期和体积有界、usage 不按步骤重复相加；文件系统全 mock。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
const fs = vi.hoisted(() => ({ files: new Map<string, string>(), fail: false }))
vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(async () => {}),
  readFile: vi.fn(async (path: string) => { if (!fs.files.has(path)) throw Object.assign(new Error('missing'), { code: 'ENOENT' }); return fs.files.get(path)! }),
  writeFile: vi.fn(async (path: string, value: string) => { if (fs.fail) throw new Error('disk full'); fs.files.set(path, value) }),
  appendFile: vi.fn(async (path: string, value: string) => { if (fs.fail) throw new Error('disk full'); fs.files.set(path, (fs.files.get(path) || '') + value) }),
  rename: vi.fn(async (a: string, b: string) => { fs.files.set(b, fs.files.get(a)!); fs.files.delete(a) }),
  unlink: vi.fn(async (path: string) => { fs.files.delete(path) }),
  readdir: vi.fn(async (dir: string) => [...fs.files.keys()].filter(p => p.startsWith(`${dir}/`)).map(p => p.slice(dir.length + 1))),
  stat: vi.fn(async (path: string) => ({ size: Buffer.byteLength(fs.files.get(path) || '') }))
}))
import { TraceStore } from './store'
import type { AgentTraceEvent } from '@fizz/plugin/agent-trace'
const event = (kind: string, data = {}, id = 'r', at = Date.now()): AgentTraceEvent => ({ version: 1, sequence: 1, conversationId: 'c', requestId: id, kind, data, at })
beforeEach(() => { fs.files.clear(); fs.fail = false })
describe('TraceStore', () => {
  it('串行写入并只取整轮 usage 作为摘要', async () => {
    const store = new TraceStore('/mock/traces', { retentionDays: 7, maxBytes: 100000 })
    await Promise.all([
      store.ingest({ events: [event('turn-start'), event('step-end', { usage: { outputTokens: 999 } })], dropped: 0 }),
      store.ingest({ events: [event('tool-call'), event('finish', { usage: { outputTokens: 12, durationMs: 50 } }), event('turn-end', { finishReason: 'done' })], dropped: 2 })
    ])
    const result = await store.list()
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]!.usage).toEqual({ outputTokens: 12, durationMs: 50 })
    expect(result.rows[0]!.tools).toBe(1)
    expect(result.dropped).toBe(2)
    expect((await store.detail('r')).events).toHaveLength(5)
  })
  it('超磁盘上限和超保留期记录会删除', async () => {
    const store = new TraceStore('/mock/traces', { retentionDays: 1, maxBytes: 1000 })
    await store.ingest({ events: [event('old', {}, 'old', Date.now() - 3 * 86400000), event('large', { data: 'x'.repeat(5000) })], dropped: 0 })
    expect((await store.list()).rows).toHaveLength(0)
  })
  it('异常退出后运行态标为 interrupted，并容忍末尾半行', async () => {
    const store = new TraceStore('/mock/traces', { retentionDays: 7, maxBytes: 100000 })
    await store.ingest({ events: [event('turn-start')], dropped: 0 })
    const path = [...fs.files.keys()].find(p => p.endsWith('.jsonl'))!
    fs.files.set(path, fs.files.get(path)! + '{bad')
    const reopened = new TraceStore('/mock/traces', { retentionDays: 7, maxBytes: 100000 })
    expect((await reopened.list()).rows[0]!.status).toBe('interrupted')
    expect((await reopened.detail('r')).events).toHaveLength(1)
  })
  it('写盘失败后队列仍能接受下一批', async () => {
    const store = new TraceStore('/mock/traces', { retentionDays: 7, maxBytes: 100000 })
    await store.list()
    fs.fail = true
    await expect(store.ingest({ events: [event('tool-call')], dropped: 0 })).rejects.toThrow('disk full')
    fs.fail = false
    await store.ingest({ events: [event('turn-end')], dropped: 1 })
    expect((await store.list()).lastError).toContain('disk full')
  })
  it('未观测到开头时不把首条事件到结束的间隔当作整轮耗时', async () => {
    const store = new TraceStore('/mock/traces', { retentionDays: 7, maxBytes: 100000 })
    await store.ingest({ events: [event('tool-call'), event('turn-end', { finishReason: 'done' })], dropped: 0 })
    const summary = (await store.detail('r')).summary
    expect(summary.startObserved).toBe(false)
    expect(summary.durationMs).toBeUndefined()
  })
  it('首次初始化写盘失败后允许下一次重试', async () => {
    const store = new TraceStore('/mock/traces', { retentionDays: 7, maxBytes: 100000 })
    fs.fail = true
    await expect(store.list()).rejects.toThrow('disk full')
    fs.fail = false
    expect((await store.list()).rows).toHaveLength(0)
  })
  it('已有记录追加失败不能污染内存中的事件数与字节数', async () => {
    const store = new TraceStore('/mock/traces', { retentionDays: 7, maxBytes: 100000 })
    await store.ingest({ events: [event('turn-start')], dropped: 0 })
    const before = { ...(await store.detail('r')).summary }
    fs.fail = true
    await expect(store.ingest({ events: [event('tool-call')], dropped: 0 })).rejects.toThrow('disk full')
    fs.fail = false
    const after = (await store.detail('r')).summary
    expect(after.events).toBe(before.events)
    expect(after.bytes).toBe(before.bytes)
    expect(after.tools).toBe(before.tools)
  })
  it('清理只删除追踪，不碰会话目录', async () => {
    const store = new TraceStore('/mock/traces', { retentionDays: 7, maxBytes: 100000 })
    fs.files.set('/mock/conversations/history.json', 'keep')
    await store.ingest({ events: [event('turn-start')], dropped: 0 })
    await store.clear()
    expect((await store.list()).rows).toHaveLength(0)
    expect(fs.files.get('/mock/conversations/history.json')).toBe('keep')
  })
})
