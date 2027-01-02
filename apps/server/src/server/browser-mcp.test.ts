/** 防回归：内部浏览器 MCP 按 token 绑定会话，工具清单 / 原始 schema / 图片内容从 Playwright MCP 桥接原样透传，执行前复核轮次 / 开关 / 运行时状态，成功执行后广播 browser:active 供前端自动挂面板。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mock = vi.hoisted(() => ({
  getConversation: vi.fn(),
  getWorkspace: vi.fn(),
  emitServerEvent: vi.fn(),
  browserRuntimeInfo: vi.fn(),
  listBrowserMcpTools: vi.fn(),
  executeTool: vi.fn()
}))
vi.mock('./state', () => ({
  emitServerEvent: mock.emitServerEvent,
  domain: {
    getConversation: mock.getConversation,
    getWorkspace: mock.getWorkspace
  }
}))
vi.mock('@fizz/acp', () => ({ acpBrowserAccess: vi.fn(), setAcpBrowserEndpoint: vi.fn() }))
vi.mock('@fizz/tools', () => ({
  browserRuntimeInfo: mock.browserRuntimeInfo,
  listBrowserMcpTools: mock.listBrowserMcpTools,
  resolveBrowserChannel: () => 'bundled'
}))
import { browserMcpResponse } from './browser-mcp'

const access = { conversationId: 'conv', active: true, turnId: 'turn-1' }

async function call(method: string, params: object) {
  const response = await browserMcpResponse(new Request('http://localhost/_fizz/mcp/browser', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  }), () => access)
  expect(response.status).toBe(200)
  return (await response.json() as { result: {
    tools?: { name: string; annotations?: { readOnlyHint?: boolean }; inputSchema?: Record<string, unknown> }[]
    isError?: boolean
    content?: ({ type: string; text?: string; data?: string; mimeType?: string })[]
  } }).result
}

beforeEach(() => {
  vi.clearAllMocks()
  mock.getConversation.mockReturnValue({ id: 'conv', workspaceId: 'ws', browserSettings: { enabled: true, channel: 'bundled' } })
  mock.getWorkspace.mockReturnValue({ id: 'ws', path: '/workspace' })
  mock.browserRuntimeInfo.mockReturnValue({ installed: true })
  mock.executeTool.mockResolvedValue('snapshot ok')
  mock.listBrowserMcpTools.mockImplementation(async () => ({
    source: 'playwright-mcp',
    errors: [],
    tools: [{
      name: 'browser_snapshot',
      description: 'Snapshot',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true, openWorldHint: true },
      execute: mock.executeTool
    }]
  }))
})

describe('内部浏览器 MCP', () => {
  it('即使会话缺席也能发现工具；执行时按当前状态复核', async () => {
    mock.getConversation.mockReturnValue(undefined)
    const list = await call('tools/list', {})
    expect(list.tools?.map((tool) => tool.name)).toEqual(['browser_snapshot', 'send_browser_screenshot'])
    const screenshot = await call('tools/call', { name: 'send_browser_screenshot', arguments: {} })
    expect(screenshot.isError).toBe(true)
    expect(screenshot.content?.[0]?.text).toContain('会话不存在')
    expect(list.tools?.[0]?.inputSchema).toEqual({
      type: 'object',
      properties: {},
      additionalProperties: false
    })
    expect(list.tools?.[0]?.annotations?.readOnlyHint).toBe(true)
    const disabled = await call('tools/call', { name: 'browser_snapshot', arguments: {} })
    expect(disabled.isError).toBe(true)
    expect(disabled.content?.[0]?.text).toContain('会话不存在')
    expect(mock.executeTool).not.toHaveBeenCalled()
  })

  it('关闭浏览器开关、未安装运行时或不在轮次内都拒绝调用', async () => {
    mock.getConversation.mockReturnValue({ id: 'conv', workspaceId: 'ws', browserSettings: { enabled: false } })
    expect((await call('tools/call', { name: 'browser_snapshot', arguments: {} })).content?.[0]?.text).toContain('未开启浏览器')
    mock.getConversation.mockReturnValue({ id: 'conv', workspaceId: 'ws', browserSettings: { enabled: true, channel: 'bundled' } })
    mock.browserRuntimeInfo.mockReturnValue({ installed: false })
    expect((await call('tools/call', { name: 'browser_snapshot', arguments: {} })).content?.[0]?.text).toContain('尚未安装')
    mock.browserRuntimeInfo.mockReturnValue({ installed: true })
    const inactive = await browserMcpResponse(new Request('http://localhost/_fizz/mcp/browser', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browser_snapshot', arguments: {} } })
    }), () => ({ ...access, active: false }))
    const result = (await inactive.json() as { result: { isError?: boolean; content?: { text: string }[] } }).result
    expect(result.isError).toBe(true)
    expect(result.content?.[0]?.text).toContain('轮次')
    expect(mock.executeTool).not.toHaveBeenCalled()
    expect(mock.emitServerEvent).not.toHaveBeenCalled()
  })

  it('开启后经共用执行层返回工具结果，并把多模态内容原样透传', async () => {
    const result = await call('tools/call', { name: 'browser_snapshot', arguments: {} })
    expect(result.isError).toBeUndefined()
    expect(result.content?.[0]?.text).toBe('snapshot ok')
    expect(mock.executeTool).toHaveBeenCalledWith(
      {},
      expect.objectContaining({ abortSignal: expect.any(AbortSignal) })
    )
    expect(mock.emitServerEvent).toHaveBeenCalledWith({ type: 'browser:active', conversationId: 'conv' })

    mock.executeTool.mockResolvedValue({
      type: 'tool-content',
      content: [
        { type: 'text', text: 'Saved screenshot' },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' }
      ]
    })
    const shot = await call('tools/call', { name: 'browser_snapshot', arguments: { fullPage: true } })
    expect(shot.content).toEqual([
      { type: 'text', text: 'Saved screenshot' },
      { type: 'image', data: 'AAAA', mimeType: 'image/png' }
    ])
  })

  it.each(['ended', 'next-turn', 'revoked'] as const)('等待工具清单后重新核验原轮次：%s', async (change) => {
    let live: typeof access | undefined = access
    const list = mock.listBrowserMcpTools.getMockImplementation()!
    mock.listBrowserMcpTools.mockImplementation(async (...args) => {
      const result = await list(...args)
      live = change === 'revoked' ? undefined : change === 'ended'
        ? { ...access, active: false } : { ...access, turnId: 'turn-2' }
      return result
    })
    const response = await browserMcpResponse(new Request('http://localhost/_fizz/mcp/browser', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'browser_snapshot', arguments: {} } })
    }), () => live)
    const result = await response.json() as { result: { isError?: boolean } }
    expect(result.result.isError).toBe(true)
    expect(mock.executeTool).not.toHaveBeenCalled()
  })

  it('关闭浏览器的调用（browser_close）不触发面板弹出，执行失败也不触发', async () => {
    const list = mock.listBrowserMcpTools.getMockImplementation()!
    mock.listBrowserMcpTools.mockResolvedValue({
      source: 'playwright-mcp',
      errors: [],
      tools: ['browser_close', 'browser_click'].map((name) => ({
        name,
        description: name,
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, openWorldHint: true },
        execute: mock.executeTool
      }))
    })
    await call('tools/call', { name: 'browser_close', arguments: {} })
    expect(mock.executeTool).toHaveBeenCalledTimes(1)
    expect(mock.emitServerEvent).not.toHaveBeenCalled()

    mock.executeTool.mockRejectedValueOnce(new Error('click failed'))
    const failed = await call('tools/call', { name: 'browser_click', arguments: {} })
    expect(failed.isError).toBe(true)
    expect(mock.emitServerEvent).not.toHaveBeenCalled()
    mock.listBrowserMcpTools.mockImplementation(list)
  })

  it('Playwright MCP 拉不起来时把降级信息写日志，但工具清单仍可用', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    mock.listBrowserMcpTools.mockResolvedValue({
      source: 'builtin',
      errors: ['MCP[playwright-mcp] spawn npx ENOENT'],
      tools: []
    })
    const list = await call('tools/list', {})
    expect(list.tools).toEqual([])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('falling back to built-in browser tools'))
    warn.mockRestore()
  })
})
