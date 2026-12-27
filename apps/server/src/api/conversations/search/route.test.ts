/** 防回归：搜索先确认后台登记，再等待结果；IPC 的显式取消真正传进扫描，多个窗口互不误停。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const f = vi.hoisted(() => ({ search: vi.fn() }))
vi.mock('../../../server/state', () => ({ domain: { searchConversations: f.search }, emitServerEvent: vi.fn() }))
vi.mock('@/lib/server/state', async () => import('../../../server/state'))
vi.mock('../../../server/conversation-notices', () => ({ queueConversationNotice: vi.fn() }))
vi.mock('@/lib/server/lib/http', async () => import('../../../server/lib/http'))
vi.mock('@/app/api/_lib/auth', async () => import('../../_lib/auth'))
vi.mock('@/app/api/_lib/http', async () => import('../../_lib/http'))
vi.mock('@/lib/server/background-tasks', async () => import('../../../server/background-tasks'))
import { GET, POST } from './route'
import { cancelBackgroundTask, clearFinishedBackgroundTasks, getBackgroundTask, getBackgroundTaskDetail, listBackgroundTasks } from '../../../server/background-tasks'

const id = 'conversation-search:test'
const start = (taskId = id, extra = {}) => POST(new Request('http://localhost/api/conversations/search', {
  method: 'POST', body: JSON.stringify({ id: taskId, keyword: 'needle', ...extra }),
}))
const wait = (taskId = id) => GET(new Request(`http://localhost/api/conversations/search?${new URLSearchParams({ taskId })}`))
beforeEach(() => { f.search.mockReset().mockResolvedValue([]) })
afterEach(async () => {
  await Promise.all(listBackgroundTasks().map(task => cancelBackgroundTask(task.id)))
  clearFinishedBackgroundTasks()
})
describe('conversation search task protocol', () => {
  it('POST 先确认登记，GET 等待完整结果，默认条数仍为 20', async () => {
    const hits = [{ conversationId: 'c', where: 'message' }]
    f.search.mockResolvedValue(hits)
    const response = await start()
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ taskId: id })
    expect(getBackgroundTask(id)?.view().kind).toBe('conversation-search')
    expect(await (await wait()).json()).toEqual(hits)
    expect(f.search).toHaveBeenCalledWith('needle', 20, expect.objectContaining({ signal: expect.any(AbortSignal) }))
    expect(getBackgroundTaskDetail(id)?.logs.length).toBeGreaterThan(0)
  })
  it('取消请求中止在飞扫描，等扫描收场后才回取消成功', async () => {
    let signal!: AbortSignal
    f.search.mockImplementation(async (_keyword, _limit, options) => {
      signal = options.signal
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      signal.throwIfAborted()
    })
    await start()
    const pending = wait()
    await cancelBackgroundTask(id)
    expect(signal.aborted).toBe(true)
    expect(getBackgroundTask(id)?.view().status).toBe('canceled')
    expect(await (await pending).json()).toEqual([])
  })
  it('两个窗口使用独立身份，停掉旧查询不影响另一个窗口', async () => {
    const signals: AbortSignal[] = []
    f.search.mockImplementation(async (_keyword, _limit, { signal }) => {
      signals.push(signal)
      await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
      signal.throwIfAborted()
    })
    await start()
    await start('conversation-search:second')
    await cancelBackgroundTask(id)
    expect(signals.map(signal => signal.aborted)).toEqual([true, false])
    expect(getBackgroundTask('conversation-search:second')?.view().status).toBe('running')
  })
  it('非法输入不登记，重复身份也不替换已有任务', async () => {
    expect((await start('another-task')).status).toBe(400)
    expect((await start(id, { keyword: 5 })).status).toBe(400)
    expect((await start(id, { keyword: ' ' })).status).toBe(400)
    expect(f.search).not.toHaveBeenCalled()
    await start(id, { limit: 999 })
    expect((await start()).status).toBe(409)
    expect(f.search).toHaveBeenCalledTimes(1)
    expect(f.search.mock.calls[0]?.[1]).toBe(50)
  })
  it('未知任务不启动扫描，扫描错误保留为失败而非成功空结果', async () => {
    expect((await wait()).status).toBe(404)
    f.search.mockRejectedValue(new Error('scan failed'))
    await start()
    const response = await wait()
    expect(response.status).toBe(500)
    expect(await response.json()).toMatchObject({ error: 'scan failed' })
  })
  it('兼容既有 GET 搜索及其缺省 limit', async () => {
    const response = await GET(new Request('http://localhost/api/conversations/search?q=needle'))
    expect(response.status).toBe(200)
    expect(f.search).toHaveBeenCalledWith('needle', 20)
  })
})
