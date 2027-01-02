/** 防回归：历史接口只认已登记本机工作区，已删规则可回看，列表不带正文，下载分页且运行中禁止清理。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TriggerRunLogPage } from '@fizz/workspace/trigger-types'
const mocks = vi.hoisted(() => ({ workspace: vi.fn(), list: vi.fn(), logs: vi.fn(), remove: vi.fn() }))
vi.mock('@/lib/server/trigger-runs', async () => await import('./trigger-runs'))
vi.mock('./state', () => ({ domain: { getWorkspace: mocks.workspace } }))
vi.mock('@fizz/workspace', () => ({
  appLog: { error: vi.fn() },
  TriggerRunError: class extends Error { constructor(public status: number, message: string) { super(message) } },
  listTriggerRuns: mocks.list, getTriggerRunLogs: mocks.logs, deleteTriggerRun: mocks.remove
}))
import { TriggerRunError } from '@fizz/workspace'
import { GET as list } from '../api/workspaces/[id]/trigger-runs/route'
import { DELETE as remove, GET as detail } from '../api/workspaces/[id]/trigger-runs/[runId]/route'
const ctx = { params: Promise.resolve({ id: 'w', runId: 'run-1' }) }
const request = (query = '') => new Request(`http://localhost/api/workspaces/w/trigger-runs/run-1${query}`)
const page = (status: TriggerRunLogPage['run']['status'] = 'done'): TriggerRunLogPage => ({
  run: { id: 'run-1', triggerId: 'deleted', triggerName: 'old task', workspaceId: 'w', cwd: '/work',
    source: 'manual', startedAt: 1, status, action: { type: 'command', command: 'echo ok', timeoutMs: 1000, authorized: true }, logBytes: 100, logTruncated: false },
  logs: [{ at: 1, stream: 'stdout', text: '<script>not HTML</script>\n' }], nextOffset: 100, hasMore: false
})
beforeEach(() => {
  vi.resetAllMocks()
  mocks.workspace.mockReturnValue({ id: 'w', path: '/work' })
  mocks.list.mockResolvedValue({ runs: [page().run] })
  mocks.logs.mockResolvedValue(page())
  mocks.remove.mockResolvedValue(undefined)
})
describe('workspace trigger history API', () => {
  it('按工作区列已删规则的历史，日志不随列表返回', async () => {
    const response = await list(request('?triggerId=deleted'), ctx)
    expect(response.status).toBe(200)
    expect(mocks.list).toHaveBeenCalledWith('/work', 'deleted', undefined)
    expect(await response.json()).not.toHaveProperty('logs')
    expect(mocks.logs).not.toHaveBeenCalled()
  })
  it.each([
    [undefined, 404], [{ id: 'w', path: '/work', removedAt: 1 }, 404],
    [{ id: 'w', path: '/remote', remote: { hostId: 'h' } }, 400],
    [{ id: 'w', path: '/container', container: {} }, 400]
  ])('不存在、已移除、远端和容器工作区不触碰宿主历史 (%j)', async (workspace, status) => {
    mocks.workspace.mockReturnValue(workspace)
    expect((await list(request(), ctx)).status).toBe(status)
    expect((await detail(request(), ctx)).status).toBe(status)
    expect((await remove(request(), ctx)).status).toBe(status)
    expect(mocks.list).not.toHaveBeenCalled()
    expect(mocks.logs).not.toHaveBeenCalled()
    expect(mocks.remove).not.toHaveBeenCalled()
  })
  it('游标和字节偏移校验在读盘之前，不接受非法分页参数', async () => {
    expect((await list(request('?cursor=../../file'), ctx)).status).toBe(400)
    expect((await detail(request('?offset=-1'), ctx)).status).toBe(400)
    expect((await detail(request('?offset=1.5'), ctx)).status).toBe(400)
    expect(mocks.list).not.toHaveBeenCalled()
    expect(mocks.logs).not.toHaveBeenCalled()
  })
  it('下载沿用鉴权 API，分段拉正文，强制 JSONL 附件而非 HTML', async () => {
    mocks.logs.mockResolvedValueOnce({ ...page(), hasMore: true }).mockResolvedValueOnce({ ...page(), logs: [{ at: 2, stream: 'stderr', text: 'bad\n' }], nextOffset: 180 })
    const response = await detail(request('?download=1'), ctx)
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toContain('application/x-ndjson')
    expect(response.headers.get('Content-Disposition')).toContain('attachment;')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    const records = (await response.text()).trim().split('\n').map(line => JSON.parse(line))
    expect(records[0].run.triggerId).toBe('deleted')
    expect(records[1].text).toBe('<script>not HTML</script>\n')
    expect(records[2].stream).toBe('stderr')
    expect(mocks.logs).toHaveBeenLastCalledWith('/work', 'run-1', 100)
  })
  it('运行中不能下载或删除，不把文件清理当作取消执行', async () => {
    mocks.logs.mockResolvedValue(page('running'))
    mocks.remove.mockRejectedValue(new TriggerRunError(409, '正在运行的记录不能删除'))
    expect((await detail(request('?download=1'), ctx)).status).toBe(409)
    expect((await remove(request(), ctx)).status).toBe(409)
  })
  it('文件不存在与磁盘故障返回明确错误，不伪装为空历史', async () => {
    mocks.logs.mockRejectedValue({ code: 'ENOENT' })
    expect((await detail(request(), ctx)).status).toBe(404)
    mocks.list.mockRejectedValue(new Error('EACCES /private/path'))
    const response = await list(request(), ctx)
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('/private/path')
  })
})
