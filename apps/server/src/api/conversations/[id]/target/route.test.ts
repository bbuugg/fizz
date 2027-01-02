/** 防回归：切 Agent 复用轮次启动锁、先恢复旧历史、不提前启动新进程；运行中保持原目标。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({ get: vi.fn(), set: vi.fn(), reserve: vi.fn(), release: vi.fn(),
  recover: vi.fn(), model: vi.fn() }))
vi.mock('@fizz/acp', () => ({ setAcpSessionModel: mock.model }))
vi.mock('@fizz/tools', () => ({ browserSessions: { close: vi.fn() } }))
vi.mock('@/lib/server/state', () => ({ domain: { getConversation: mock.get, setConversationTarget: mock.set } }))
vi.mock('@/lib/server/conversation-create-fields', () => import('../../../../server/conversation-create-fields'))
vi.mock('@/lib/server/acp-mcp', () => ({ acpMcpServers: vi.fn() }))
vi.mock('@/lib/server/acp-session-state', () => ({ refreshAcpSessionState: vi.fn() }))
vi.mock('@/lib/server/acp-session-recovery', () => ({ recoverAcpConversation: mock.recover }))
vi.mock('@/lib/server/chat-run', () => ({ reserveConversationRunStart: mock.reserve, releaseConversationRunStart: mock.release }))
vi.mock('@/app/api/_lib/auth', () => ({ parseJsonBody: (request: Request) => request.json(),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
  describeError: (error: Error) => ({ status: 400, message: error.message }),
}))
import { PATCH } from './route'
import { recoveryVersion } from '../../../../server/conversation-create-fields'
import type { AgentConversation } from '@fizz/workspace/conversation-types'

const before: AgentConversation = {
  id: 'conv', workspaceId: 'ws', title: '', createdAt: 1, updatedAt: 1,
  backend: 'builtin', configId: 'model', messages: [], unifiedTimeline: true,
}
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

describe('首发恢复的条件写入', () => {
  const recover = (version: string) => PATCH(new Request('http://localhost/api/conversations/conv/target', {
    method: 'PATCH', body: JSON.stringify({ recoveryVersion: version, mcpServerIds: ['new'] }),
  }), { params: Promise.resolve({ id: 'conv' }) })

  it('空会话已被另一个客户端修改或写入消息时不覆盖，即使 updatedAt 未变', async () => {
    const version = recoveryVersion(before)
    for (const change of [{ mcpServerIds: ['other'] }, { messages: [{}] }]) {
      mock.get.mockReturnValue({ ...before, ...change })
      expect((await recover(version)).status).toBe(409)
    }
    expect(mock.set).not.toHaveBeenCalled()
  })

  it('已有轮次启动时不改配置，不释放他人的启动锁', async () => {
    mock.reserve.mockReturnValue(false)
    expect((await recover(recoveryVersion(before))).status).toBe(409)
    expect(mock.set).not.toHaveBeenCalled()
    expect(mock.release).not.toHaveBeenCalled()
  })

  it('版本匹配才应用修改，版本不作为配置写入', async () => {
    const version = recoveryVersion(before)
    mock.set.mockReturnValue({ ...before, mcpServerIds: ['new'] })
    expect((await recover(version)).ok).toBe(true)
    expect(mock.set).toHaveBeenCalledExactlyOnceWith('conv', { mcpServerIds: ['new'] })
    expect(mock.release).toHaveBeenCalledExactlyOnceWith('conv')
  })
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
  it('领域校验失败仍释放启动位', async () => {
    mock.set.mockImplementationOnce(() => { throw new Error('remote workspace') })
    expect((await patch()).status).toBe(400)
    expect(mock.release).toHaveBeenCalledWith('conv')
  })
})
