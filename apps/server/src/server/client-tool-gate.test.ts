/** 防回归：客户端调用串行下发、超时/结束会通知客户端取消，并与普通工具共用三档审批语义。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClientToolSpec } from '@fizz/contracts/agent-api'
import type { ChatRun } from './chat-run'

const mocks = vi.hoisted(() => ({
  pendingClientTools: new Map<string, { requestId: string; resolve: (value: { ok: boolean; result?: unknown; error?: string }) => void }>(),
  emit: vi.fn()
}))

vi.mock('./state', () => ({ pendingClientTools: mocks.pendingClientTools }))
vi.mock('./chat-run', () => ({ emit: mocks.emit }))

import { buildClientToolset, createClientToolGate } from './client-tool-gate'

type ExecutableTool = {
  execute: (args: unknown, options?: { toolCallId?: string }) => Promise<unknown>
}

describe('client tool gate', () => {
  beforeEach(() => {
    mocks.pendingClientTools.clear()
    mocks.emit.mockClear()
  })
  afterEach(() => { vi.useRealTimers() })

  it('下一次调用在前一个回填后才开始计时，拿到完整超时预算', async () => {
    vi.useFakeTimers()
    const gate = createClientToolGate({ run: { requestId: 'req-a' } as ChatRun, timeoutMs: 1000 })
    const first = gate.invoke('read_terminal_output', {})
    const second = gate.invoke('run_in_terminal', {})
    const rejected = expect(second).rejects.toThrow('超时')
    await vi.advanceTimersByTimeAsync(900)
    const call = mocks.emit.mock.calls[0]?.[1]
    mocks.pendingClientTools.get(call.clientToolCallId)?.resolve({ ok: true, result: 'done' })
    await first
    await vi.advanceTimersByTimeAsync(900)
    expect(mocks.pendingClientTools.size).toBe(1)
    await vi.advanceTimersByTimeAsync(100)
    await rejected
  })

  it('排队时间不占下一次调用的超时预算，结束后不再下发排队项', async () => {
    const gate = createClientToolGate({ run: { requestId: 'req-a' } as ChatRun })
    const first = gate.invoke('read_terminal_output', {})
    const second = gate.invoke('run_in_terminal', { command: 'deploy' })
    const completed = Promise.allSettled([first, second])
    expect(mocks.emit).toHaveBeenCalledTimes(1)
    gate.releaseAll()
    await completed
    expect(mocks.emit.mock.calls.map(([, frame]) => frame.type)).toEqual(['client-tool-call', 'client-tool-cancel'])
  })

  it('超时会通知客户端取消对应调用', async () => {
    vi.useFakeTimers()
    const gate = createClientToolGate({ run: { requestId: 'req-a' } as ChatRun, timeoutMs: 1000 })
    const result = gate.invoke('read_terminal_output', {})
    const rejected = expect(result).rejects.toThrow('超时')
    const call = mocks.emit.mock.calls[0]?.[1]
    await vi.advanceTimersByTimeAsync(1000)
    await rejected
    expect(mocks.emit).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      type: 'client-tool-cancel', clientToolCallId: call.clientToolCallId,
    }))
  })

  it('将调用挂在请求 id 下，等待客户端结果并可按请求释放', async () => {
    const run = { requestId: 'req-a' } as ChatRun
    const gate = createClientToolGate({ run, timeoutMs: 1000 })
    mocks.emit.mockImplementationOnce((_run, frame) => {
      expect(mocks.pendingClientTools.has(frame.clientToolCallId)).toBe(true)
    })
    const result = gate.invoke('read_terminal_output', { maxChars: 50 })
    const frame = mocks.emit.mock.calls[0]?.[1]
    expect(frame).toMatchObject({
      type: 'client-tool-call', requestId: 'req-a', clientToolName: 'read_terminal_output'
    })
    const pending = mocks.pendingClientTools.get(frame.clientToolCallId)
    expect(pending?.requestId).toBe('req-a')
    pending?.resolve({ ok: true, result: 'latest output' })
    await expect(result).resolves.toBe('latest output')
    expect(mocks.pendingClientTools.has(frame.clientToolCallId)).toBe(false)

    const canceled = gate.invoke('read_terminal_output', {})
    gate.releaseAll()
    await expect(canceled).rejects.toThrow('客户端工具调用被取消')
  })

  it('readonly 拒绝变更，confirm 拒绝不执行，confirm 同意才执行', async () => {
    const invoke = vi.fn().mockResolvedValue('executed')
    const gate = { invoke, releaseAll: vi.fn() }
    const specs: ClientToolSpec[] = [{ name: 'send_keys', mutating: true }]

    const readOnly = buildClientToolset(specs, gate, { permissionMode: 'readonly' }) as Record<string, ExecutableTool>
    await expect(readOnly.send_keys.execute({ keys: 'C-c' })).resolves.toMatch(/只读模式/)
    expect(invoke).not.toHaveBeenCalled()

    const requestConfirm = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true)
    const confirm = buildClientToolset(specs, gate, {
      permissionMode: 'confirm', requestConfirm
    }) as Record<string, ExecutableTool>
    await expect(confirm.send_keys.execute({ keys: 'C-c' }, { toolCallId: 'tool-1' })).resolves.toMatch(/用户拒绝/)
    expect(invoke).not.toHaveBeenCalled()
    await expect(confirm.send_keys.execute({ keys: 'Enter' }, { toolCallId: 'tool-2' })).resolves.toBe('executed')
    expect(requestConfirm).toHaveBeenCalledTimes(2)
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('完全访问可直接执行只标记为变更的客户端工具', async () => {
    const invoke = vi.fn().mockResolvedValue('sent')
    const tools = buildClientToolset(
      [{ name: 'run_in_terminal', mutating: true }],
      { invoke, releaseAll: vi.fn() },
      { permissionMode: 'full' }
    ) as Record<string, ExecutableTool>
    await expect(tools.run_in_terminal.execute({ command: 'pwd' })).resolves.toBe('sent')
    expect(invoke).toHaveBeenCalledWith('run_in_terminal', { command: 'pwd' })
  })

  it('同一轮中的权限档切换会在下一次工具调用时生效', async () => {
    let mode: 'readonly' | 'full' = 'readonly'
    const invoke = vi.fn().mockResolvedValue('sent')
    const tools = buildClientToolset(
      [{ name: 'send_keys', mutating: true }],
      { invoke, releaseAll: vi.fn() },
      { getPermissionMode: () => mode }
    ) as Record<string, ExecutableTool>

    await expect(tools.send_keys.execute({ keys: 'C-c' })).resolves.toMatch(/只读模式/)
    mode = 'full'
    await expect(tools.send_keys.execute({ keys: 'Enter' })).resolves.toBe('sent')
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('确认模式没有审批通道时拒绝变更调用', async () => {
    const invoke = vi.fn()
    const tools = buildClientToolset(
      [{ name: 'send_keys', mutating: true }],
      { invoke, releaseAll: vi.fn() },
      { permissionMode: 'confirm' }
    ) as Record<string, ExecutableTool>

    await expect(tools.send_keys.execute({ keys: 'C-c' })).resolves.toMatch(/没有可用的确认通道/)
    expect(invoke).not.toHaveBeenCalled()
  })
})
