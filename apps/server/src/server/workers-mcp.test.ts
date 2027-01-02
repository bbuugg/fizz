/** 防回归：fizz-workers MCP 按 token 绑定会话，工具清单与内置 worker_* 共用，执行前复核协作开关 / 轮次 / 工作区。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  getConversation: vi.fn(),
  getWorkspace: vi.fn(),
  buildOrchestrationHostedTools: vi.fn(),
  createCallbacks: vi.fn(() => ({}))
}))

vi.mock('./state', () => ({
  domain: {
    getConversation: mock.getConversation,
    getWorkspace: mock.getWorkspace
  }
}))
vi.mock('@fizz/acp', () => ({
  ACP_COLLABORATION_INSTRUCTIONS: 'worker instructions',
  acpWorkersAccess: vi.fn(),
  setAcpWorkersEndpoint: vi.fn()
}))
vi.mock('@fizz/tools', () => ({
  buildOrchestrationHostedTools: mock.buildOrchestrationHostedTools
}))
vi.mock('./orchestration', () => ({
  createOrchestrationToolCallbacks: mock.createCallbacks
}))
vi.mock('./chat-run', () => ({ findActiveByConversation: vi.fn(() => undefined) }))

import { workersMcpResponse } from './workers-mcp'

const access = { conversationId: 'conv', active: true, turnId: 'turn-1' }
const execute = vi.fn(async () => '[]')

async function call(method: string, params: object) {
  const response = await workersMcpResponse(new Request('http://localhost/_fizz/mcp/workers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  }), () => access)
  expect(response.status).toBe(200)
  return (await response.json() as { result: {
    tools?: { name: string; inputSchema?: Record<string, unknown> }[]
    isError?: boolean
    content?: { type: string; text?: string }[]
  } }).result
}

beforeEach(() => {
  vi.clearAllMocks()
  mock.getConversation.mockReturnValue({ id: 'conv', workspaceId: 'ws', collaborationEnabled: true })
  mock.getWorkspace.mockReturnValue({ id: 'ws', path: '/workspace' })
  mock.buildOrchestrationHostedTools.mockResolvedValue([
    {
      name: 'worker_list',
      description: 'List workers',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      execute
    }
  ])
})

describe('协作工具 MCP', () => {
  it('暴露与内置一致的 worker_* 工具定义', async () => {
    const list = await call('tools/list', {})
    expect(list.tools?.map((tool) => tool.name)).toEqual(['worker_list'])
    expect(list.tools?.[0]?.inputSchema).toEqual({
      type: 'object',
      properties: {},
      additionalProperties: false
    })
  })

  it('关闭协作开关、远端工作区或不在轮次内都拒绝执行', async () => {
    mock.getConversation.mockReturnValue({ id: 'conv', workspaceId: 'ws', collaborationEnabled: false })
    expect((await call('tools/call', { name: 'worker_list', arguments: {} })).content?.[0]?.text)
      .toContain('未开启协作')
    mock.getConversation.mockReturnValue({ id: 'conv', workspaceId: 'ws', collaborationEnabled: true })
    mock.getWorkspace.mockReturnValue({ id: 'ws', path: '/remote', remote: { hostId: 'h' } })
    expect((await call('tools/call', { name: 'worker_list', arguments: {} })).content?.[0]?.text)
      .toContain('远端工作区')
    mock.getWorkspace.mockReturnValue({ id: 'ws', path: '/workspace' })
    const inactive = await workersMcpResponse(new Request('http://localhost/_fizz/mcp/workers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'worker_list', arguments: {} } })
    }), () => ({ ...access, active: false }))
    const result = (await inactive.json() as { result: { isError?: boolean; content?: { text: string }[] } }).result
    expect(result.isError).toBe(true)
    expect(result.content?.[0]?.text).toContain('轮次')
    expect(execute).not.toHaveBeenCalled()
  })

  it('轮次变化 / 撤销后拒绝迟到调用；正常时返回工具结果', async () => {
    const ok = await call('tools/call', { name: 'worker_list', arguments: {} })
    expect(ok.isError).toBeUndefined()
    expect(ok.content?.[0]?.text).toBe('[]')
    expect(execute).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ abortSignal: expect.any(AbortSignal) })
    )

    let live: typeof access | undefined = access
    const listImpl = mock.buildOrchestrationHostedTools.getMockImplementation()!
    mock.buildOrchestrationHostedTools.mockImplementationOnce(async (...args: unknown[]) => {
      const tools = await listImpl(...args)
      live = { ...access, turnId: 'turn-2' }
      return tools
    })
    const response = await workersMcpResponse(new Request('http://localhost/_fizz/mcp/workers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'worker_list', arguments: {} } })
    }), () => live)
    const result = await response.json() as { result: { isError?: boolean } }
    expect(result.result.isError).toBe(true)
  })
})
