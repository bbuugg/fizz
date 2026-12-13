/**
 * 防回归：旧重启入口不得打断生成 / 等答复；重启与历史恢复必须共享锁和回放，
 * 恢复期间也不能抢开新一轮。所有进程、领域存储和运行态均 mock，不启动服务器。
 * 普通刷新已有快照的活会话不能重启进程；显式重启、进程退出或快照缺失仍走恢复。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentChatMessage } from '@fizz/contracts/types'

const mock = vi.hoisted(() => ({
  abort: vi.fn(), replay: vi.fn(), conversation: vi.fn(), workspace: vi.fn(),
  resolveAgent: vi.fn(), extension: vi.fn(), refresh: vi.fn(), active: vi.fn(),
  reserve: vi.fn(), release: vi.fn(), getTranscript: vi.fn(), setTranscript: vi.fn(),
  carryIds: vi.fn(), carryErrors: vi.fn(), carryDurations: vi.fn(),
  processes: vi.fn(),
}))
vi.mock('@fizz/acp', () => ({ abortAcpTurn: mock.abort, replayAcpSession: mock.replay, listAcpProcesses: mock.processes }))
vi.mock('@/lib/server/state', () => ({ domain: {
  getConversation: mock.conversation, getWorkspace: mock.workspace, resolveAcpAgent: mock.resolveAgent,
  adoptAcpTimeline: vi.fn(),
  listMcpServers: () => [],
} }))
vi.mock('@/lib/server/acp-extension', () => ({ ensurePiConfirmExtension: mock.extension }))
vi.mock('@/lib/server/acp-session-state', () => ({ refreshAcpSessionState: mock.refresh }))
vi.mock('@/lib/server/acp-mcp', () => ({ acpMcpServers: () => [] }))
vi.mock('@/lib/server/chat-run', () => ({
  findActiveByConversation: mock.active, summarize: (run: unknown) => run,
  reserveConversationRunStart: mock.reserve, releaseConversationRunStart: mock.release,
}))
vi.mock('@/lib/server/acp-transcripts', () => ({
  getAcpTranscript: mock.getTranscript, setAcpTranscript: mock.setTranscript,
  carryOverIds: mock.carryIds, carryOverErrors: mock.carryErrors, carryOverDurations: mock.carryDurations,
  acpTranscriptView: (_id: string, run: unknown) => ({ messages: mock.getTranscript() ?? [], run }),
}))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: async (request: Request) => request.json(),
  describeError: (err: unknown) => ({ status: 500, message: err instanceof Error ? err.message : String(err) }),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}))
import { POST } from './route'
import { GET } from '../transcript/route'

const params = () => ({ params: Promise.resolve({ id: 'agent' }) })
const restart = () => POST(new Request('http://localhost/api/acp/agents/agent/restart', {
  method: 'POST', body: JSON.stringify({ conversationId: 'conv' }),
}), params())
const reload = () => GET(new Request('http://localhost/api/acp/agents/agent/transcript?conversationId=conv&sessionId=session&cwd=/workspace'), params())
const messages: AgentChatMessage[] = [{ id: 'u', role: 'user', parts: [{ type: 'text', text: '问题' }], createdAt: 1 }]

beforeEach(() => {
  vi.resetAllMocks()
  mock.conversation.mockReturnValue({ id: 'conv', backend: 'acp', configId: 'agent', workspaceId: 'ws', acpSessionId: 'session' })
  mock.workspace.mockReturnValue({ id: 'ws', path: '/workspace' })
  mock.resolveAgent.mockReturnValue({ id: 'agent', name: 'Mock', command: 'mock-agent', args: [] })
  mock.reserve.mockReturnValue(true)
  mock.processes.mockReturnValue([])
  mock.replay.mockResolvedValue(messages.map((message) => ({ ...message })))
  let snapshot: AgentChatMessage[] | undefined
  mock.getTranscript.mockImplementation(() => snapshot)
  mock.setTranscript.mockImplementation((_id: string, value: AgentChatMessage[]) => { snapshot = value })
})

describe('ACP · 统一会话恢复', () => {
  it('统一历史与 Agent 进程无关，新目标尚未建 session 也可刷新历史', async () => {
    mock.conversation.mockReturnValue({ id: 'conv', backend: 'acp', configId: 'agent', workspaceId: 'ws',
      unifiedTimeline: true, messages })
    expect(await (await reload()).json()).toEqual({ messages, run: null })
    expect(mock.replay).not.toHaveBeenCalled()
    expect(mock.reserve).not.toHaveBeenCalled()
  })
  it('重启一个 Agent 不覆盖其他 Agent 的统一时间线', async () => {
    mock.conversation.mockReturnValue({ id: 'conv', backend: 'acp', configId: 'agent', workspaceId: 'ws',
      acpSessionId: 'session', unifiedTimeline: true, messages })
    mock.setTranscript('conv', messages)
    mock.setTranscript.mockClear()
    mock.replay.mockResolvedValue([])
    expect((await restart()).status).toBe(200)
    expect(mock.replay).toHaveBeenCalledTimes(1)
    expect(mock.setTranscript).not.toHaveBeenCalled()
  })
  const live = { agentId: 'agent', conversationId: 'conv', sessionId: 'session', alive: true }

  it('空闲会话连续刷新直接取快照，不重启已有进程或占用发送启动位', async () => {
    mock.processes.mockReturnValue([live])
    mock.setTranscript('conv', messages)
    mock.setTranscript.mockClear()
    for (let i = 0; i < 2; i++) {
      expect(await (await reload()).json()).toEqual({ messages, run: null })
    }
    expect(mock.replay).not.toHaveBeenCalled()
    expect(mock.extension).not.toHaveBeenCalled()
    expect(mock.reserve).not.toHaveBeenCalled()
    expect(mock.setTranscript).not.toHaveBeenCalled()
  })

  it('空历史也是有效快照，不能因此重启活会话', async () => {
    mock.processes.mockReturnValue([live])
    mock.setTranscript('conv', [])
    expect(await (await reload()).json()).toEqual({ messages: [], run: null })
    expect(mock.replay).not.toHaveBeenCalled()
  })

  it.each([
    { ...live, alive: false },
    { ...live, agentId: 'other-agent' },
    { ...live, conversationId: 'other-conv' },
    { ...live, sessionId: 'old-session' },
    { ...live, sessionId: null },
  ])('进程退出或绑定不匹配时仍恢复：%j', async (process) => {
    mock.processes.mockReturnValue([process])
    mock.setTranscript('conv', messages)
    expect((await reload()).status).toBe(200)
    expect(mock.replay).toHaveBeenCalledTimes(1)
  })

  it('活进程没有历史快照时仍回放完整历史，不把缺失视为无消息', async () => {
    mock.processes.mockReturnValue([live])
    expect(await (await reload()).json()).toEqual({ messages, run: null })
    expect(mock.replay).toHaveBeenCalledTimes(1)
  })

  it('用户显式重启不能因有活进程和快照就跳过', async () => {
    mock.processes.mockReturnValue([live])
    mock.setTranscript('conv', messages)
    expect((await restart()).status).toBe(200)
    expect(mock.replay).toHaveBeenCalledTimes(1)
    expect(mock.reserve).toHaveBeenCalledTimes(1)
  })

  it('显式重启期间的刷新要等待新快照，不能提前返回旧进程的快照', async () => {
    mock.processes.mockReturnValue([live])
    mock.setTranscript('conv', [])
    let complete!: (value: AgentChatMessage[]) => void
    mock.replay.mockImplementation(() => new Promise<AgentChatMessage[]>((resolve) => { complete = resolve }))
    const first = restart()
    await vi.waitFor(() => expect(mock.replay).toHaveBeenCalledTimes(1))
    let reloaded = false
    const second = reload().then((response) => { reloaded = true; return response })
    await vi.waitFor(() => expect(mock.conversation).toHaveBeenCalledTimes(2))
    const returnedEarly = reloaded
    complete(messages)
    const responses = await Promise.all([first, second])
    expect(returnedEarly).toBe(false)
    expect(await responses[1].json()).toEqual({ messages, run: null })
    expect(mock.replay).toHaveBeenCalledTimes(1)
  })

  it.each(['生成中', '等待用户答复'])('%s时旧重启接口拒绝请求，不能杀进程', async () => {
    mock.active.mockReturnValue({ requestId: 'run', status: 'running' })
    const response = await restart()
    expect(response.status).toBe(409)
    expect(mock.abort).not.toHaveBeenCalled()
    expect(mock.replay).not.toHaveBeenCalled()
  })

  it('运行中重新加载只取快照，不启动回放或补装扩展', async () => {
    const run = { requestId: 'run', status: 'running' }
    mock.active.mockReturnValue(run)
    mock.setTranscript('conv', messages)
    expect(await (await reload()).json()).toEqual({ messages, run })
    expect(mock.replay).not.toHaveBeenCalled()
    expect(mock.extension).not.toHaveBeenCalled()
    expect(mock.reserve).not.toHaveBeenCalled()
  })

  it('重启和重新加载并发只回放一次，结果同步到历史快照', async () => {
    const completions: Array<(value: AgentChatMessage[]) => void> = []
    mock.replay.mockImplementation(() => new Promise<AgentChatMessage[]>((resolve) => { completions.push(resolve) }))
    const first = restart()
    await vi.waitFor(() => expect(mock.replay).toHaveBeenCalledTimes(1))
    const second = reload()
    await vi.waitFor(() => expect(mock.conversation).toHaveBeenCalledTimes(2))
    for (const complete of completions) complete(messages)
    const responses = await Promise.all([first, second])
    expect(responses.map((response) => response.status)).toEqual([200, 200])
    expect(await responses[1].json()).toEqual({ messages, run: null })
    expect(mock.abort).not.toHaveBeenCalled()
    expect(mock.replay).toHaveBeenCalledTimes(1)
    expect(mock.reserve).toHaveBeenCalledTimes(1)
    expect(mock.release).toHaveBeenCalledTimes(1)
    expect(mock.extension).toHaveBeenCalledTimes(1)
  })

  it('重新加载同样补装权限扩展，并使用会话记录中的路径和 session', async () => {
    mock.conversation.mockReturnValue({ id: 'conv', backend: 'acp', configId: 'agent', workspaceId: 'ws', acpSessionId: 'authoritative-session' })
    expect((await reload()).status).toBe(200)
    expect(mock.extension).toHaveBeenCalledWith(expect.objectContaining({ id: 'agent' }), '/workspace')
    expect(mock.replay).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'authoritative-session', workspacePath: '/workspace' }))
    expect(mock.refresh).toHaveBeenCalledWith('conv', 'agent')
  })

  it('启动位已被下一轮占用时拒绝恢复，不能 teardown 正在准备的进程', async () => {
    mock.reserve.mockReturnValue(false)
    expect((await reload()).status).toBe(409)
    expect(mock.replay).not.toHaveBeenCalled()
    expect(mock.release).not.toHaveBeenCalled()
  })

  it('缺少工作区时先报错，保留原进程和快照', async () => {
    mock.workspace.mockReturnValue(undefined)
    mock.setTranscript('conv', messages)
    mock.setTranscript.mockClear()
    const response = await restart()
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('工作区') })
    expect(mock.abort).not.toHaveBeenCalled()
    expect(mock.replay).not.toHaveBeenCalled()
    expect(mock.setTranscript).not.toHaveBeenCalled()
  })

  it('恢复失败释放锁，旧历史不丢，随后可以重试', async () => {
    mock.setTranscript('conv', messages)
    mock.setTranscript.mockClear()
    mock.replay.mockRejectedValueOnce(new Error('session missing'))
    const failed = await reload()
    expect(failed.status).toBe(500)
    expect(await failed.json()).toMatchObject({ error: expect.stringContaining('session missing') })
    expect(mock.setTranscript).not.toHaveBeenCalled()
    expect(mock.release).toHaveBeenCalledTimes(1)
    expect((await reload()).status).toBe(200)
    expect(mock.replay).toHaveBeenCalledTimes(2)
  })

  it('空闲恢复占用与发送相同的启动位，直到回放收尾再释放', async () => {
    let reserved = false
    mock.reserve.mockImplementation(() => {
      if (reserved) return false
      reserved = true
      return true
    })
    mock.release.mockImplementation(() => { reserved = false })
    let complete!: (value: AgentChatMessage[]) => void
    mock.replay.mockImplementation(() => new Promise<AgentChatMessage[]>((resolve) => { complete = resolve }))
    const pending = reload()
    await vi.waitFor(() => expect(mock.replay).toHaveBeenCalledTimes(1))
    const canStart = mock.reserve('conv')
    complete(messages)
    await pending
    expect(canStart).toBe(false)
    expect(mock.reserve('conv')).toBe(true)
  })
})
