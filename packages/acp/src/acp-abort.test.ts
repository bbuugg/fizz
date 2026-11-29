/**
 * 这条测试在防什么回归：
 *
 * ACP 的「停止」曾经是**无条件杀进程**：abort 路由先 `abortAcpTurn`，`runAcpAgent`
 * 的 `finally` 又只要 `signal.aborted` 就再 teardown 一次。结果协议里的 `session/cancel`
 * 永远轮不到生效，agent 侧没落盘的半截上下文也跟着进程一起丢。
 *
 * 现在必须是：先发 `session/cancel`，agent 以 `stop(cancelled)` 收场就**保留进程与会话**；
 * 只有取消超时（`ACP_CANCEL_GRACE_MS`）才杀进程兜底。另外，停止发生在 prompt 发出前时
 * 不能误杀上一条轮次留下的常驻会话进程。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { AcpConnection, AcpConnectionHandlers, AcpTurnSource } from './protocol/types'
import type { RunAcpAgentOptions } from './acp'

const mock = vi.hoisted(() => ({
  connection: null as unknown as AcpConnection,
  handlers: null as unknown as AcpConnectionHandlers,
  procs: [] as Array<EventEmitter & { kill: ReturnType<typeof vi.fn> }>,
}))

vi.mock('node:child_process', () => ({
  spawn: vi.fn(() => {
    const proc = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      exitCode: null,
      signalCode: null,
      kill: vi.fn(),
    })
    mock.procs.push(proc as never)
    return proc
  }),
}))
vi.mock('./protocol', async (importOriginal) => ({
  ...await importOriginal<typeof import('./protocol')>(),
  resolveAcpFactory: () => ({
    connect: async (input: { handlers: AcpConnectionHandlers }) => {
      mock.handlers = input.handlers
      return mock.connection
    },
  }),
}))
import { disposeAcpSessions, listAcpProcesses, runAcpAgent } from './acp'

const agent = {
  id: 'opencode',
  name: 'OpenCode',
  command: 'mock-agent',
  args: [],
  type: 'opencode' as const,
}
const options: RunAcpAgentOptions = {
  agent,
  conversationId: 'conv',
  requestId: 'request',
  workspace: { id: 'ws', name: 'Workspace', path: '/workspace', createdAt: 0, updatedAt: 0 },
  history: [
    { id: 'user', role: 'user', parts: [{ type: 'text', text: 'hello' }], createdAt: 0 },
  ],
}

let source: AcpTurnSource
beforeEach(() => {
  vi.clearAllMocks()
  mock.procs.length = 0
  source = {
    sessionId: 'session',
    prompt: vi.fn(async () => {}),
    nextUpdate: vi.fn(async () => ({ kind: 'stop' as const, stopReason: 'end_turn' })),
    drainAll: vi.fn(() => []),
  }
  const result = { source, configOptions: [], modes: null }
  mock.connection = {
    version: 'v1',
    initialize: vi.fn(async () => ({
      promptImage: null,
      canList: false,
      canDelete: false,
      canFork: false,
      canClose: false,
      canCancel: true,
      authMethods: [],
    })),
    newSession: vi.fn(async () => result),
    resumeSession: vi.fn(async () => result),
    forkSession: vi.fn(async () => result),
    closeSession: vi.fn(),
    cancelTurn: vi.fn(async () => {}),
    setConfigOption: vi.fn(async () => []),
    setMode: vi.fn(),
    listSessions: vi.fn(),
    deleteSession: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    close: vi.fn(),
  }
})
afterEach(() => {
  disposeAcpSessions()
  vi.restoreAllMocks()
})

describe('ACP 停止语义', () => {
  it('先发 session/cancel；agent 以 cancelled 收场时保留进程与会话', async () => {
    let finish!: (message: { kind: 'stop'; stopReason: string }) => void
    vi.mocked(source.nextUpdate).mockImplementationOnce(
      () => new Promise((resolve) => { finish = resolve }),
    )
    const controller = new AbortController()
    const running = runAcpAgent({ ...options, signal: controller.signal })
    await vi.waitFor(() => expect(source.prompt).toHaveBeenCalled())

    controller.abort()
    await vi.waitFor(() => expect(mock.connection.cancelTurn).toHaveBeenCalledWith('session'))
    finish({ kind: 'stop', stopReason: 'cancelled' })

    expect(await running).toEqual({ finishReason: 'aborted' })
    // 取消成功 = 不杀进程、不关连接，下一轮直接复用这条会话
    expect(listAcpProcesses()).toHaveLength(1)
    expect(mock.procs[0]!.kill).not.toHaveBeenCalled()
    expect(mock.connection.close).not.toHaveBeenCalled()
  })

  it('agent 不响应 session/cancel 时，3 秒后杀进程兜底', async () => {
    vi.useFakeTimers()
    try {
      let promptSent!: () => void
      const prompted = new Promise<void>((resolve) => { promptSent = resolve })
      vi.mocked(source.prompt).mockImplementationOnce(async () => { promptSent() })
      // 取消后 agent 一直不结束：模拟不响应 session/cancel 的 agent
      vi.mocked(source.nextUpdate).mockImplementation(() => new Promise(() => {}))

      const controller = new AbortController()
      const running = runAcpAgent({ ...options, signal: controller.signal })
      await prompted
      controller.abort()
      expect(mock.connection.cancelTurn).toHaveBeenCalledWith('session')

      await vi.advanceTimersByTimeAsync(3_000)
      expect(await running).toEqual({ finishReason: 'aborted' })
      expect(mock.procs[0]!.kill).toHaveBeenCalled()
      expect(listAcpProcesses()).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })

  it('停止发生在 prompt 发出前时，不误杀上一条轮次留下的常驻进程', async () => {
    // 先跑完一轮，进程按常驻策略留下
    expect((await runAcpAgent(options)).finishReason).toBe('done')
    expect(listAcpProcesses()).toHaveLength(1)

    const controller = new AbortController()
    controller.abort()
    const result = await runAcpAgent({ ...options, signal: controller.signal })

    expect(result.finishReason).toBe('aborted')
    expect(mock.connection.cancelTurn).not.toHaveBeenCalled()
    expect(listAcpProcesses()).toHaveLength(1)
    expect(mock.procs[0]!.kill).not.toHaveBeenCalled()
  })
})
