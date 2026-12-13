/** 防回归：切 Agent 复用轮次启动锁、先恢复旧历史、不提前启动新进程；运行中保持原目标。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), reserve: vi.fn(), release: vi.fn(),
  recover: vi.fn(), model: vi.fn() }))
vi.mock('@fizz/acp', () => ({ setAcpSessionModel: mock.model }))
vi.mock('@fizz/tools', () => ({ browserSessions: { close: vi.fn() } }))
vi.mock('@/lib/server/state', () => ({ domain: { getConversation: mock.get, setConversationTarget: mock.set } }))
vi.mock('@/lib/server/acp-mcp', () => ({ acpMcpServers: vi.fn() }))
vi.mock('@/lib/server/acp-session-state', () => ({ refreshAcpSessionState: vi.fn() }))
vi.mock('@/lib/server/acp-session-recovery', () => ({ recoverAcpConversation: mock.recover }))
vi.mock('@/lib/server/chat-run', () => ({ reserveConversationRunStart: mock.reserve, releaseConversationRunStart: mock.release }))
vi.mock('@/app/api/_lib/auth', () => ({ parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
  describeError: (error: Error) => ({ status: 400, message: error.message }),
}))
import { PATCH } from './route'

const before = { id: 'conv', backend: 'builtin', configId: 'model', messages: [], unifiedTimeline: true }
const next = { ...before, backend: 'acp', configId: 'agent' }
const patch = () => PATCH(new Request('http://localhost/api/conversations/conv/target', {
  method: 'PATCH', body: JSON.stringify({ backend: 'acp', configId: 'agent', modelId: 'model' }),
}), { params: Promise.resolve({ id: 'conv' }) })

beforeEach(() => {
  vi.resetAllMocks()
  mock.get.mockReturnValue(before)
  mock.set.mockReturnValue(next)
  mock.reserve.mockReturnValue(true)
})

describe('切换 Agent 目标', () => {
  it('当前轮仍在启动 / 运行时返回 409，不改配置、不启动 Agent', async () => {
    mock.reserve.mockReturnValue(false)
    expect((await patch()).status).toBe(409)
    expect(mock.set).not.toHaveBeenCalled()
    expect(mock.model).not.toHaveBeenCalled()
    expect(mock.release).not.toHaveBeenCalled()
  })
  it('空闲切换返回权威目标和完整时间线，实际发送前不启动 Agent', async () => {
    const response = await patch()
    expect(await response.json()).toEqual({ conversation: next })
    expect(mock.reserve).toHaveBeenCalledWith('conv')
    expect(mock.model).not.toHaveBeenCalled()
    expect(mock.release).toHaveBeenCalledExactlyOnceWith('conv')
  })
  it('旧 ACP 先迁入历史，再锁住切换；旧历史失败不能丢掉原绑定', async () => {
    mock.get.mockReturnValue({ ...before, backend: 'acp', configId: 'old', acpSessionId: 'old-session', unifiedTimeline: undefined })
    mock.recover.mockRejectedValueOnce(new Error('history unavailable'))
    expect((await patch()).status).toBe(400)
    expect(mock.recover).toHaveBeenCalledWith('old', 'conv')
    expect(mock.set).not.toHaveBeenCalled()
  })
  it('领域校验失败仍释放启动位', async () => {
    mock.set.mockImplementationOnce(() => { throw new Error('remote workspace') })
    expect((await patch()).status).toBe(400)
    expect(mock.release).toHaveBeenCalledWith('conv')
  })
})
