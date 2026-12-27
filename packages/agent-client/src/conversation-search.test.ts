/** 防回归：IPC 不转发 AbortSignal，搜索必须先确认任务登记，再显式取消并等待清理；不能留下旧扫描。 */
import { describe, expect, it, vi } from 'vitest'
import { searchConversations } from './conversation-search'

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}
function fixture() {
  const calls: Array<{ path: string; init?: RequestInit }> = []
  const handlers = { start: async () => ({ taskId: 'unused' }) as unknown,
    wait: async () => [] as unknown, cancel: async () => ({} as unknown) }
  const request = async <T>(path: string, init?: RequestInit): Promise<T> => {
    calls.push({ path, init })
    if (path.endsWith('/cancel')) return await handlers.cancel() as T
    if (init?.method === 'DELETE') return {} as T
    if (init?.method === 'POST') return await handlers.start() as T
    return await handlers.wait() as T
  }
  return { calls, handlers, request }
}
describe('cancellable conversation search', () => {
  it('先登记再等待结果，结束后释放任务；不靠 HTTP signal 取消', async () => {
    const f = fixture()
    const hits = [{ conversationId: 'c', where: 'message' }]
    f.handlers.wait = async () => hits
    expect(await searchConversations(f.request, ' needle ', 30)).toEqual(hits)
    expect(f.calls.map(call => call.init?.method ?? 'GET')).toEqual(['POST', 'GET', 'DELETE'])
    const body = JSON.parse(f.calls[0]!.init!.body as string)
    expect(body).toMatchObject({ keyword: 'needle', limit: 30 })
    expect(body.id).toMatch(/^conversation-search:/)
    expect(f.calls[1]!.path).toContain(encodeURIComponent(body.id))
    expect(f.calls.every(call => !call.init?.signal)).toBe(true)
  })
  it('登记响应到达前取消：等确认后补发取消，不开始等待查询', async () => {
    const f = fixture()
    const ack = deferred<unknown>()
    const cleanup = deferred<unknown>()
    f.handlers.start = () => ack.promise
    f.handlers.cancel = () => cleanup.promise
    const controller = new AbortController()
    const pending = searchConversations(f.request, 'needle', 20, controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    ack.resolve({ taskId: 'unused' })
    await vi.waitFor(() => expect(f.calls.some(call => call.path.endsWith('/cancel'))).toBe(true))
    expect(f.calls).toHaveLength(2)
    expect(f.calls.some(call => !call.init?.method)).toBe(false)
    cleanup.resolve({})
    await rejected
    expect(f.calls.at(-1)?.init?.method).toBe('DELETE')
  })
  it('扫描过程中取消走独立 POST，并且清理完成前不释放调用', async () => {
    const f = fixture()
    const results = deferred<unknown>()
    const cleanup = deferred<unknown>()
    f.handlers.wait = () => results.promise
    f.handlers.cancel = () => cleanup.promise
    const controller = new AbortController()
    const pending = searchConversations(f.request, 'needle', 20, controller.signal)
    const rejected = expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    await vi.waitFor(() => expect(f.calls).toHaveLength(2))
    controller.abort()
    expect(f.calls.at(-1)?.path).toMatch(/\/cancel$/)
    results.resolve([])
    await Promise.resolve()
    expect(f.calls.some(call => call.init?.method === 'DELETE')).toBe(false)
    cleanup.resolve({})
    await rejected
    expect(f.calls.at(-1)?.init?.method).toBe('DELETE')
  })
  it('等待失败也取消遗留任务，保留原始错误', async () => {
    const f = fixture()
    f.handlers.wait = async () => { throw new Error('offline') }
    await expect(searchConversations(f.request, 'needle')).rejects.toThrow('offline')
    expect(f.calls.map(call => call.init?.method ?? 'GET')).toEqual(['POST', 'GET', 'POST', 'DELETE'])
  })
  it('HTTP 非安全上下文没有 randomUUID 时仍可登记独立搜索', async () => {
    const f = fixture()
    vi.stubGlobal('crypto', {})
    try {
      await searchConversations(f.request, 'needle')
      await searchConversations(f.request, 'needle')
      const ids = f.calls.filter(call => call.init?.body).map(call => JSON.parse(call.init!.body as string).id)
      expect(ids).toHaveLength(2)
      expect(ids[0]).not.toBe(ids[1])
      expect(ids[0]).toMatch(/^conversation-search:[A-Za-z0-9_-]+$/)
    } finally { vi.unstubAllGlobals() }
  })
  it('已经取消的请求不登记任何任务', async () => {
    const f = fixture()
    const controller = new AbortController()
    controller.abort()
    await expect(searchConversations(f.request, 'needle', 20, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(f.calls).toEqual([])
  })
})
