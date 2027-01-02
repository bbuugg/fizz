/** 防回归：单项配置保存不能重置其它用户选择，旧 Agent 与异步迟到请求不得污染当前绑定。全程 mock。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentConversation } from '@fizz/workspace/conversation-types'
import type { AcpConfigOptionState } from '@fizz/acp/session-types'

const mock = vi.hoisted(() => ({
  conversation: vi.fn(), save: vi.fn(), snapshot: vi.fn(), setOption: vi.fn(), refresh: vi.fn(),
}))
vi.mock('@fizz/acp', () => ({
  getAcpSessionSnapshot: mock.snapshot, setAcpSessionConfigOption: mock.setOption,
  setAcpSessionConfigListener: vi.fn(),
}))
vi.mock('@/lib/server/state', () => ({ domain: {
  getConversation: mock.conversation, setAcpSessionState: mock.save,
  getWorkspace: () => ({ id: 'ws', path: '/workspace' }),
  listAcpAgents: () => [{ id: 'agent', name: 'Agent', command: 'mock', args: [] }],
  listMcpServers: () => [],
} }))
vi.mock('@/lib/server/acp-mcp', () => ({ acpMcpServers: () => [] }))
vi.mock('@/lib/server/acp-session-state', async () => ({
  ...await import('../../../../../server/acp-session-state'), refreshAcpSessionState: mock.refresh,
}))
vi.mock('@/app/api/_lib/auth', () => ({
  parseJsonBody: async (request: Request) => request.json(),
  jsonError: (status: number, error: string) => Response.json({ error }, { status }),
}))
import { POST } from './route'

const permission = (current = 'ask'): AcpConfigOptionState => ({
  configId: 'permission', name: 'Permission', kind: 'select', current,
  options: [{ value: 'ask', name: 'Ask' }, { value: 'yolo', name: 'Bypass' }],
})
const multitask = (current: boolean): AcpConfigOptionState => ({
  configId: 'multitask', name: 'Multitask', kind: 'boolean', current, options: [],
})
let conversation: AgentConversation
const change = (value: string | boolean = 'yolo', configId = 'permission') => POST(new Request('http://localhost/config-option', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ conversationId: 'conv', configId, value }),
}), { params: Promise.resolve({ id: 'agent' }) })

beforeEach(() => {
  vi.resetAllMocks()
  conversation = {
    id: 'conv', workspaceId: 'ws', title: 'Conversation', backend: 'acp', configId: 'agent',
    messages: [], createdAt: 0, updatedAt: 0, acpSessionId: 'session', modelId: 'model',
    acpOptions: { options: [permission(), multitask(true)] },
  }
  mock.conversation.mockImplementation(() => conversation)
  mock.snapshot.mockReturnValue({ options: [permission('yolo'), multitask(false)], configOptionsKnown: true })
  mock.setOption.mockResolvedValue({ ok: true })
})

describe('ACP 通用配置保存', () => {
  it('只替换用户修改项，其它项保留已存选择而非进程恢复的默认值', async () => {
    expect(await (await change()).json()).toEqual({ ok: true })
    expect(mock.save).toHaveBeenCalledWith('conv', { acpOptions: { options: [permission('yolo'), multitask(true)] } })
    expect(mock.setOption).toHaveBeenCalledWith('agent', 'conv', 'permission', 'yolo', expect.objectContaining({
      modelId: 'model', loadSessionId: 'session', workspacePath: '/workspace',
    }))
  })

  it('合并读取完成时的最新意图，不用请求开始时的旧快照', async () => {
    mock.setOption.mockImplementation(async () => {
      conversation = { ...conversation, acpOptions: { options: [permission(), multitask(false)] } }
      return { ok: true }
    })
    await change()
    expect(mock.save).toHaveBeenCalledWith('conv', { acpOptions: { options: [permission('yolo'), multitask(false)] } })
  })

  it.each(['other', 'builtin', 'missing'])('拒绝 %s 绑定的旧请求，不能操作仍存活的旧 Agent', async (kind) => {
    if (kind === 'other') conversation = { ...conversation, configId: 'other' }
    if (kind === 'builtin') conversation = { ...conversation, backend: 'builtin' }
    if (kind === 'missing') mock.conversation.mockReturnValue(null)
    expect((await change()).status).toBe(kind === 'missing' ? 404 : 409)
    expect(mock.setOption).not.toHaveBeenCalled()
    expect(mock.save).not.toHaveBeenCalled()
  })

  it('请求在途时切换 Agent，完成后也不能写入新绑定', async () => {
    mock.setOption.mockImplementation(async () => {
      conversation = { ...conversation, configId: 'other' }
      return { ok: true }
    })
    expect((await change()).status).toBe(409)
    expect(mock.save).not.toHaveBeenCalled()
    expect(mock.refresh).not.toHaveBeenCalled()
  })

  it('请求在途时删除会话，不再保存结果', async () => {
    mock.setOption.mockImplementation(async () => { mock.conversation.mockReturnValue(null); return { ok: true } })
    expect((await change()).status).toBe(404)
    expect(mock.save).not.toHaveBeenCalled()
  })

  it('boolean false 原样保存，失败则不保存', async () => {
    await change(false, 'multitask')
    expect(mock.save).toHaveBeenCalledWith('conv', { acpOptions: { options: [permission(), multitask(false)] } })
    mock.save.mockClear()
    mock.setOption.mockResolvedValue({ ok: false, error: 'rejected' })
    expect(await (await change()).json()).toEqual({ ok: false, error: 'rejected' })
    expect(mock.save).not.toHaveBeenCalled()
  })
})
