/** 防回归：断线必须接回原任务；旧轮的迟到帧和收尾不能修改同一会话的新轮。 */
import { describe, expect, it, vi } from 'vitest'
import type { ChatStreamFrame } from '@fizz/contracts/agent-api'
import { createAssistantSlice, type AssistantSlice } from './assistant'

const terminal = vi.hoisted(() => ({ callTerminalTool: vi.fn().mockResolvedValue('done') }))
vi.mock('@fizz/agent-kit/shared/lib/terminal/terminal-mcp', () => ({
  listTerminalToolSpecs: () => [{ name: 'run_in_terminal', mutating: true }],
  callTerminalTool: terminal.callTerminalTool
}))

// 包的类型目标早于 ES2024；测试也不为 Promise.withResolvers 提高运行时基线。
function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function makeStore(api: Record<string, unknown>) {
  const state: Record<string, unknown> = { getApi: () => api }
  const set = (partial: unknown): void => {
    Object.assign(state, typeof partial === 'function' ? (partial as (s: unknown) => object)(state) : partial)
  }
  const slice = (createAssistantSlice as unknown as (set: unknown, get: unknown, api: unknown) => AssistantSlice)(set, () => state, {})
  Object.assign(state, slice)
  const read = (id: string) => (state.assistantConversations as AssistantSlice['assistantConversations'])[id]
  return { slice, read }
}
const frame = (type: ChatStreamFrame['type'], extra: Partial<ChatStreamFrame> = {}): ChatStreamFrame => ({ type, requestId: 'run-a', ...extra })

describe('assistant recovery', () => {
  it('断线保留停止入口，回放重建正文，不重复执行本轮已见过的工具', async () => {
    terminal.callTerminalTool.mockClear()
    const disconnected = deferred<string>()
    const reattached = deferred<void>()
    let replay: ((frame: ChatStreamFrame) => void) | undefined
    const command = frame('client-tool-call', { clientToolCallId: 'call-a', clientToolName: 'run_in_terminal', clientToolInput: { command: 'pwd' } })
    const streamAssistant = vi.fn((_input, onFrame: (frame: ChatStreamFrame) => void) => {
      onFrame(frame('start'))
      onFrame(frame('replay-end'))
      onFrame(frame('event', { event: { type: 'text-delta', delta: '开头' } }))
      onFrame(command)
      return disconnected.promise
    })
    const attachRun = vi.fn((_id, onFrame: (frame: ChatStreamFrame) => void) => {
      replay = onFrame
      return reattached.promise
    })
    const { slice, read } = makeStore({ streamAssistant, attachRun, resolveClientTool: vi.fn().mockResolvedValue({}) })
    const id = slice.ensureAssistantSession()
    const sending = slice.sendAssistant('查看', undefined, 'full', 'terminal-a')
    disconnected.reject(new TypeError('network disconnected'))
    await vi.waitFor(() => expect(attachRun).toHaveBeenCalledWith('run-a', expect.any(Function), expect.any(AbortSignal)))
    expect(read(id).streaming).toBe(true)
    expect(read(id).request?.id).toBe('run-a')
    replay?.(frame('start'))
    replay?.(frame('event', { event: { type: 'text-delta', delta: '开头结尾' } }))
    replay?.(command)
    replay?.(frame('replay-end'))
    replay?.(frame('end'))
    reattached.resolve()
    await sending
    expect(read(id).messages.at(-1)?.parts).toEqual([{ type: 'text', text: '开头结尾' }])
    expect(read(id).request).toBeNull()
    expect(terminal.callTerminalTool).toHaveBeenCalledTimes(1)
  })

  it('start 前断线时按 sessionId 找回原任务，不重发 POST', async () => {
    const activeRun = vi.fn().mockResolvedValue({ run: { requestId: 'run-a', status: 'running' } })
    const streamAssistant = vi.fn().mockRejectedValue(new TypeError('network disconnected'))
    const attachRun = vi.fn(async (_id, onFrame: (frame: ChatStreamFrame) => void) => {
      onFrame(frame('start'))
      onFrame(frame('replay-end'))
      onFrame(frame('end'))
    })
    const { slice, read } = makeStore({ streamAssistant, activeRun, attachRun })
    const id = slice.ensureAssistantSession()
    await slice.sendAssistant('查看', undefined, 'full', 'terminal-a')
    expect(activeRun).toHaveBeenCalledWith(id)
    expect(attachRun).toHaveBeenCalledTimes(1)
    expect(streamAssistant).toHaveBeenCalledTimes(1)
    expect(read(id).error).toBeNull()
  })

  it('没有 end 帧的正常 EOF 也要重连', async () => {
    const streamAssistant = vi.fn(async (_input, onFrame: (frame: ChatStreamFrame) => void) => {
      onFrame(frame('start'))
      return 'run-a'
    })
    const attachRun = vi.fn(async (_id, onFrame: (frame: ChatStreamFrame) => void) => {
      onFrame(frame('end'))
      onFrame(frame('replay-end'))
    })
    const { slice } = makeStore({ streamAssistant, attachRun })
    slice.ensureAssistantSession()
    await slice.sendAssistant('查看', undefined, 'full', 'terminal-a')
    expect(attachRun).toHaveBeenCalledTimes(1)
  })

  it('已结束任务的历史调用即便未见过，也不能在回放时写入终端', async () => {
    terminal.callTerminalTool.mockClear()
    const streamAssistant = vi.fn(async (_input, onFrame: (frame: ChatStreamFrame) => void) => {
      onFrame(frame('start'))
      throw new TypeError('disconnected')
    })
    const attachRun = vi.fn(async (_id, onFrame: (frame: ChatStreamFrame) => void) => {
      onFrame(frame('start'))
      onFrame(frame('client-tool-call', { clientToolCallId: 'offline-command', clientToolName: 'run_in_terminal' }))
      onFrame(frame('client-tool-cancel', { clientToolCallId: 'offline-command' }))
      onFrame(frame('end'))
      onFrame(frame('replay-end'))
    })
    const { slice } = makeStore({ streamAssistant, attachRun })
    slice.ensureAssistantSession()
    await slice.sendAssistant('查看', undefined, 'full', 'terminal-a')
    expect(terminal.callTerminalTool).not.toHaveBeenCalled()
  })

  it('连续断线保持运行和停止入口，退避期间停止会取消重连', async () => {
    vi.useFakeTimers()
    try {
      const streamAssistant = vi.fn(async (_input, onFrame: (frame: ChatStreamFrame) => void) => {
        onFrame(frame('start'))
        throw new TypeError('offline')
      })
      const attachRun = vi.fn().mockRejectedValue(new TypeError('still offline'))
      const abort = vi.fn().mockResolvedValue({})
      const { slice, read } = makeStore({ streamAssistant, attachRun, abort })
      const id = slice.ensureAssistantSession()
      const sending = slice.sendAssistant('查看', undefined, 'full', 'terminal-a')
      await vi.advanceTimersByTimeAsync(0)
      expect(attachRun).toHaveBeenCalledTimes(1)
      expect(read(id).streaming).toBe(true)
      expect(read(id).error).toContain('重新连接')
      const signal = read(id).request!.controller.signal
      expect(signal.aborted).toBe(false)
      slice.stopAssistant(id)
      await sending
      await vi.advanceTimersByTimeAsync(10_000)
      expect(abort).toHaveBeenCalledWith('run-a', id)
      expect(attachRun).toHaveBeenCalledTimes(1)
      expect(signal.aborted).toBe(true)
      expect(read(id).request).toBeNull()
      expect(read(id).error).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('被拒绝的 POST 不重连，也不接管另一客户端正在运行的任务', async () => {
    const streamAssistant = vi.fn().mockRejectedValue(Object.assign(new Error('conflict'), { status: 409 }))
    const activeRun = vi.fn()
    const attachRun = vi.fn()
    const { slice, read } = makeStore({ streamAssistant, activeRun, attachRun })
    const id = slice.ensureAssistantSession()
    await slice.sendAssistant('查看', undefined, 'full', 'terminal-a')
    expect(activeRun).not.toHaveBeenCalled()
    expect(attachRun).not.toHaveBeenCalled()
    expect(read(id).request).toBeNull()
    expect(read(id).error).toBe('conflict')
  })

  it('旧流的帧和晚到收尾不能清掉新轮 request 和正文', async () => {
    const first = deferred<string>()
    let oldFrames: ((frame: ChatStreamFrame) => void) | undefined
    const streamAssistant = vi.fn()
      .mockImplementationOnce((_input, onFrame) => { oldFrames = onFrame; return first.promise })
      .mockImplementationOnce((_input, _onFrame, signal: AbortSignal) => new Promise<string>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
      }))
    const { slice, read } = makeStore({ streamAssistant, abort: vi.fn().mockResolvedValue({}) })
    const id = slice.ensureAssistantSession()
    const old = slice.sendAssistant('第一轮', undefined, 'full', 'terminal-a')
    slice.stopAssistant(id)
    const next = slice.sendAssistant('第二轮', undefined, 'full', 'terminal-a')
    await vi.waitFor(() => expect(streamAssistant).toHaveBeenCalledTimes(2))
    const request = read(id).request
    const messages = read(id).messages
    oldFrames?.(frame('start'))
    oldFrames?.(frame('event', { event: { type: 'text-delta', delta: '旧帧' } }))
    first.reject(new DOMException('late abort', 'AbortError'))
    await old
    expect(read(id).request).toBe(request)
    expect(read(id).messages).toBe(messages)
    expect(read(id).streaming).toBe(true)
    slice.stopAssistant(id)
    await next
  })
})
