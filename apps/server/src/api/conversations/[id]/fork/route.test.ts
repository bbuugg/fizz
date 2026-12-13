/** 防回归：ACP 签出从统一历史截断；旧历史先迁入，运行 / 恢复失败不产生分支。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  getConversation: vi.fn(), forkConversation: vi.fn(), recover: vi.fn(), active: vi.fn(), reserve: vi.fn(), release: vi.fn(),
}))
vi.mock('@/lib/server/state', () => ({ domain: mock }))
vi.mock('@/lib/server/chat-run', () => ({ findActiveByConversation: mock.active, reserveConversationRunStart: mock.reserve, releaseConversationRunStart: mock.release }))
vi.mock('@/lib/server/acp-session-recovery', () => ({ recoverAcpConversation: mock.recover }))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: async (request: Request) => { try { return JSON.parse(await request.text()) } catch { return null } },
  describeError: (error: Error) => ({ status: 400, message: error.message }),
  jsonError: (status: number, message: string) => Response.json({ error: message }, { status }),
}))
import { POST } from './route'

const params = { params: Promise.resolve({ id: 'source' }) }
function request(body: unknown = {}) {
  return new Request('http://localhost/api/conversations/source/fork', { method: 'POST', body: JSON.stringify(body) })
}
beforeEach(() => {
  vi.resetAllMocks()
  mock.getConversation.mockReturnValue({ id: 'source', backend: 'acp', configId: 'agent', unifiedTimeline: true })
  mock.forkConversation.mockReturnValue({ id: 'branch', messages: [{ id: 'u1' }] })
  mock.reserve.mockReturnValue(true)
})

describe('POST /api/conversations/:id/fork', () => {
  it('统一时间线直接签出，不启动 Agent；回包不带消息体', async () => {
    const response = await POST(request({ upToMessageId: 'u1', workspaceId: 'worktree' }), params)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ conversation: { id: 'branch', messageCount: 1 } })
    expect(mock.forkConversation).toHaveBeenCalledWith('source', 'u1', 'worktree')
    expect(mock.recover).not.toHaveBeenCalled()
  })

  it('侧栏不指定终点时签出完整历史；旧 ACP 先恢复', async () => {
    mock.getConversation.mockReturnValue({ backend: 'acp', configId: 'agent' })
    expect((await POST(request(), params)).status).toBe(200)
    expect(mock.recover).toHaveBeenCalledWith('agent', 'source')
    expect(mock.forkConversation).toHaveBeenCalledWith('source', undefined, undefined)
    expect(mock.recover.mock.invocationCallOrder[0]).toBeLessThan(mock.forkConversation.mock.invocationCallOrder[0])
  })

  it('恢复失败不创建分支', async () => {
    mock.getConversation.mockReturnValue({ backend: 'acp', configId: 'agent' })
    mock.recover.mockRejectedValue(new Error('无法恢复历史'))
    expect((await POST(request(), params)).status).toBe(400)
    expect(mock.forkConversation).not.toHaveBeenCalled()
  })

  it.each([true, false])('运行中或恢复期间开跑均拒绝签出（初始运行=%s）', async (initiallyRunning) => {
    mock.getConversation.mockReturnValue({ backend: 'acp', configId: 'agent' })
    if (initiallyRunning) mock.active.mockReturnValue({ id: 'running' })
    else mock.reserve.mockReturnValue(false)
    expect((await POST(request(), params)).status).toBe(409)
    expect(mock.forkConversation).not.toHaveBeenCalled()
  })

  it('同步复制失败也释放启动位', async () => {
    mock.forkConversation.mockImplementation(() => { throw new Error('消息不存在') })
    expect((await POST(request({ upToMessageId: 'missing' }), params)).status).toBe(400)
    expect(mock.release).toHaveBeenCalledWith('source')
  })

  it.each([null, { upToMessageId: '' }, { upToMessageId: 1 }])('非法终点拒绝：%j', async (body) => {
    expect((await POST(request(body), params)).status).toBe(400)
    expect(mock.forkConversation).not.toHaveBeenCalled()
  })
})
