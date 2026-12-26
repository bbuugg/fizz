/** 防回归：插件正在清理 / 更新时，其他客户端不得把旧表单值重新写回；inspect 的异步窗口后也要复查。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
const f = vi.hoisted(() => ({ discover: vi.fn(), editing: vi.fn(), inspect: vi.fn(), save: vi.fn(), invalidate: vi.fn(), refresh: vi.fn() }))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}))
vi.mock('@/lib/server/plugin-lifecycle', () => ({ editingPlugin: f.editing }))
vi.mock('@/lib/server/plugin-roots', () => ({ discoverServerPlugins: f.discover }))
vi.mock('@/lib/server/plugin-runtime', () => ({ invalidatePluginRuntime: f.invalidate }))
vi.mock('@/lib/server/plugin-models', () => ({ refreshPluginModels: f.refresh }))
vi.mock('@/lib/server/state', () => ({ domain: { savePluginValues: f.save } }))
vi.mock('@fizz/plugin/loader', () => ({ inspectPluginUi: f.inspect }))
import { POST } from './route'
const post = () => POST(new Request('http://localhost/api/plugins/config', { method: 'POST', body: JSON.stringify({ id: 'tools', values: { name: 'value' } }) }))
beforeEach(() => {
  vi.resetAllMocks()
  f.discover.mockResolvedValue([{ id: 'tools' }])
  f.inspect.mockResolvedValue({ ui: { tools: { settings: [{ id: 'name', title: 'Name', type: 'string' }] } } })
})
describe('config mutation during data cleanup', () => {
  it('清理已开始时直接拒绝，不加载代码或保存', async () => {
    f.editing.mockReturnValue(true)
    expect((await post()).status).toBe(409)
    expect(f.inspect).not.toHaveBeenCalled()
    expect(f.save).not.toHaveBeenCalled()
  })
  it('inspect 等待期间开始清理也拒绝', async () => {
    f.editing.mockReturnValueOnce(false).mockReturnValueOnce(true)
    expect((await post()).status).toBe(409)
    expect(f.inspect).toHaveBeenCalledOnce()
    expect(f.save).not.toHaveBeenCalled()
    expect(f.invalidate).not.toHaveBeenCalled()
  })
  it('没有变更锁时仍正常保存并刷新能力', async () => {
    expect((await post()).status).toBe(200)
    expect(f.save).toHaveBeenCalledWith('tools', { name: 'value' }, [])
    expect(f.invalidate).toHaveBeenCalledWith('tools')
    expect(f.refresh).toHaveBeenCalledOnce()
  })
})
