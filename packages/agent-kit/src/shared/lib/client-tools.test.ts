/** 防回归：调用绑定原终端，停止/超时撤销等待，重复帧不能再次执行写入。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentApi } from '@fizz/agent-client/api'
import type { ChatStreamFrame } from '@fizz/contracts/agent-api'

const terminal = vi.hoisted(() => ({
  callTerminalTool: vi.fn(),
  listTerminalToolSpecs: vi.fn(() => [{ name: 'send_keys' }])
}))

vi.mock('@fizz/agent-kit/shared/lib/terminal/terminal-mcp', () => terminal)

import { clientToolsFor, createClientToolHandler, handleClientToolCall } from './client-tools'

const toolFrame = (overrides: Partial<ChatStreamFrame> = {}): ChatStreamFrame => ({
  type: 'client-tool-call' as const,
  requestId: 'request-1',
  clientToolCallId: 'call-1',
  clientToolName: 'send_keys',
  clientToolInput: { keys: 'C-c' },
  ...overrides
} as ChatStreamFrame)

describe('client tool routing', () => {
  beforeEach(() => vi.resetAllMocks())

  it('只为本轮绑定标签返回工具声明', () => {
    terminal.listTerminalToolSpecs.mockReturnValue([{ name: 'send_keys' }])
    expect(clientToolsFor('tab-a')).toEqual([{ name: 'send_keys' }])
    expect(terminal.listTerminalToolSpecs).toHaveBeenCalledWith('tab-a')
    expect(clientToolsFor(null)).toBeUndefined()
  })

  it('将工具调用固定路由到请求启动时绑定的终端并回传结果', async () => {
    terminal.callTerminalTool.mockResolvedValue('sent')
    const api = { resolveClientTool: vi.fn().mockResolvedValue({ resolved: true }) } as unknown as AgentApi

    await handleClientToolCall(toolFrame(), api, 'tab-a')

    expect(terminal.callTerminalTool).toHaveBeenCalledWith('send_keys', { keys: 'C-c' }, 'tab-a', {})
    expect(api.resolveClientTool).toHaveBeenCalledWith({ callId: 'call-1', ok: true, result: 'sent' })
  })

  it('同一调用 id 只执行一次；取消帧可以终止正在等待的工具', async () => {
    const api = { resolveClientTool: vi.fn().mockResolvedValue({ resolved: true }) } as unknown as AgentApi
    terminal.callTerminalTool.mockImplementation((_name, _input, _tab, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    const handle = createClientToolHandler(api, 'tab-a', new AbortController().signal)
    const pending = handle(toolFrame())
    await handle(toolFrame())
    expect(terminal.callTerminalTool).toHaveBeenCalledTimes(1)
    await handle(toolFrame({ type: 'client-tool-cancel' }))
    await pending
    expect(api.resolveClientTool).toHaveBeenCalledWith(expect.objectContaining({ callId: 'call-1', ok: false }))
    await handle(toolFrame())
    expect(terminal.callTerminalTool).toHaveBeenCalledTimes(1)
  })

  it('取消先到或整轮已停止时，不执行迟到调用', async () => {
    const api = { resolveClientTool: vi.fn() } as unknown as AgentApi
    const controller = new AbortController()
    const handle = createClientToolHandler(api, 'tab-a', controller.signal)
    await handle(toolFrame({ type: 'client-tool-cancel' }))
    await handle(toolFrame())
    controller.abort()
    await handle(toolFrame({ clientToolCallId: 'late-call' }))
    expect(terminal.callTerminalTool).not.toHaveBeenCalled()
  })

  it('整轮停止会取消当前工具等待，并将服务端截止时间传给终端队列', async () => {
    const api = { resolveClientTool: vi.fn().mockResolvedValue({ resolved: true }) } as unknown as AgentApi
    terminal.callTerminalTool.mockImplementation((_name, _input, _tab, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    }))
    const controller = new AbortController()
    const handle = createClientToolHandler(api, 'tab-a', controller.signal)
    const deadline = Date.now() + 60_000
    const pending = handle(toolFrame({ clientToolDeadline: deadline }))
    const options = terminal.callTerminalTool.mock.calls[0]?.[3]
    expect(options.deadline).toBe(deadline)
    controller.abort()
    await pending
    expect(options.signal.aborted).toBe(true)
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
