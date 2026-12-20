/**
 * 防回归：内置浏览器由最新 `@playwright/mcp` 经 CDP 驱动。
 *
 * 覆盖：启动参数（latest / cdp-endpoint / 全量 caps / idle-timeout / image-responses）、
 * 危险工具过滤、会话复用与关闭清理、工具结果转换（含图片透传）、错误抛出、
 * 标签/视口/配色同步、浏览器关闭工具、以及 MCP 拉不起来时的旧工具回退。
 * 不起真实进程（connectMcpClient 与 engine 全部 mock）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { McpContentPart } from '@fizz/mcp'
import type { BrowserToolOptions } from './tools'

const mocks = vi.hoisted(() => ({
  connectMcpClient: vi.fn(),
  prepareBrowserCdpEndpoint: vi.fn(),
  ensureBrowserSession: vi.fn(),
  browserSessionsHas: vi.fn(),
  browserSessionsClose: vi.fn(),
  browserSessionsGet: vi.fn(),
  subscribeBrowser: vi.fn()
}))

vi.mock('@fizz/mcp', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@fizz/mcp')>()
  return { ...actual, connectMcpClient: mocks.connectMcpClient }
})

vi.mock('./engine', () => ({
  browserSessions: {
    has: mocks.browserSessionsHas,
    close: mocks.browserSessionsClose,
    get: mocks.browserSessionsGet
  },
  ensureBrowserSession: mocks.ensureBrowserSession,
  prepareBrowserCdpEndpoint: mocks.prepareBrowserCdpEndpoint,
  subscribeBrowser: mocks.subscribeBrowser
}))

import {
  buildBrowserToolSet,
  closeAllBrowserBridges,
  listBrowserMcpTools
} from './playwright-mcp'

const ENDPOINT = 'http://127.0.0.1:40123'
const WORKSPACE = 'C:\\workspace'

function toolDef(name: string, description = name) {
  return {
    name,
    description,
    inputSchema: {
      type: 'object' as const,
      properties: { target: { type: 'string' } },
      required: ['target'],
      additionalProperties: false
    },
    annotations: { readOnlyHint: false, openWorldHint: true }
  }
}

function fakeHandle(tools = [toolDef('browser_navigate')]) {
  const callTool = vi.fn(
    async (
      _name: string,
      _args: Record<string, unknown> = {}
    ): Promise<{ content: McpContentPart[]; isError: boolean }> => ({
      content: [{ type: 'text', text: 'ok' }],
      isError: false
    })
  )
  const handle = {
    closed: false,
    stderrTail: () => '',
    listTools: vi.fn(async () => tools),
    callTool,
    close: vi.fn(async () => undefined)
  }
  mocks.connectMcpClient.mockResolvedValue(handle)
  return handle
}

interface FakeState {
  activeTab: number
  tabs: { id: number; title: string; url: string }[]
  url: string
}

function fakeSession(override?: FakeState) {
  const state: FakeState = override ?? {
    activeTab: 1,
    tabs: [{ id: 1, title: '', url: 'https://example.com' }],
    url: 'https://example.com'
  }
  const session = {
    agent: vi.fn(async (...args: unknown[]) => {
      const run = args[2] as () => Promise<unknown>
      return await run()
    }),
    state: vi.fn(() => state),
    syncExternalTabs: vi.fn(async () => undefined),
    syncExternalViewport: vi.fn(async () => undefined),
    syncExternalScheme: vi.fn()
  }
  mocks.ensureBrowserSession.mockResolvedValue(session)
  return session
}

function opts(overrides: Partial<BrowserToolOptions> = {}): BrowserToolOptions {
  return {
    channel: () => 'bundled',
    conversationId: 'conv-1',
    workspacePath: WORKSPACE,
    ...overrides
  }
}

let closedListeners: Array<(event: { type: string; reason?: string }) => void> = []

beforeEach(() => {
  vi.clearAllMocks()
  closedListeners = []
  mocks.prepareBrowserCdpEndpoint.mockResolvedValue(ENDPOINT)
  mocks.browserSessionsHas.mockReturnValue(true)
  mocks.browserSessionsClose.mockResolvedValue(undefined)
  mocks.browserSessionsGet.mockReturnValue(undefined)
  mocks.subscribeBrowser.mockImplementation(
    (_sessionId: string, cb: (event: { type: string; reason?: string }) => void) => {
      closedListeners.push(cb)
      return () => {
        closedListeners = closedListeners.filter((listener) => listener !== cb)
      }
    }
  )
  fakeHandle()
  fakeSession()
})

afterEach(async () => {
  await closeAllBrowserBridges()
})

describe('Playwright MCP 桥接：工具清单', () => {
  it('用最新 @playwright/mcp 与全量 caps 附加到预留 CDP 端点', async () => {
    const result = await listBrowserMcpTools(opts())
    expect(result.source).toBe('playwright-mcp')
    expect(result.errors).toEqual([])
    expect(result.tools.map((tool) => tool.name)).toEqual(['browser_navigate'])
    expect(result.tools[0]!.inputSchema).toMatchObject({ type: 'object', required: ['target'] })

    expect(mocks.prepareBrowserCdpEndpoint).toHaveBeenCalledWith('agent-browser:conv-1')
    const [config, connectOptions] = mocks.connectMcpClient.mock.calls[0]!
    expect(config.command).toBe('npx')
    expect(config.args).toEqual(expect.arrayContaining([
      '-y',
      '@playwright/mcp@latest',
      '--cdp-endpoint',
      ENDPOINT,
      '--caps',
      'vision,pdf,devtools,network,storage,testing,config',
      '--idle-timeout',
      '0',
      '--image-responses',
      'allow'
    ]))
    expect(connectOptions.cwd).toBe(WORKSPACE)
    expect(connectOptions.clientName).toBe('fizz')
  })

  it('过滤 browser_run_code_unsafe 及未来 *_unsafe 工具', async () => {
    fakeHandle([
      toolDef('browser_navigate'),
      toolDef('browser_run_code_unsafe'),
      toolDef('browser_future_unsafe')
    ])
    const result = await listBrowserMcpTools(opts({ conversationId: 'conv-filter' }))
    expect(result.tools.map((tool) => tool.name)).toEqual(['browser_navigate'])
  })

  it('同一会话复用 MCP 子进程；不同模型图片开关切换 --image-responses', async () => {
    await listBrowserMcpTools(opts({ conversationId: 'conv-cache' }))
    await listBrowserMcpTools(opts({ conversationId: 'conv-cache' }))
    expect(mocks.connectMcpClient).toHaveBeenCalledTimes(1)

    const second = fakeHandle()
    await listBrowserMcpTools(opts({ conversationId: 'conv-cache', imageInput: false }))
    expect(mocks.connectMcpClient).toHaveBeenCalledTimes(2)
    const args = mocks.connectMcpClient.mock.calls[1]![0].args as string[]
    expect(args[args.indexOf('--image-responses') + 1]).toBe('omit')
    expect(second.listTools).toHaveBeenCalled()
  })

  it('拉不起来时回退旧手写工具并返回错误信息', async () => {
    mocks.connectMcpClient.mockRejectedValueOnce(new Error('MCP[playwright-mcp] spawn npx ENOENT'))
    const result = await listBrowserMcpTools(opts({ conversationId: 'conv-fallback' }))
    expect(result.source).toBe('builtin')
    expect(result.errors[0]).toContain('spawn npx ENOENT')
    expect(result.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining(['browser_navigate', 'browser_snapshot', 'browser_click'])
    )
  })
})

describe('Playwright MCP 桥接：工具执行', () => {
  it('经会话接管闸门执行，文本结果直接返回', async () => {
    const handle = fakeHandle([toolDef('browser_click')])
    const session = fakeSession()
    await listBrowserMcpTools(opts({ conversationId: 'conv-exec' }))
    const listed = await listBrowserMcpTools(opts({ conversationId: 'conv-exec' }))
    const controller = new AbortController()
    const out = await listed.tools[0]!.execute(
      { target: 'e5' },
      { abortSignal: controller.signal }
    )
    expect(out).toBe('ok')
    expect(mocks.ensureBrowserSession).toHaveBeenCalledWith(
      'agent-browser:conv-exec',
      undefined,
      'bundled'
    )
    expect(session.agent).toHaveBeenCalledWith('browser_click', controller.signal, expect.any(Function))
    expect(handle.callTool).toHaveBeenCalledWith(
      'browser_click',
      { target: 'e5' },
      expect.objectContaining({ signal: controller.signal, timeoutMs: expect.any(Number) })
    )
  })

  it('把图片内容转成富结果，并生成模型可用的 content 输出', async () => {
    const handle = fakeHandle([toolDef('browser_take_screenshot')])
    handle.callTool.mockResolvedValue({
      content: [
        { type: 'text', text: 'Saved screenshot' },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' }
      ],
      isError: false
    })
    fakeSession()
    const bundle = await buildBrowserToolSet(opts({ conversationId: 'conv-image' }))
    const listed = await listBrowserMcpTools(opts({ conversationId: 'conv-image' }))
    const result = await listed.tools[0]!.execute({ target: 'page' })
    expect(result).toEqual({
      type: 'tool-content',
      content: [
        { type: 'text', text: 'Saved screenshot' },
        { type: 'image', data: 'AAAA', mimeType: 'image/png' }
      ]
    })
    const tool = bundle.tools.browser_take_screenshot as unknown as {
      toModelOutput: (args: { output: unknown }) => unknown
    }
    expect(tool.toModelOutput({ output: result })).toEqual({
      type: 'content',
      value: [
        { type: 'text', text: 'Saved screenshot' },
        { type: 'file', data: { type: 'data', data: 'AAAA' }, mediaType: 'image/png' }
      ]
    })
  })

  it('模型不接受图片输入时，即使上游返回 image 也只回文本说明', async () => {
    const handle = fakeHandle([toolDef('browser_take_screenshot')])
    handle.callTool.mockResolvedValue({
      content: [{ type: 'image', data: 'AAAA', mimeType: 'image/png' }],
      isError: false
    })
    fakeSession()
    const listed = await listBrowserMcpTools(
      opts({ conversationId: 'conv-no-image', imageInput: false })
    )
    const result = await listed.tools[0]!.execute({})
    expect(typeof result).toBe('string')
    expect(result).toContain('image(s) omitted')
  })

  it('MCP 返回 isError 时抛错，而不是当成成功文本', async () => {
    const handle = fakeHandle([toolDef('browser_click')])
    handle.callTool.mockResolvedValue({
      content: [{ type: 'text', text: 'Element not found' }],
      isError: true
    })
    fakeSession()
    const listed = await listBrowserMcpTools(opts({ conversationId: 'conv-error' }))
    await expect(listed.tools[0]!.execute({ target: 'e9' })).rejects.toThrow('Element not found')
  })

  it('browser_close 关闭内置浏览器会话，不转发给 MCP', async () => {
    const handle = fakeHandle([toolDef('browser_close')])
    await listBrowserMcpTools(opts({ conversationId: 'conv-close' }))
    const listed = await listBrowserMcpTools(opts({ conversationId: 'conv-close' }))
    const out = await listed.tools[0]!.execute({})
    expect(out).toBe('Browser closed.')
    expect(mocks.browserSessionsClose).toHaveBeenCalledWith(
      'agent-browser:conv-close',
      'Closed by the agent'
    )
    expect(handle.callTool).not.toHaveBeenCalled()
  })

  it('browser_tabs / browser_resize / browser_emulate_media 同步回引擎状态', async () => {
    const handle = fakeHandle([
      toolDef('browser_tabs'),
      toolDef('browser_resize'),
      toolDef('browser_emulate_media')
    ])
    handle.callTool
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: '- 1: (current) [Example](https://example.com)' }],
        isError: false
      })
      .mockResolvedValueOnce({ content: [{ type: 'text', text: 'resized' }], isError: false })
      .mockResolvedValueOnce({ content: [{ type: 'text', text: 'emulated' }], isError: false })
    const session = fakeSession()
    const listed = await listBrowserMcpTools(opts({ conversationId: 'conv-sync' }))
    const byName = Object.fromEntries(listed.tools.map((tool) => [tool.name, tool]))
    await byName.browser_tabs!.execute({ action: 'select', index: 1 })
    await byName.browser_resize!.execute({ width: 800, height: 600 })
    await byName.browser_emulate_media!.execute({ colorScheme: 'dark' })
    expect(session.syncExternalTabs).toHaveBeenCalledWith(
      '- 1: (current) [Example](https://example.com)',
      'select',
      1
    )
    expect(session.syncExternalViewport).toHaveBeenCalled()
    expect(session.syncExternalScheme).toHaveBeenCalledWith('dark')
  })

  it('浏览器关闭事件会收掉对应 MCP 子进程', async () => {
    const handle = fakeHandle([toolDef('browser_navigate')])
    await listBrowserMcpTools(opts({ conversationId: 'conv-dispose' }))
    closedListeners.forEach((listener) => listener({ type: 'closed', reason: 'user stop' }))
    await Promise.resolve()
    await Promise.resolve()
    expect(handle.close).toHaveBeenCalled()
  })

  it('用户在面板切过标签后，执行工具前先把 MCP current tab 拉回活动页', async () => {
    const handle = fakeHandle([toolDef('browser_click')])
    handle.callTool.mockImplementation(async (name: string, args: Record<string, unknown> = {}) => {
      if (name === 'browser_tabs' && args.action === 'list') {
        return {
          content: [{
            type: 'text' as const,
            text: '- 0: (current) [One](https://one.test)\n- 1: [Two](https://two.test)'
          }],
          isError: false
        }
      }
      if (name === 'browser_tabs' && args.action === 'select') {
        return {
          content: [{
            type: 'text' as const,
            text: '- 0: [One](https://one.test)\n- 1: (current) [Two](https://two.test)'
          }],
          isError: false
        }
      }
      return { content: [{ type: 'text' as const, text: 'clicked' }], isError: false }
    })
    fakeSession({
      activeTab: 2,
      tabs: [
        { id: 1, title: 'One', url: 'https://one.test' },
        { id: 2, title: 'Two', url: 'https://two.test' }
      ],
      url: 'https://two.test'
    })
    const listed = await listBrowserMcpTools(opts({ conversationId: 'conv-align' }))
    const out = await listed.tools[0]!.execute({ target: 'e1' })
    expect(out).toBe('clicked')
    expect(handle.callTool.mock.calls.map(([name, args]) => [name, args])).toEqual([
      ['browser_tabs', { action: 'list' }],
      ['browser_tabs', { action: 'select', index: 1 }],
      ['browser_click', { target: 'e1' }]
    ])
  })
})
