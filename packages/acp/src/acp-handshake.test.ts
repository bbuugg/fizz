/**
 * ACP 握手超时与首发断线（防止复用已断开的连接或重复投递消息）。
 *
 * ## 防的是什么
 *
 * `initialize` / `session/new` / `session/load` 在 ACP 里都**没有协议级超时**：
 * agent 进程活着但一个包都不回时（低配机器上 `pi` 冷启动卡住是常态），Promise 会
 * 永远挂着。用户侧看到的是「点发送后一直转圈」，等 10 分钟空闲回收把进程拆掉才弹一句
 * SDK 原文 `ACP connection closed`；而草稿标签的 `creating` 一直为 true，之后每次
 * 发送都被静默拦掉 —— 只能刷新页面。
 *
 * 这里钉住三件事：
 * ① 握手超过 60s 必须失败收场，不能无限等；
 * ② 进程在握手期间退出时，报「退出码」而不是 SDK 那句看不出原因的 `ACP connection closed`；
 * ③ `session/load` 超时后**不许**退回 `session/new` 重试 —— 同一个死进程上再等一个时限
 *    只会让用户多等一分钟。
 *
 * 所有进程与协议连接都是 mock，不 spawn 真实 agent。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { AcpConnection, AcpConnectionHandlers, AcpTurnSource } from './protocol/types'
import type { RunAcpAgentOptions } from './acp'

const mock = vi.hoisted(() => ({
  connection: null as unknown as AcpConnection,
  proc: null as unknown as EventEmitter & {
    stdout: PassThrough
    exitCode: number | null
    signalCode: string | null
    kill: ReturnType<typeof vi.fn>
  },
}))

vi.mock('node:child_process', () => ({
  spawn: vi.fn(() => {
    mock.proc = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      exitCode: null,
      signalCode: null,
      kill: vi.fn(),
    })
    return mock.proc
  }),
}))

vi.mock('./protocol', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./protocol')>()),
  resolveAcpFactory: () => ({
    connect: async (input: { handlers: AcpConnectionHandlers }) => {
      void input.handlers
      return mock.connection
    },
  }),
}))

// 必须放在 vi.mock 之后：模块加载时就会用到被 mock 的 node:child_process
import {
  createAcpSession,
  disposeAcpSessions,
  runAcpAgent,
} from './acp'

const agent = { id: 'pi', name: 'pi', command: 'mock-pi', args: [] }
const source: AcpTurnSource = {
  sessionId: 'session',
  prompt: vi.fn(async () => {}),
  nextUpdate: vi.fn(async () => ({ kind: 'stop' as const, stopReason: 'end_turn' })),
  drainAll: vi.fn(() => []),
}
const options: RunAcpAgentOptions = {
  agent,
  conversationId: 'conv',
  requestId: 'request',
  workspace: { id: 'ws', name: 'Workspace', path: '/workspace', createdAt: 0, updatedAt: 0 },
  history: [{ id: 'user', role: 'user', parts: [{ type: 'text', text: 'hello' }], createdAt: 0 }],
}

beforeEach(() => {
  vi.clearAllMocks()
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
    newSession: vi.fn(async () => ({ source, configOptions: [] })),
    resumeSession: vi.fn(async () => ({ source, configOptions: [] })),
    forkSession: vi.fn(async () => ({ source, configOptions: [] })),
    closeSession: vi.fn(),
    cancelTurn: vi.fn(),
    setConfigOption: vi.fn(async () => []),
    listSessions: vi.fn(async () => []),
    deleteSession: vi.fn(),
    login: vi.fn(),
    logout: vi.fn(),
    close: vi.fn(),
  }
})

afterEach(() => {
  disposeAcpSessions()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('ACP 握手超时', () => {
  it('握手时连接先于进程关闭，换新进程重试一次', async () => {
    vi.mocked(mock.connection.initialize).mockRejectedValueOnce(new Error('ACP connection closed'))
    await createAcpSession({ agent, conversationId: 'conv', workspacePath: '/workspace' })
    expect(mock.connection.close).toHaveBeenCalledTimes(1)
    expect(mock.connection.initialize).toHaveBeenCalledTimes(2)
    expect(mock.connection.newSession).toHaveBeenCalledTimes(1)
  })

  it('建会话后 stdout 已断但进程尚未退出，首发前重连并恢复绑定', async () => {
    await createAcpSession({ agent, conversationId: 'conv', workspacePath: '/workspace' })
    mock.proc.stdout.destroy()
    await runAcpAgent({ ...options, loadSessionId: 'session' })
    expect(mock.connection.resumeSession).toHaveBeenCalledTimes(1)
    expect(source.prompt).toHaveBeenCalledTimes(1)
  })

  it('消息发出后断线只清理连接，不重发', async () => {
    vi.mocked(source.nextUpdate).mockRejectedValueOnce(new Error('ACP connection closed'))
    const result = await runAcpAgent(options)
    expect(result.finishReason).toBe('error')
    expect(source.prompt).toHaveBeenCalledTimes(1)
    expect(mock.connection.close).toHaveBeenCalledTimes(1)
  })

  it('initialize 不回包时按 60 秒上限失败，不会永远挂着', async () => {
    vi.useFakeTimers()
    vi.mocked(mock.connection.initialize).mockImplementationOnce(
      () => new Promise(() => {}),
    )
    const creating = createAcpSession({
      agent,
      conversationId: 'conv',
      workspacePath: '/workspace',
    })
    const expectation = expect(creating).rejects.toThrow(
      /60 秒内没有完成 ACP 握手/,
    )
    await vi.advanceTimersByTimeAsync(60_000)
    await expectation
  })

  it('进程在握手期间退出时，报退出码而不是 SDK 的「ACP connection closed」', async () => {
    vi.mocked(mock.connection.initialize).mockImplementationOnce(async () => {
      mock.proc.exitCode = 1
      throw new Error('ACP connection closed')
    })
    await expect(
      createAcpSession({ agent, conversationId: 'conv', workspacePath: '/workspace' }),
    ).rejects.toThrow(/agent 进程在握手期间退出（退出码 1）/)
  })

  it('session/new 不回包时同样按时限失败', async () => {
    vi.useFakeTimers()
    vi.mocked(mock.connection.newSession).mockImplementationOnce(
      () => new Promise(() => {}),
    )
    const creating = createAcpSession({
      agent,
      conversationId: 'conv',
      workspacePath: '/workspace',
    })
    const expectation = expect(creating).rejects.toThrow(
      /session\/new 没有应答/,
    )
    await vi.advanceTimersByTimeAsync(60_000)
    await expectation
  })

  it('session/load 超时后直接失败，不退回 session/new 再等一轮', async () => {
    vi.useFakeTimers()
    vi.mocked(mock.connection.resumeSession).mockImplementationOnce(
      () => new Promise(() => {}),
    )
    const running = runAcpAgent({ ...options, loadSessionId: 'session' })
    await vi.advanceTimersByTimeAsync(60_000)
    const result = await running
    expect(result.finishReason).toBe('error')
    expect(result.error).toMatch(/原会话历史加载失败/)
    expect(result.error).toMatch(/session\/load 没有应答/)
    expect(mock.connection.newSession).not.toHaveBeenCalled()
  })
})
