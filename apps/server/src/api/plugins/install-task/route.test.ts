/** 防回归：Git 检测与多来源插件更新均登记为可取消后台任务；更新意图不能退化为普通安装。 */
import { beforeEach, expect, it, vi } from 'vitest'
vi.mock('@/lib/server/background-tasks', () => ({ startBackgroundTask: vi.fn(() => ({ id: 'preview-1' })) }))
vi.mock('@/app/api/_lib/auth', () => ({ parseJsonBody: (request: Request) => request.json() }))
vi.mock('@/lib/server/plugin-installer', () => ({ runPluginInstall: vi.fn() }))
vi.mock('@/lib/server/plugin-updates', () => ({ runPluginUpdates: vi.fn() }))
vi.mock('@/lib/server/plugin-git-preview', async () => ({
  ...(await import('../../../server/plugin-git-preview')),
  previewGitPlugin: vi.fn(async () => ({ id: 'demo', name: 'Demo', revision: 'abc', previewId: 'prepared-1' })),
  discardGitPluginPreview: vi.fn(async () => {})
}))
import { startBackgroundTask } from '@/lib/server/background-tasks'
import { runPluginInstall } from '@/lib/server/plugin-installer'
import { runPluginUpdates } from '@/lib/server/plugin-updates'
import { discardGitPluginPreview, previewGitPlugin } from '@/lib/server/plugin-git-preview'
import { POST } from './route'
const request = (body: unknown) => new Request('http://localhost/api/plugins/install-task', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })
beforeEach(() => vi.clearAllMocks())

it('全部更新登记为同一个后台任务，去重后交给批量执行器，不允许强制覆盖', async () => {
  const response = await POST(request({ taskId: 'batch-1', source: 'catalog-updates', pluginIds: ['first', 'second', 'first'], replaceId: 'other' }))
  expect(response.status).toBe(202)
  const task = vi.mocked(startBackgroundTask).mock.calls[0]![0]
  expect(task).toMatchObject({ id: 'batch-1', kind: 'plugin-install', title: '更新插件 全部待更新插件（2）' })
  const signal = new AbortController().signal, log = vi.fn(), commit = vi.fn()
  await task.run(signal, log, vi.fn(), commit)
  expect(runPluginUpdates).toHaveBeenCalledWith([
    { source: 'catalog', pluginId: 'first' }, { source: 'catalog', pluginId: 'second' }
  ], { signal, log, commit })
  expect(runPluginInstall).not.toHaveBeenCalled()
})

it.each([[], ['../escape'], ['ok', 1], [''], ['has space'], Array(201).fill('demo')].map(pluginIds => ({ pluginIds })))('拒绝非法批量更新清单 $pluginIds', async ({ pluginIds }) => {
  expect((await POST(request({ taskId: 'batch-1', source: 'catalog-updates', pluginIds }))).status).toBe(400)
  expect(startBackgroundTask).not.toHaveBeenCalled()
})

it('批量更新必须携带客户端任务 ID', async () => {
  expect((await POST(request({ source: 'catalog-updates', pluginIds: ['first'] }))).status).toBe(400)
  expect(startBackgroundTask).not.toHaveBeenCalled()
})

it('插件库更新沿用安装任务、日志与取消通道，并把更新意图交给服务端版本检查', async () => {
  expect((await POST(request({ taskId: 'update-1', source: 'catalog', pluginId: 'demo', update: true }))).status).toBe(202)
  const task = vi.mocked(startBackgroundTask).mock.calls[0]![0]
  expect(task).toMatchObject({ id: 'update-1', kind: 'plugin-install', title: '更新插件 demo' })
  const signal = new AbortController().signal, log = vi.fn(), commit = vi.fn()
  await task.run(signal, log, vi.fn(), commit)
  expect(runPluginInstall).toHaveBeenCalledWith(
    { source: 'catalog', pluginId: 'demo', update: true },
    { signal, log, commit, replaceId: undefined }
  )
})

it.each([
  { source: 'git', url: 'https://example.com/demo.git', revision: 'abc', previewId: 'prepared-1' },
  { source: 'upload', files: [{ path: 'plugin.json', content: 'e30=' }] }
])('$source 更新标记与确认 ID 必须传入后台任务，不能退化成冲突安装', async (input) => {
  expect((await POST(request({ ...input, taskId: 'update-1', update: true, replaceId: 'demo' }))).status).toBe(202)
  const task = vi.mocked(startBackgroundTask).mock.calls[0]![0]
  expect(task.title).toMatch(/^更新插件 /)
  const signal = new AbortController().signal, log = vi.fn(), commit = vi.fn()
  await task.run(signal, log, vi.fn(), commit)
  expect(runPluginInstall).toHaveBeenCalledWith(
    { ...input, update: true }, { signal, log, commit, replaceId: 'demo' }
  )
})

it('检测返回 202，任务有超时、日志与可序列化预览，不调用安装器', async () => {
  const response = await POST(request({ taskId: 'preview-1', source: 'git', url: 'https://example.com/demo.git', previewOnly: true }))
  expect(response.status).toBe(202)
  const task = vi.mocked(startBackgroundTask).mock.calls[0]![0]
  expect(task).toMatchObject({ id: 'preview-1', kind: 'plugin-preview', hardTimeoutMs: 120_000 })
  const log = vi.fn(), signal = new AbortController().signal
  const commit = vi.fn()
  const result = await task.run(signal, log, vi.fn(), commit)
  expect(commit).toHaveBeenCalledOnce()
  expect(previewGitPlugin).toHaveBeenCalledWith('https://example.com/demo.git', signal, log)
  expect(JSON.parse(result!.result!)).toEqual({ id: 'demo', name: 'Demo', revision: 'abc', previewId: 'prepared-1' })
  expect(runPluginInstall).not.toHaveBeenCalled()
})
it('检测完成与取消相撞时不返回成功结果，清理刚生成的暂存包', async () => {
  await POST(request({ taskId: 'preview-1', source: 'git', url: 'https://example.com/demo.git', previewOnly: true }))
  const task = vi.mocked(startBackgroundTask).mock.calls[0]![0]
  await expect(task.run(new AbortController().signal, vi.fn(), vi.fn(), () => {
    throw new Error('aborted')
  })).rejects.toThrow('aborted')
  expect(discardGitPluginPreview).toHaveBeenCalledWith('prepared-1')
})
it('主动放弃确认时删除暂存包，不再登记后台任务', async () => {
  const response = await POST(request({ discardPreviewId: 'prepared-1' }))
  expect(response.status).toBe(200)
  expect(discardGitPluginPreview).toHaveBeenCalledWith('prepared-1')
  expect(startBackgroundTask).not.toHaveBeenCalled()
})
it('检测必须带渲染端生成的任务 ID，确保用户能取消', async () => {
  expect((await POST(request({ source: 'git', url: 'https://example.com/demo.git', previewOnly: true }))).status).toBe(400)
  expect(startBackgroundTask).not.toHaveBeenCalled()
})
it('非法地址在登记任务前被拒绝，不把凭据写入日志', async () => {
  expect((await POST(request({ taskId: 'preview-1', source: 'git', url: 'https://user:secret@example.com/demo.git', previewOnly: true }))).status).toBe(400)
  expect(startBackgroundTask).not.toHaveBeenCalled()
})
it('确认安装时将已检测的提交号和暂存凭据交给安装器', async () => {
  await POST(request({ taskId: 'install-1', source: 'git', url: 'https://example.com/demo.git', revision: 'abc', previewId: 'prepared-1' }))
  const task = vi.mocked(startBackgroundTask).mock.calls[0]![0]
  await task.run(new AbortController().signal, vi.fn(), vi.fn(), vi.fn())
  expect(runPluginInstall).toHaveBeenCalledWith({ source: 'git', url: 'https://example.com/demo.git', revision: 'abc', previewId: 'prepared-1' }, expect.anything())
  expect(previewGitPlugin).not.toHaveBeenCalled()
})

it('统一更新把随包和在线插件登记为一条后台任务，同 ID 跨来源只保留确认的第一项', async () => {
  const response = await POST(request({
    taskId: 'mixed-1', source: 'plugin-updates', replaceId: 'other', targets: [
      { source: 'online', pluginId: 'remote', url: 'https://untrusted.example/other.git' },
      { source: 'catalog', pluginId: 'bundled' },
      { source: 'catalog', pluginId: 'remote' }
    ]
  }))
  expect(response.status).toBe(202)
  const task = vi.mocked(startBackgroundTask).mock.calls[0]![0]
  expect(task).toMatchObject({ id: 'mixed-1', kind: 'plugin-install', title: '更新插件 全部待更新插件（2）' })
  const signal = new AbortController().signal, log = vi.fn(), commit = vi.fn()
  await task.run(signal, log, vi.fn(), commit)
  expect(runPluginUpdates).toHaveBeenCalledWith([
    { source: 'online', pluginId: 'remote' }, { source: 'catalog', pluginId: 'bundled' }
  ], { signal, log, commit })
  expect(runPluginInstall).not.toHaveBeenCalled()
})

it.each([
  null, [], [null], [{ source: 'git', pluginId: 'demo' }],
  [{ source: 'online', pluginId: '../escape' }], [{ source: 'online', pluginId: 1 }],
  [{ pluginId: 'demo' }], Array(201).fill({ source: 'catalog', pluginId: 'demo' })
].map(targets => ({ targets })))('拒绝非法统一更新清单 $targets', async ({ targets }) => {
  expect((await POST(request({ taskId: 'mixed-1', source: 'plugin-updates', targets }))).status).toBe(400)
  expect(startBackgroundTask).not.toHaveBeenCalled()
})

it('统一更新必须携带客户端任务 ID，不得降级成不可取消请求', async () => {
  expect((await POST(request({ source: 'plugin-updates', targets: [{ source: 'online', pluginId: 'demo' }] }))).status).toBe(400)
  expect(startBackgroundTask).not.toHaveBeenCalled()
})
