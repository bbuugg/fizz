/** 防回归：清理请求严格校验类别、任务 ID 和已安装状态；长操作必须进入后台任务，不以断连当取消。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
const f = vi.hoisted(() => ({ discover: vi.fn(), editing: vi.fn(), start: vi.fn(), clear: vi.fn() }))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}))
vi.mock('@/lib/server/plugin-lifecycle', () => ({ editingPlugin: f.editing }))
vi.mock('@/lib/server/plugin-roots', () => ({ discoverServerPlugins: f.discover }))
vi.mock('@/lib/server/plugin-data', () => ({ clearPluginData: f.clear }))
vi.mock('@/lib/server/background-tasks', () => ({ startBackgroundTask: f.start }))
import { POST } from './route'
const post = (body: unknown) => POST(new Request('http://localhost/api/plugins/clear-data', { method: 'POST', body: JSON.stringify(body) }))
const valid = { pluginId: 'tools', taskId: 'clear-test-123', categories: ['storage'] }
beforeEach(() => {
  vi.resetAllMocks()
  f.discover.mockResolvedValue([{ id: 'tools', enabled: false }])
  f.start.mockReturnValue({ id: valid.taskId })
})
describe('POST /api/plugins/clear-data', () => {
  it.each([null, {}, { ...valid, pluginId: '' }, { ...valid, taskId: '' }, { ...valid, taskId: '../arbitrary' },
    { ...valid, categories: [] }, { ...valid, categories: ['other'] }, { ...valid, categories: ['secrets', 'secrets'] },
    { ...valid, categories: true }, { ...valid, categories: ['settings', 1] },
  ])('拒绝非法请求 %j，不创建后台任务', async body => {
    expect((await post(body)).status).toBe(400)
    expect(f.start).not.toHaveBeenCalled()
    expect(f.clear).not.toHaveBeenCalled()
  })
  it('已停用插件也可清理，202 回任务 ID；运行期使用后台 signal 和日志', async () => {
    const request = new Request('http://localhost/api/plugins/clear-data', { method: 'POST', body: JSON.stringify(valid) })
    const response = await POST(request)
    expect(response.status).toBe(202)
    expect(await response.json()).toEqual({ taskId: valid.taskId })
    expect(f.clear).not.toHaveBeenCalled()
    const task = f.start.mock.calls[0]![0]
    expect(task).toMatchObject({ id: valid.taskId, kind: 'plugin-clear-data' })
    const signal = new AbortController().signal; const log = vi.fn(); const commit = vi.fn()
    await task.run(signal, log, vi.fn(), commit)
    expect(f.clear).toHaveBeenCalledWith('tools', ['storage'], { signal, log, commit })
    expect(signal).not.toBe(request.signal)
  })
  it('正在变更返回 409，不存在返回 404，均不启动任务', async () => {
    f.editing.mockReturnValueOnce(true)
    expect((await post(valid)).status).toBe(409)
    f.discover.mockResolvedValueOnce([])
    expect((await post(valid)).status).toBe(404)
    expect(f.start).not.toHaveBeenCalled()
  })
})
