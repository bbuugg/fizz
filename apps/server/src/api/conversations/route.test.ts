/** 防止首发超时重试覆盖历史、跨项目绑定或并发启动两份 ACP。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { POST } from './route'

const mocks = vi.hoisted(() => ({
  getConversation: vi.fn(), saveConversation: vi.fn(), createAcpSession: vi.fn(),
}))
vi.mock('@/lib/server/state', () => ({
  domain: {
    ...mocks, getWorkspace: (id: string) => ({ id, path: '/project' }),
    isWorkspaceDirAvailable: async () => true, resolveAcpAgent: () => ({ id: 'agent' }),
    listMcpServers: () => [], adoptAcpTimeline: vi.fn(), bindAcpSession: vi.fn(),
  }, markDirty: vi.fn(),
}))
vi.mock('@/lib/server/conversation-create-fields', () => import('../../server/conversation-create-fields'))
vi.mock('@/lib/server/acp-mcp', () => ({ acpMcpServers: () => [] }))
vi.mock('@/lib/server/acp-session-state', () => ({ refreshAcpSessionState: vi.fn() }))
vi.mock('@fizz/acp', () => ({ createAcpSession: mocks.createAcpSession, abortAcpTurn: vi.fn() }))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number) => new Response(null, { status }), describeError: vi.fn(),
}))
const id = 'f66ea63d-5000-460a-b611-589cac238991'
function post(input: object) {
  return POST(new Request('http://local/api/conversations', { method: 'POST', body: JSON.stringify({ workspaceId: 'w', ...input }) }))
}
beforeEach(() => {
  vi.resetAllMocks()
  mocks.saveConversation.mockImplementation(input => {
    const conversation = { ...input, messages: [] }
    mocks.getConversation.mockReturnValue(conversation)
    return conversation
  })
})
describe('本地会话首次持久化', () => {
  it('兼容不传 ID 的旧客户端，拒绝非法地址', async () => {
    expect((await post({ id: 'draft:bad' })).status).toBe(400)
    expect(mocks.saveConversation).not.toHaveBeenCalled()
    expect((await (await post({})).json()).id).toHaveLength(36)
  })
  it('并发和丢回包重试复用同一空会话，不重启 ACP', async () => {
    mocks.createAcpSession.mockResolvedValue({ sessionId: 'external', options: [] })
    const input = { id, backend: 'acp', configId: 'agent' }
    const results = await Promise.all([post(input), post(input)])
    for (const result of [...results, await post(input)]) expect(await result.json()).toMatchObject({ id, acpSessionId: 'external' })
    expect(mocks.saveConversation).toHaveBeenCalledOnce()
    expect(mocks.createAcpSession).toHaveBeenCalledOnce()
  })
  it('只在复用空会话时标记需要配置对账，保留原值供客户端比较', async () => {
    const first = await (await post({ id, mcpServerIds: ['old'] })).json()
    expect(first).not.toHaveProperty('recoveryVersion')
    expect(await (await post({ id })).json()).toMatchObject({ id, recoveryVersion: expect.any(String), mcpServerIds: ['old'] })
    expect(mocks.saveConversation).toHaveBeenCalledOnce()
  })
  it('跨项目或已有消息时不覆盖会话', async () => {
    mocks.getConversation.mockReturnValue({ id, workspaceId: 'other', messages: [] })
    expect((await post({ id })).status).toBe(409)
    mocks.getConversation.mockReturnValue({ id, workspaceId: 'w', messages: [{}] })
    expect((await post({ id })).status).toBe(409)
    expect(mocks.saveConversation).not.toHaveBeenCalled()
  })
})
