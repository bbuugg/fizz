/** 防回归：只生成草稿、取消不回填、模型异常不把请求内容写入任务日志。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
const mock = vi.hoisted(() => ({
  generate: vi.fn(), check: vi.fn(), staged: vi.fn(), model: vi.fn(), exec: vi.fn(),
  runAcp: vi.fn(), abortAcp: vi.fn(), resolveAcpAgent: vi.fn(),
  workspace: { id: 'ws', name: 'test', path: '/project', remote: { hostId: 'host' } as { hostId: string } | undefined }
}))
vi.mock('../../../../../server/state', () => ({ emitServerEvent: vi.fn() }))
vi.mock('@/lib/server/background-tasks', () => import('../../../../../server/background-tasks'))
vi.mock('@/lib/server/state', () => ({ domain: {
  getWorkspace: () => mock.workspace, getConversation: () => ({ workspaceId: 'ws' }),
  resolveModelConfig: mock.model, resolveAcpAgent: mock.resolveAcpAgent, getLanguage: () => 'en'
} }))
vi.mock('@/lib/workspace-repo', () => ({ gitExecFor: () => mock.exec }))
vi.mock('@/lib/git-repositories', () => ({ selectedRoot: async () => '/repo/web' }))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number, error: string) => Response.json({ error }, { status })
}))
vi.mock('@fizz/tools', () => ({ cleanLogLine: (line: string) => line }))
vi.mock('@fizz/workspace/git', () => ({ stagedContext: mock.staged }))
vi.mock('@fizz/agent', () => ({
  resolveModel: () => 'resolved',
  generateGitCommitMessage: mock.generate,
  commitSubjectInstructions: () => 'ONLY SUBJECT',
  cleanCommitSubject: (raw: string) => {
    const line = raw.trim().split(/\r?\n/)[0]?.trim() ?? ''
    if (!line || line.startsWith('<think>')) throw new Error('bad subject')
    return line
  }
}))
vi.mock('@fizz/acp', () => ({ runAcpAgent: mock.runAcp, abortAcpTurn: mock.abortAcp }))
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
  mock.workspace.remote = { hostId: 'host' }
  mock.resolveAcpAgent.mockReturnValue({ id: 'acp-1', name: 'Codex' })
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
  it('本机工作区可用 ACP agent：一次性 probe 会话、收集 text-delta 并回收进程，不走内置模型解析', async () => {
    mock.workspace.remote = undefined
    mock.runAcp.mockImplementation(async (opts: { conversationId: string; onEvent?: (e: unknown) => void }) => {
      expect(opts.conversationId.startsWith('probe::commit-msg-')).toBe(true)
      opts.onEvent?.({ type: 'reasoning-delta', delta: '思考不算' })
      opts.onEvent?.({ type: 'text-delta', delta: 'feat: ACP 生成' })
      opts.onEvent?.({ type: 'text-delta', delta: '提交信息\n多余第二行' })
      return { finishReason: 'done' }
    })
    const body = JSON.stringify({ taskId, acpAgentId: 'acp-1', acpModelId: 'm-x', conversationId: 'conv' })
    const response = await POST(new Request('http://localhost/', { method: 'POST', body }), { params: Promise.resolve({ id: 'ws' }) })
    expect(await response.json()).toEqual({ message: 'feat: ACP 生成提交信息' })
    expect(mock.generate).not.toHaveBeenCalled()
    expect(mock.model).not.toHaveBeenCalled()
    const callOpts = mock.runAcp.mock.calls[0]![0]
    expect(callOpts.modelId).toBe('m-x')
    expect(callOpts.requestPermission).toBeUndefined()
    expect(mock.abortAcp).toHaveBeenCalledWith('acp-1', callOpts.conversationId)
    expect(mock.check).toHaveBeenCalledOnce()
  })
  it('远端工作区拒绝 ACP；ACP 失败回收会话且不外泄原始报错内容', async () => {
    const remoteBody = JSON.stringify({ taskId, acpAgentId: 'acp-1' })
    expect((await POST(new Request('http://localhost/', { method: 'POST', body: remoteBody }), { params: Promise.resolve({ id: 'ws' }) })).status).toBe(400)

    mock.workspace.remote = undefined
    mock.runAcp.mockResolvedValue({ finishReason: 'error', error: 'private-acp-diff' })
    const res = await POST(new Request('http://localhost/', { method: 'POST', body: remoteBody }), { params: Promise.resolve({ id: 'ws' }) })
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('private-acp-diff')
    expect(mock.abortAcp).toHaveBeenCalled()
  })
})
