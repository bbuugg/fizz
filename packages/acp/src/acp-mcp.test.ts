/** 防回归：MCP 改动不打断运行轮次；恢复失败清理进程，唤醒回放不能混进新回复。全部使用假进程/连接。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { spawn } from 'node:child_process'
import type { AcpConnection, AcpMcpServer, AcpTurnSource } from './protocol/types'
import type { RunAcpAgentOptions } from './acp'
import type { AgentStreamEvent } from '@fizz/contracts/types'
import { ManualTurnSource } from './protocol/manual'

const mock = vi.hoisted(() => ({ connection: null as unknown as AcpConnection }))
vi.mock('node:child_process', () => ({
  spawn: vi.fn(() => Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(),
    exitCode: null, signalCode: null, kill: vi.fn(),
  })),
}))
vi.mock('./protocol', async (importOriginal) => ({
  ...await importOriginal<typeof import('./protocol')>(),
  resolveAcpFactory: () => ({ connect: async () => mock.connection }),
}))

import { acpBrowserAccess, acpHistoryAccess, acpWorkersAccess, setAcpBrowserEndpoint, setAcpHistoryEndpoint, setAcpWorkersEndpoint, createAcpSession, disposeAcpSessions, listAcpProcesses, replayAcpSession, runAcpAgent, setAcpSessionMode } from './acp'

const servers: AcpMcpServer[] = [{
  type: 'http', name: 'docs', url: 'https://example.com/mcp',
  headers: [{ name: 'Authorization', value: 'Bearer secret' }],
}]
const agent = { id: 'agent', name: 'Agent', command: 'mock-agent', args: [] }
const options: RunAcpAgentOptions = {
  agent, conversationId: 'conversation', requestId: 'request', mcpServers: servers,
  workspace: { id: 'workspace', name: 'Workspace', path: '/workspace', createdAt: 0, updatedAt: 0 },
  history: [{ id: 'user', role: 'user', parts: [{ type: 'text', text: 'hello' }], createdAt: 0 }],
}

beforeEach(() => {
  vi.clearAllMocks()
  const source: AcpTurnSource = {
    sessionId: 'session', prompt: vi.fn(async () => {}),
    nextUpdate: vi.fn(async () => ({ kind: 'stop' as const, stopReason: 'end_turn' })),
    drainAll: vi.fn(() => []),
  }
  const result = { source, configOptions: null }
  mock.connection = {
    version: 'v1',
    initialize: vi.fn(async () => ({
      promptImage: null, canList: false, canDelete: false, canFork: false,
      canClose: false, canCancel: true, authMethods: [],
    })),
    newSession: vi.fn(async () => result), resumeSession: vi.fn(async () => result),
    forkSession: vi.fn(async () => result), closeSession: vi.fn(), cancelTurn: vi.fn(),
    setConfigOption: vi.fn(), listSessions: vi.fn(), deleteSession: vi.fn(),
    login: vi.fn(), logout: vi.fn(), close: vi.fn(),
  }
})
afterEach(() => { setAcpHistoryEndpoint(); setAcpBrowserEndpoint(); setAcpWorkersEndpoint(); disposeAcpSessions(); vi.useRealTimers(); vi.restoreAllMocks() })

describe('ACP 历史 MCP 的授权区间', () => {
  it('只在当前 prompt 内开放，跨轮复用会话，查询次数独立于交接回执', async () => {
    let enabled = true
    setAcpHistoryEndpoint(() => enabled ? 'http://127.0.0.1/mcp' : undefined)
    const init = await mock.connection.initialize()
    vi.mocked(mock.connection.initialize).mockResolvedValue({ ...init, mcpHttp: true })
    const result = await vi.mocked(mock.connection.newSession).getMockImplementation()!('/workspace')
    let auth = ''
    const reads: unknown[] = []
    vi.mocked(result.source.prompt).mockImplementation(async () => {
      const server = vi.mocked(mock.connection.newSession).mock.calls[0]?.[1]?.at(-1)
      if (server?.type !== 'http' || server.name !== 'fizz-history') throw new Error('Missing history server')
      auth = server.headers[0]!.value
      const turn = acpHistoryAccess(auth)?.turn
      reads.push(turn?.queries, turn?.evidence())
      if (turn) turn.queries++
      enabled = false
      reads.push(acpHistoryAccess(auth))
      enabled = true
    })
    const events: AgentStreamEvent[] = []
    const history = [{ ...options.history[0]!, id: 'old' }, ...options.history]
    const handoff = { sessionId: 'session', coveredThrough: 'old', beforeDelivery: vi.fn(async () => {}),
      onDelivered: vi.fn(), historyEvidence: (id: string) => [{ messageId: 'old', text: id }] }
    for (let i = 0; i < 2; i++) {
      await runAcpAgent({ ...options, history, handoff, onEvent: event => events.push(event) })
      expect(acpHistoryAccess(auth)?.turn).toBeUndefined()
      expect(acpHistoryAccess('other')).toBeUndefined()
    }
    const oneTurn = [0, [{ messageId: 'old', text: 'session' }], undefined]
    expect(reads).toEqual([...oneTurn, ...oneTurn])
    expect(mock.connection.newSession).toHaveBeenCalledTimes(1)
    expect(events.at(-1)).toMatchObject({ type: 'finish', historyReceipt: { queries: 1, status: 'used', scope: 'prior' } })
    expect(events.at(-1)).not.toHaveProperty('handoff')
    disposeAcpSessions()
    expect(acpHistoryAccess(auth)).toBeUndefined()
  })
  it('仅本次交接时不得回查锚点之前的消息，连续发送无新增时不开放', async () => {
    setAcpHistoryEndpoint(() => 'http://127.0.0.1/mcp')
    const init = await mock.connection.initialize()
    vi.mocked(mock.connection.initialize).mockResolvedValue({ ...init, mcpHttp: true })
    const result = await vi.mocked(mock.connection.resumeSession).getMockImplementation()!('session', '/workspace')
    const read = vi.fn(() => [])
    vi.mocked(result.source.prompt).mockImplementation(async () => {
      const server = vi.mocked(mock.connection.resumeSession).mock.calls[0]?.[2]?.at(-1)
      if (server?.type === 'http') acpHistoryAccess(server.headers[0]!.value)?.turn?.evidence()
    })
    const events: AgentStreamEvent[] = []
    for (const coveredThrough of ['old', 'delta']) {
      await runAcpAgent({ ...options, loadSessionId: 'session', onEvent: event => events.push(event),
        history: ['old', 'delta', 'new'].map(id => ({ ...options.history[0]!, id })), handoff: {
          sessionId: 'session', coveredThrough, historyScope: 'incremental', historyEvidence: read,
          beforeDelivery: async () => {}, onDelivered: vi.fn()
        } })
    }
    expect(read).toHaveBeenCalledExactlyOnceWith('session', 1)
    expect(events.at(-1)).toMatchObject({ historyReceipt: { status: 'empty', queries: 0 } })
  })
  it('对端明确拒绝历史配置，移除该项重试一次，后续沿用原生会话', async () => {
    setAcpHistoryEndpoint(() => 'http://127.0.0.1/mcp')
    const init = await mock.connection.initialize()
    vi.mocked(mock.connection.initialize).mockResolvedValue({ ...init, mcpHttp: true })
    vi.mocked(mock.connection.newSession).mockRejectedValueOnce(new Error('Unsupported MCP server: fizz-history'))
    expect((await runAcpAgent(options)).finishReason).toBe('done')
    await runAcpAgent(options)
    expect(mock.connection.newSession).toHaveBeenCalledTimes(2)
    expect(mock.connection.newSession).toHaveBeenLastCalledWith('/workspace', servers)
    expect(mock.connection.resumeSession).not.toHaveBeenCalled()
  })
  it('未声明 HTTP 时照常交接，不向适配器发送历史入口', async () => {
    setAcpHistoryEndpoint(() => 'http://127.0.0.1/mcp')
    await runAcpAgent(options)
    expect(mock.connection.newSession).toHaveBeenCalledWith('/workspace', servers)
  })
})

describe('ACP 唤醒回放与新轮次隔离', () => {
  const textUpdate = (text: string) => ({
    sessionUpdate: 'agent_message_chunk', content: { type: 'text', text },
  })

  function replaySource(reply = '本轮回复') {
    const source = new ManualTurnSource('session', async () => {
      source.handleUpdate(textUpdate(reply))
      return 'end_turn'
    })
    const result = { source, configOptions: [{
      id: 'mode', type: 'select', category: 'mode', currentValue: 'build',
      options: [{ value: 'build', name: 'Build' }, { value: 'plan', name: 'Plan' }],
    }] }
    vi.mocked(mock.connection.resumeSession).mockImplementation(async () => {
      source.handleUpdate(textUpdate('上一轮回复'))
      return result
    })
    return source
  }

  it('切模式自动唤醒后再发送，不把恢复回放当成新回复', async () => {
    replaySource()
    expect(await setAcpSessionMode(agent.id, 'conversation', 'plan', {
      agent, workspacePath: '/workspace', loadSessionId: 'session', mcpServers: servers,
    })).toEqual({ ok: true })
    const events: AgentStreamEvent[] = []
    expect((await runAcpAgent({ ...options, onEvent: (event) => events.push(event) })).finishReason).toBe('done')
    expect(events.filter((event) => event.type === 'text-delta')).toEqual([
      { type: 'text-delta', delta: '本轮回复' },
    ])
    expect(mock.connection.resumeSession).toHaveBeenCalledTimes(1)
    expect(mock.connection.newSession).not.toHaveBeenCalled()
  })

  it('空闲超过回收时限后唤醒，只向本轮事件流发送新回复', async () => {
    vi.useFakeTimers()
    await runAcpAgent(options)
    await vi.advanceTimersByTimeAsync(11 * 60_000)
    expect(listAcpProcesses()).toEqual([])
    expect(mock.connection.close).toHaveBeenCalledTimes(1)
    replaySource()
    expect(await setAcpSessionMode(agent.id, 'conversation', 'plan', {
      agent, workspacePath: '/workspace', loadSessionId: 'session', mcpServers: servers,
    })).toEqual({ ok: true })
    const events: AgentStreamEvent[] = []
    await runAcpAgent({ ...options, loadSessionId: 'session', onEvent: (event) => events.push(event) })
    expect(events.filter((event) => event.type === 'text-delta')).toEqual([
      { type: 'text-delta', delta: '本轮回复' },
    ])
    expect(mock.connection.newSession).toHaveBeenCalledTimes(1)
    expect(mock.connection.resumeSession).toHaveBeenCalledTimes(1)
  })

  it('恢复后的配置同步也可能排入回放，清理边界必须在配置同步之后', async () => {
    const source = replaySource()
    const events: AgentStreamEvent[] = []
    await runAcpAgent({ ...options, loadSessionId: 'session', modeId: 'plan',
      onSessionCreated: () => {
        vi.mocked(mock.connection.setConfigOption).mockImplementationOnce(async () => {
          source.handleUpdate(textUpdate('配置同步期间的旧回复'))
          return null
        })
      },
      onEvent: (event) => events.push(event),
    })
    expect(mock.connection.setConfigOption).toHaveBeenCalledWith('session', 'mode', 'plan')
    expect(events.filter((event) => event.type === 'text-delta')).toEqual([
      { type: 'text-delta', delta: '本轮回复' },
    ])
  })

  it('复用常驻来源时也丢掉空闲残留和旧 stop，但不丢本轮及时到达的内容', async () => {
    const source = replaySource()
    await runAcpAgent({ ...options, loadSessionId: 'session' })
    source.handleUpdate(textUpdate('上一轮回复'))
    source.stop('end_turn')
    const events: AgentStreamEvent[] = []
    await runAcpAgent({ ...options, onEvent: (event) => events.push(event) })
    expect(events.filter((event) => event.type === 'text-delta')).toEqual([
      { type: 'text-delta', delta: '本轮回复' },
    ])
    expect(source.drainAll()).toEqual([])
  })

  it('历史读取仍保留回放，新回复即使与历史完全相同也不能按文字去重', async () => {
    const source = replaySource('上一轮回复')
    const messages = await replayAcpSession({ agent, conversationId: 'conversation',
      workspacePath: '/workspace', sessionId: 'session', mcpServers: servers })
    expect(messages[0].parts).toEqual([{ type: 'text', text: '上一轮回复' }])
    // 模拟空闲时残留的同文通知；随后 prompt 真的再次回答同样的内容。
    source.handleUpdate(textUpdate('上一轮回复'))
    const events: AgentStreamEvent[] = []
    mock.connection.injectHistory = vi.fn(async () => {
      source.handleUpdate(textUpdate('上一轮回复'))
      return 'injected' as const
    })
    const history = [{ ...options.history[0], id: 'old' }, ...options.history]
    await runAcpAgent({ ...options, history, handoff: {
      sessionId: 'session', beforeDelivery: vi.fn(async () => {}), onDelivered: vi.fn(),
    }, onEvent: (event) => events.push(event) })
    expect(events.filter((event) => event.type === 'text-delta')).toEqual([
      { type: 'text-delta', delta: '上一轮回复' },
    ])
  })
})

describe('ACP 会话引擎 MCP 链路', () => {
  /** 防回归：原生历史注入优先，明确不支持才 inline；结果未知不能双重投递。 */
  it.each(['injected', 'unsupported'] as const)('交接优先原生注入：%s', async (delivery) => {
    const result = await vi.mocked(mock.connection.newSession).getMockImplementation()!('/workspace')
    const beforeDelivery = vi.fn(async () => {})
    const onDelivered = vi.fn()
    mock.connection.injectHistory = vi.fn(async () => {
      expect(beforeDelivery).toHaveBeenCalledWith('session')
      expect(result.source.prompt).not.toHaveBeenCalled()
      return delivery
    })
    const previous = { ...options.history[0], id: 'previous', parts: [{ type: 'text' as const, text: 'previous answer' }] }
    const events: AgentStreamEvent[] = []
    const outcome = await runAcpAgent({ ...options, history: [previous, ...options.history], onEvent: (event) => events.push(event),
      handoff: { beforeDelivery, onDelivered } })
    expect(outcome.finishReason).toBe('done')
    expect(mock.connection.injectHistory).toHaveBeenCalledWith('session', [previous])
    const prompt = vi.mocked(result.source.prompt).mock.calls[0][0]
    expect(JSON.stringify(prompt).includes('conversation_handoff')).toBe(delivery === 'unsupported')
    expect(onDelivered).toHaveBeenCalledWith('session', 'user')
    expect(events.at(-1)).toMatchObject({ type: 'finish', handoff: { mode: 'initial', messages: 1,
      delivery: delivery === 'injected' ? 'native' : 'text',
      ...(delivery === 'unsupported' ? { preview: expect.stringContaining('previous answer') } : {}),
    } })
  })

  it('切回已有目标只交接增量，连续下一轮不重复交接', async () => {
    const result = await vi.mocked(mock.connection.newSession).getMockImplementation()!('/workspace')
    mock.connection.injectHistory = vi.fn(async () => 'injected' as const)
    const beforeDelivery = vi.fn(async () => {})
    const onDelivered = vi.fn()
    await runAcpAgent({ ...options, handoff: { beforeDelivery, onDelivered } })
    const delta = { ...options.history[0], id: 'delta' }
    const events: AgentStreamEvent[] = []
    const onEvent = (event: AgentStreamEvent) => events.push(event)
    await runAcpAgent({ ...options, onEvent, history: [...options.history, delta, { ...delta, id: 'next' }],
      handoff: { sessionId: 'session', coveredThrough: 'user', beforeDelivery, onDelivered } })
    expect(mock.connection.injectHistory).toHaveBeenCalledExactlyOnceWith('session', [delta])
    expect(mock.connection.newSession).toHaveBeenCalledTimes(1)
    expect(result.source.prompt).toHaveBeenCalledTimes(2)
    expect(events.at(-1)).toMatchObject({ type: 'finish', handoff: { mode: 'incremental', messages: 1 } })
    await runAcpAgent({ ...options, onEvent, history: [...options.history, delta],
      handoff: { sessionId: 'session', coveredThrough: 'user', beforeDelivery, onDelivered } })
    expect(events.at(-1)).not.toHaveProperty('handoff')
    expect(mock.connection.injectHistory).toHaveBeenCalledTimes(1)
  })

  it('原生注入结果未知不 inline 重试，下次用新原生会话完整交接', async () => {
    const result = await vi.mocked(mock.connection.newSession).getMockImplementation()!('/workspace')
    mock.connection.injectHistory = vi.fn(async () => { throw new Error('connection lost') })
    const handoff = { beforeDelivery: vi.fn(async () => {}), onDelivered: vi.fn() }
    const history = [{ ...options.history[0], id: 'old' }, ...options.history]
    const events: AgentStreamEvent[] = []
    const onEvent = (event: AgentStreamEvent) => events.push(event)
    expect((await runAcpAgent({ ...options, history, handoff, onEvent })).finishReason).toBe('error')
    expect(events.at(-1)).toMatchObject({ type: 'finish', handoff: { mode: 'unconfirmed' } })
    expect(result.source.prompt).not.toHaveBeenCalled()
    expect(handoff.onDelivered).not.toHaveBeenCalled()
    mock.connection.injectHistory = vi.fn(async () => 'injected' as const)
    await runAcpAgent({ ...options, history, loadSessionId: 'session', onEvent,
      handoff: { ...handoff, sessionId: 'session', coveredThrough: 'old', pending: true } })
    expect(events.at(-1)).toMatchObject({ type: 'finish', handoff: { mode: 'rebuilt', messages: 1 } })
    expect(mock.connection.newSession).toHaveBeenCalledTimes(2)
    expect(mock.connection.resumeSession).not.toHaveBeenCalled()
    expect(mock.connection.injectHistory).toHaveBeenCalledWith('session', [history[0]])
  })

  it('原生恢复失败后丢弃覆盖锚点，向新会话完整交接', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(mock.connection.resumeSession).mockRejectedValueOnce(new Error('session missing'))
    mock.connection.injectHistory = vi.fn(async () => 'injected' as const)
    const history = [{ ...options.history[0], id: 'old' }, ...options.history]
    await runAcpAgent({ ...options, history, loadSessionId: 'missing', handoff: {
      sessionId: 'missing', coveredThrough: 'old', beforeDelivery: vi.fn(async () => {}), onDelivered: vi.fn(),
    } })
    expect(mock.connection.injectHistory).toHaveBeenCalledWith('session', [history[0]])
  })

  it.each([
    'session in use', 'connection lost', 'authentication required',
    'authentication method not supported', 'model not supported', 'session authentication token expired',
  ])('恢复错误 %s 不应擅自建新会话', async (message) => {
    vi.mocked(mock.connection.resumeSession).mockRejectedValueOnce(new Error(message))
    const onDelivered = vi.fn()
    expect((await runAcpAgent({ ...options, loadSessionId: 'session', handoff: {
      sessionId: 'session', beforeDelivery: vi.fn(async () => {}), onDelivered,
    } })).finishReason).toBe('error')
    expect(mock.connection.newSession).not.toHaveBeenCalled()
    expect(onDelivered).not.toHaveBeenCalled()
  })

  it('原生注入挂起时停止仍可收场，并保留 pending 供下次新建', async () => {
    const controller = new AbortController()
    const onDelivered = vi.fn()
    mock.connection.injectHistory = vi.fn(() => new Promise<'injected' | 'unsupported'>(() => {}))
    const task = runAcpAgent({ ...options, signal: controller.signal,
      history: [{ ...options.history[0], id: 'old' }, ...options.history],
      handoff: { beforeDelivery: vi.fn(async () => {}), onDelivered } })
    await vi.waitFor(() => expect(mock.connection.injectHistory).toHaveBeenCalled())
    controller.abort()
    expect((await task).finishReason).toBe('aborted')
    expect(onDelivered).not.toHaveBeenCalled()
  })

  it('投递账本写盘失败时不能注入历史或发送 prompt', async () => {
    const result = await vi.mocked(mock.connection.newSession).getMockImplementation()!('/workspace')
    mock.connection.injectHistory = vi.fn(async () => 'injected' as const)
    const onDelivered = vi.fn()
    expect((await runAcpAgent({ ...options,
      history: [{ ...options.history[0], id: 'old' }, ...options.history],
      handoff: { beforeDelivery: async () => { throw new Error('disk full') }, onDelivered },
    })).finishReason).toBe('error')
    expect(mock.connection.injectHistory).not.toHaveBeenCalled()
    expect(result.source.prompt).not.toHaveBeenCalled()
    expect(onDelivered).not.toHaveBeenCalled()
  })

  it('配置未变时复用活会话，不重启也不重复恢复', async () => {
    expect((await runAcpAgent(options)).finishReason).toBe('done')
    expect(mock.connection.newSession).toHaveBeenCalledWith('/workspace', servers)
    await runAcpAgent({ ...options, mcpServers: structuredClone(servers) })
    expect(mock.connection.newSession).toHaveBeenCalledTimes(1)
    expect(mock.connection.resumeSession).not.toHaveBeenCalled()
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(mock.connection.close).not.toHaveBeenCalled()
  })

  it('清空 MCP 后下一轮重启并恢复当前 session，后续不重复重启', async () => {
    await runAcpAgent(options)
    const onSessionCreated = vi.fn()

    expect((await runAcpAgent({ ...options, mcpServers: [], onSessionCreated })).finishReason).toBe('done')

    expect(spawn).toHaveBeenCalledTimes(2)
    expect(mock.connection.close).toHaveBeenCalledTimes(1)
    expect(mock.connection.resumeSession).toHaveBeenCalledWith('session', '/workspace', [])
    expect(onSessionCreated).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 'session' }))
    await runAcpAgent({ ...options, mcpServers: [] })
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(mock.connection.newSession).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['URL', [{ ...servers[0], type: 'http', url: 'https://example.com/new', headers: [] }]],
    ['凭据', [{ ...servers[0], type: 'http', url: 'https://example.com/mcp', headers: [{ name: 'Authorization', value: 'Bearer changed' }] }]],
    ['新增 server', [...servers, { type: 'stdio', name: 'files', command: 'mcp-files', args: [], env: [] }]],
  ] satisfies [string, AcpMcpServer[]][])('所选 server 的%s变化也触发重启', async (_name, mcpServers) => {
    await runAcpAgent(options)

    await runAcpAgent({ ...options, mcpServers })

    expect(spawn).toHaveBeenCalledTimes(2)
    expect(mock.connection.resumeSession).toHaveBeenCalledWith('session', '/workspace', mcpServers)
  })

  it('配置项顺序变化不误重启，但 stdio 参数 / 环境变量变化会重启', async () => {
    const stdio: AcpMcpServer = {
      type: 'stdio', name: 'files', command: 'mcp-files', args: ['--root', '/workspace'],
      env: [{ name: 'A', value: 'a' }, { name: 'B', value: 'b' }],
    }
    await runAcpAgent({ ...options, mcpServers: [...servers, stdio] })
    await runAcpAgent({ ...options, mcpServers: [{ ...stdio, env: [...stdio.env].reverse() }, ...servers] })
    expect(spawn).toHaveBeenCalledTimes(1)

    const changed = { ...stdio, args: ['/workspace', '--root'], env: [{ name: 'A', value: 'changed' }] }
    await runAcpAgent({ ...options, mcpServers: [...servers, changed] })
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(mock.connection.resumeSession).toHaveBeenCalledWith('session', '/workspace', [...servers, changed])
  })

  it('重启后恢复失败时新建，并记录最新配置避免每轮重启', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await runAcpAgent(options)
    vi.mocked(mock.connection.resumeSession).mockRejectedValueOnce(new Error('not supported'))

    expect((await runAcpAgent({ ...options, mcpServers: [] })).finishReason).toBe('done')
    expect(mock.connection.newSession).toHaveBeenLastCalledWith('/workspace', [])
    await runAcpAgent({ ...options, mcpServers: [] })
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(mock.connection.newSession).toHaveBeenCalledTimes(2)
  })

  it('排队轮次等上一轮完成才重启，后续轮次仍串行复用新进程', async () => {
    const result = await vi.mocked(mock.connection.newSession).getMockImplementation()!('/workspace', servers)
    let finish!: (message: { kind: 'stop'; stopReason: string }) => void
    vi.mocked(result.source.nextUpdate).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
    const first = runAcpAgent(options)
    await vi.waitFor(() => expect(result.source.prompt).toHaveBeenCalledTimes(1))

    const second = runAcpAgent({ ...options, mcpServers: [] })
    const third = runAcpAgent({ ...options, mcpServers: [] })
    await Promise.resolve()
    expect(mock.connection.close).not.toHaveBeenCalled()
    finish({ kind: 'stop', stopReason: 'end_turn' })

    expect((await Promise.all([first, second, third])).map((r) => r.finishReason)).toEqual(['done', 'done', 'done'])
    expect(spawn).toHaveBeenCalledTimes(2)
    expect(mock.connection.resumeSession).toHaveBeenCalledTimes(1)
    expect(result.source.prompt).toHaveBeenCalledTimes(3)
  })

  it('新建会话时就注入配置，第一轮无需额外重启', async () => {
    await createAcpSession({ agent, conversationId: 'conversation', workspacePath: '/workspace', mcpServers: servers })
    await runAcpAgent(options)

    expect(mock.connection.newSession).toHaveBeenCalledWith('/workspace', servers)
    expect(spawn).toHaveBeenCalledTimes(1)
    expect(mock.connection.resumeSession).not.toHaveBeenCalled()
  })

  it('恢复会话传入 MCP', async () => {
    expect((await runAcpAgent({ ...options, loadSessionId: 'old' })).finishReason).toBe('done')
    expect(mock.connection.resumeSession).toHaveBeenCalledWith('old', '/workspace', servers)
    expect(mock.connection.newSession).not.toHaveBeenCalled()
  })

  it('恢复失败退回新建时保留同一份 MCP', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(mock.connection.resumeSession).mockRejectedValueOnce(new Error('not supported'))
    expect((await runAcpAgent({ ...options, loadSessionId: 'old' })).finishReason).toBe('done')
    expect(mock.connection.newSession).toHaveBeenCalledWith('/workspace', servers)
  })

  it('打开会话/重启所用的回放入口透传 MCP', async () => {
    await replayAcpSession({ agent, conversationId: 'conversation', workspacePath: '/workspace', sessionId: 'old', mcpServers: servers })
    expect(mock.connection.resumeSession).toHaveBeenCalledWith('old', '/workspace', servers)
  })

  it('回放连接失败明确标出阶段，清理假进程后可以重新加载', async () => {
    vi.mocked(mock.connection.initialize).mockRejectedValueOnce(new Error('initialization failed'))
    await expect(replayAcpSession({ agent, conversationId: 'conversation', workspacePath: '/workspace', sessionId: 'old' }))
      .rejects.toThrow('Agent 启动或连接失败：initialization failed')
    expect(mock.connection.close).toHaveBeenCalledTimes(1)
    await replayAcpSession({ agent, conversationId: 'conversation', workspacePath: '/workspace', sessionId: 'old' })
    expect(mock.connection.resumeSession).toHaveBeenCalledWith('old', '/workspace', [])
  })

  it('回放历史失败保留原会话语义，不退回新建并清理连接', async () => {
    vi.mocked(mock.connection.resumeSession).mockRejectedValueOnce(new Error('session missing'))
    await expect(replayAcpSession({ agent, conversationId: 'conversation', workspacePath: '/workspace', sessionId: 'old' }))
      .rejects.toThrow('原会话历史加载失败：session missing')
    expect(mock.connection.newSession).not.toHaveBeenCalled()
    expect(mock.connection.close).toHaveBeenCalledTimes(1)
  })

  it.each([undefined, 'old'])('切档自动激活也携带 MCP（绑定会话：%s）', async (loadSessionId) => {
    await setAcpSessionMode(agent.id, 'conversation', 'mode', {
      agent, workspacePath: '/workspace', loadSessionId, mcpServers: servers,
    })
    if (loadSessionId) {
      expect(mock.connection.resumeSession).toHaveBeenCalledWith('old', '/workspace', servers)
    } else {
      expect(mock.connection.newSession).toHaveBeenCalledWith('/workspace', servers)
    }
  })
})

describe('ACP 协作 MCP', () => {
  it('会话开启协作且对端支持 HTTP MCP 时注入 fizz-workers，token 只在会话内有效', async () => {
    setAcpWorkersEndpoint(() => 'http://127.0.0.1/workers-mcp')
    const init = await mock.connection.initialize()
    vi.mocked(mock.connection.initialize).mockResolvedValue({ ...init, mcpHttp: true })
    const result = await vi.mocked(mock.connection.newSession).getMockImplementation()!('/workspace')
    let authorization = ''
    let activeDuringTurn: ReturnType<typeof acpWorkersAccess>
    vi.mocked(result.source.prompt).mockImplementationOnce(async () => {
      const server = vi.mocked(mock.connection.newSession).mock.calls[0]?.[1]?.find((item) => item.name === 'fizz-workers')
      if (server?.type !== 'http') throw new Error('Missing workers server')
      expect(server.url).toBe('http://127.0.0.1/workers-mcp')
      authorization = server.headers[0]!.value
      activeDuringTurn = acpWorkersAccess(authorization)
    })
    expect((await runAcpAgent({ ...options, collaborationEnabled: true })).finishReason).toBe('done')
    expect(activeDuringTurn).toEqual({ conversationId: 'conversation', active: true, turnId: options.requestId })
    expect(acpWorkersAccess(authorization)).toEqual({ conversationId: 'conversation', active: false, turnId: undefined })
    expect(acpWorkersAccess('Bearer wrong')).toBeUndefined()
    disposeAcpSessions()
    expect(acpWorkersAccess(authorization)).toBeUndefined()
  })

  it('协作开关关闭或对端不支持 HTTP 时不注入 fizz-workers', async () => {
    setAcpWorkersEndpoint(() => 'http://127.0.0.1/workers-mcp')
    const init = await mock.connection.initialize()
    vi.mocked(mock.connection.initialize).mockResolvedValue({ ...init, mcpHttp: true })
    await runAcpAgent({ ...options, collaborationEnabled: false })
    expect(mock.connection.newSession).toHaveBeenLastCalledWith('/workspace', servers)

    disposeAcpSessions()
    vi.mocked(mock.connection.initialize).mockResolvedValue({ ...init, mcpHttp: false })
    await runAcpAgent({ ...options, collaborationEnabled: true })
    expect(mock.connection.newSession).toHaveBeenLastCalledWith('/workspace', servers)
  })
})

describe('ACP 浏览器 MCP', () => {
  it('会话开启浏览器且对端支持 HTTP MCP 时注入 fizz-browser，token 只在会话内有效', async () => {
    setAcpBrowserEndpoint(() => 'http://127.0.0.1/browser-mcp')
    const init = await mock.connection.initialize()
    vi.mocked(mock.connection.initialize).mockResolvedValue({ ...init, mcpHttp: true })
    const result = await vi.mocked(mock.connection.newSession).getMockImplementation()!('/workspace')
    let authorization = ''
    let activeDuringTurn: ReturnType<typeof acpBrowserAccess>
    vi.mocked(result.source.prompt).mockImplementationOnce(async () => {
      const server = vi.mocked(mock.connection.newSession).mock.calls[0]?.[1]?.find((item) => item.name === 'fizz-browser')
      if (server?.type !== 'http') throw new Error('Missing browser server')
      expect(server.url).toBe('http://127.0.0.1/browser-mcp')
      authorization = server.headers[0]!.value
      activeDuringTurn = acpBrowserAccess(authorization)
    })
    expect((await runAcpAgent({ ...options, browserEnabled: true })).finishReason).toBe('done')
    expect(activeDuringTurn).toEqual({ conversationId: 'conversation', active: true, turnId: options.requestId })
    expect(acpBrowserAccess(authorization)).toEqual({ conversationId: 'conversation', active: false, turnId: undefined })
    expect(acpBrowserAccess('Bearer wrong')).toBeUndefined()
    disposeAcpSessions()
    expect(acpBrowserAccess(authorization)).toBeUndefined()
  })

  it('浏览器开关关闭或对端不支持 HTTP 时不注入 fizz-browser', async () => {
    setAcpBrowserEndpoint(() => 'http://127.0.0.1/browser-mcp')
    const init = await mock.connection.initialize()
    vi.mocked(mock.connection.initialize).mockResolvedValue({ ...init, mcpHttp: true })
    await runAcpAgent({ ...options, browserEnabled: false })
    expect(mock.connection.newSession).toHaveBeenLastCalledWith('/workspace', servers)

    disposeAcpSessions()
    vi.mocked(mock.connection.initialize).mockResolvedValue({ ...init, mcpHttp: false })
    await runAcpAgent({ ...options, browserEnabled: true })
    expect(mock.connection.newSession).toHaveBeenLastCalledWith('/workspace', servers)
  })

  it('浏览器开关打开后触发会话重启并带上 fizz-browser，对端拒绝时移除重试一次', async () => {
    setAcpBrowserEndpoint(() => 'http://127.0.0.1/browser-mcp')
    const init = await mock.connection.initialize()
    vi.mocked(mock.connection.initialize).mockResolvedValue({ ...init, mcpHttp: true })
    await runAcpAgent({ ...options, browserEnabled: false })
    expect(mock.connection.newSession).toHaveBeenCalledWith('/workspace', servers)

    await runAcpAgent({ ...options, browserEnabled: true })
    expect(mock.connection.resumeSession).toHaveBeenCalledTimes(1)
    const resumed = vi.mocked(mock.connection.resumeSession).mock.calls[0]?.[2]
    expect(resumed?.some((item) => item.name === 'fizz-browser')).toBe(true)

    disposeAcpSessions()
    vi.mocked(mock.connection.newSession).mockRejectedValueOnce(new Error('Unsupported MCP server: fizz-browser'))
    expect((await runAcpAgent({ ...options, browserEnabled: true })).finishReason).toBe('done')
    expect(mock.connection.newSession).toHaveBeenLastCalledWith('/workspace', servers)
  })
})
