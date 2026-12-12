/** 防回归：client-tool-call 必须回到发起请求时捕获的终端标签，不能跟随当前焦点。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@fizz/agent-client/api'
import type { ChatStreamFrame } from '@fizz/contracts/agent-api'

const terminal = vi.hoisted(() => ({
  callTerminalTool: vi.fn(),
  listTerminalToolSpecs: vi.fn(() => [{ name: 'send_keys' }])
}))

vi.mock('@fizz/agent-kit/shared/lib/terminal/terminal-mcp', () => terminal)

import { clientToolsFor, handleClientToolCall } from './client-tools'

const toolFrame = (overrides: Partial<ChatStreamFrame> = {}): ChatStreamFrame => ({
  type: 'client-tool-call' as const,
  requestId: 'request-1',
  clientToolCallId: 'call-1',
  clientToolName: 'send_keys',
  clientToolInput: { keys: 'C-c' },
  ...overrides
} as ChatStreamFrame)

describe('client tool routing', () => {
  beforeEach(() => vi.clearAllMocks())

  it('只为本轮绑定标签返回工具声明', () => {
    expect(clientToolsFor('tab-a')).toEqual([{ name: 'send_keys' }])
    expect(terminal.listTerminalToolSpecs).toHaveBeenCalledWith('tab-a')
    expect(clientToolsFor(null)).toBeUndefined()
  })

  it('将工具调用固定路由到请求启动时绑定的终端并回传结果', async () => {
    terminal.callTerminalTool.mockResolvedValue('sent')
    const api = { resolveClientTool: vi.fn().mockResolvedValue({ resolved: true }) } as unknown as AgentApi

    await handleClientToolCall(toolFrame(), api, 'tab-a')

    expect(terminal.callTerminalTool).toHaveBeenCalledWith('send_keys', { keys: 'C-c' }, 'tab-a')
    expect(api.resolveClientTool).toHaveBeenCalledWith({ callId: 'call-1', ok: true, result: 'sent' })
  })

  it('缺少绑定标签时回传失败而不是使用当前焦点终端', async () => {
    const api = { resolveClientTool: vi.fn().mockResolvedValue({ resolved: true }) } as unknown as AgentApi

    await handleClientToolCall(toolFrame(), api, null)

    expect(terminal.callTerminalTool).not.toHaveBeenCalled()
    expect(api.resolveClientTool).toHaveBeenCalledWith(expect.objectContaining({
      callId: 'call-1', ok: false, error: expect.stringContaining('没有绑定可见终端')
    }))
  })
})
