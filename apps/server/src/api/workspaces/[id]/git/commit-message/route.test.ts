/** 防回归：只生成草稿、取消不回填、模型异常不把请求内容写入任务日志。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
const mock = vi.hoisted(() => ({
  generate: vi.fn(), check: vi.fn(), staged: vi.fn(), model: vi.fn(), exec: vi.fn(),
  workspace: { id: 'ws', name: 'test', path: '/project', remote: { hostId: 'host' } }
}))
vi.mock('../../../../../server/state', () => ({ emitServerEvent: vi.fn() }))
vi.mock('@/lib/server/background-tasks', () => import('../../../../../server/background-tasks'))
vi.mock('@/lib/server/state', () => ({ domain: {
  getWorkspace: () => mock.workspace, getConversation: () => ({ workspaceId: 'ws' }),
  resolveModelConfig: mock.model, getLanguage: () => 'en'
} }))
vi.mock('@/lib/workspace-repo', () => ({ gitExecFor: () => mock.exec }))
vi.mock('@/lib/git-repositories', () => ({ selectedRoot: async () => '/repo/web' }))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number, error: string) => Response.json({ error }, { status })
}))
vi.mock('@fizz/tools', () => ({ cleanLogLine: (line: string) => line }))
vi.mock('@fizz/git', () => ({ stagedContext: mock.staged }))
vi.mock('@fizz/agent', () => ({ resolveModel: () => 'resolved', generateGitCommitMessage: mock.generate }))
import { cancelBackgroundTask, getBackgroundTaskDetail } from '@/lib/server/background-tasks'
import { POST } from './route'

const taskId = 'git-message-test'
function run(configId = 'config') {
  const body = JSON.stringify({ taskId, configId, modelId: 'model', conversationId: 'conv' })
  return POST(new Request('http://localhost/', { method: 'POST', body }), { params: Promise.resolve({ id: 'ws' }) })
}
beforeEach(() => {
  vi.resetAllMocks()
  mock.staged.mockResolvedValue({ context: 'patch', check: mock.check })
  mock.model.mockReturnValue({ model: 'model', models: [{ id: 'model' }] })
  mock.generate.mockResolvedValue('feat: add button')
})

describe('POST git/commit-message', () => {
  it('按工作区执行，使用指定模型，成功后再次检查暂存区', async () => {
    expect(await (await run()).json()).toEqual({ message: 'feat: add button' })
    expect(mock.staged).toHaveBeenCalledWith('/project', mock.exec, expect.any(AbortSignal), expect.any(Function))
    expect(mock.model).toHaveBeenCalledWith('config', 'model')
    expect(mock.generate).toHaveBeenCalledWith(expect.objectContaining({ context: 'patch', language: 'en' }))
    expect(mock.check).toHaveBeenCalledOnce()
    // 结果同时留在后台任务详情里：面板关掉后重开还能取回
    expect(getBackgroundTaskDetail(taskId)?.result).toBe('feat: add button')
  })
  it('缺少模型时不读取 Git', async () => {
    expect((await run('')).status).toBe(400)
    expect(mock.staged).not.toHaveBeenCalled()
  })
  it('模型错误不回传 SDK 请求内容', async () => {
    mock.generate.mockRejectedValue(new Error('private-patch'))
    const response = await run()
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('private-patch')
    expect(JSON.stringify(getBackgroundTaskDetail(taskId))).not.toContain('private-patch')
  })
  it('点击取消中断模型请求，返回 canceled', async () => {
    let notifyStarted!: () => void
    const started = new Promise<void>((resolve) => { notifyStarted = resolve })
    mock.generate.mockImplementation(({ abortSignal }: { abortSignal: AbortSignal }) => new Promise((_, reject) => {
      abortSignal.addEventListener('abort', () => reject(abortSignal.reason), { once: true })
      notifyStarted()
    }))
    const pending = run()
    await started
    await cancelBackgroundTask(taskId)
    expect(await (await pending).json()).toEqual({ canceled: true })
    expect(mock.check).not.toHaveBeenCalled()
  })
})
