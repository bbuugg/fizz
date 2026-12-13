/** 防回归：Pi 的 display-only terminal 通过 _meta 发送增量输出，实时和回放都不能展开为空。所有进程/连接均 mock。 */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentStreamEvent } from '@fizz/contracts/types'
import type { AcpConnection, AcpTurnSource } from './protocol/types'
import type { AcpInputMemory } from './acp'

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
import { disposeAcpSessions, replayAcpSession, runAcpAgent, toAcpStreamEvent } from './acp'

const start = {
  sessionUpdate: 'tool_call', toolCallId: 'bash-1', title: 'printf "hello\\nworld\\n"',
  kind: 'execute', status: 'in_progress',
  content: [{ type: 'terminal', terminalId: 'bash-1' }],
  _meta: { terminal_info: { terminal_id: 'bash-1', cwd: '/workspace' } },
}
const output = (data: string, terminalId = 'bash-1') => ({
  sessionUpdate: 'tool_call_update', toolCallId: 'bash-1', status: 'in_progress',
  _meta: { terminal_output: { terminal_id: terminalId, data } },
})
const finish = {
  sessionUpdate: 'tool_call_update', toolCallId: 'bash-1', status: 'completed',
  _meta: { terminal_exit: { terminal_id: 'bash-1', exit_code: 0, signal: null } },
}
const terminalText = (text: string) => ({ type: 'content', content: { type: 'text', text } })

describe('ACP display-only terminal 转换', () => {
  it('流式阶段从 bash 占位标题补成命令，即使没有新输出也更新卡片', () => {
    const memory: AcpInputMemory = new Map()
    toAcpStreamEvent({ ...start, title: 'bash' }, memory)
    expect(toAcpStreamEvent({
      sessionUpdate: 'tool_call_update', toolCallId: 'bash-1', title: start.title,
    }, memory)).toContainEqual(expect.objectContaining({ type: 'tool-call', title: start.title }))
    expect(toAcpStreamEvent(output('hello\n'), memory)).toContainEqual(
      expect.objectContaining({ title: start.title }),
    )
  })

  it('把输出增量累积为完整 content；完成事件没有 rawOutput 也保留结果', () => {
    const memory: AcpInputMemory = new Map()
    toAcpStreamEvent(start, memory)
    expect(toAcpStreamEvent(output('hello\n'), memory)).toEqual([
      expect.objectContaining({ type: 'tool-call', acpContent: [start.content[0], terminalText('hello\n')] }),
    ])
    expect(toAcpStreamEvent(output('world\n'), memory)).toEqual([
      expect.objectContaining({ type: 'tool-call', acpContent: [start.content[0], terminalText('hello\nworld\n')] }),
    ])
    expect(toAcpStreamEvent(finish, memory)).toContainEqual(expect.objectContaining({
      type: 'tool-result', output: { stdout: 'hello\nworld\n', exitCode: 0, signal: null }, isError: false,
    }))
  })

  it('重复的输出分片是实际输出，不能被去重', () => {
    const memory: AcpInputMemory = new Map()
    toAcpStreamEvent(start, memory)
    toAcpStreamEvent(output('x\n'), memory)
    expect(toAcpStreamEvent(output('x\n'), memory)).toContainEqual(expect.objectContaining({
      acpContent: [start.content[0], terminalText('x\nx\n')],
    }))
  })

  it('终态同帧的最后一段输出、失败状态和退出码一起保留', () => {
    const memory: AcpInputMemory = new Map()
    toAcpStreamEvent(start, memory)
    const events = toAcpStreamEvent({
      ...finish, status: 'failed', _meta: {
        ...output('permission denied\n')._meta,
        terminal_exit: { terminal_id: 'bash-1', exit_code: 1, signal: null },
      },
    }, memory)
    expect(events).toContainEqual(expect.objectContaining({ acpContent: [start.content[0], terminalText('permission denied\n')] }))
    expect(events).toContainEqual(expect.objectContaining({
      type: 'tool-result', isError: true, output: { stdout: 'permission denied\n', exitCode: 1, signal: null },
    }))
  })

  it('不串入其他 terminal 的输出，也不接收畸形 meta', () => {
    const memory: AcpInputMemory = new Map()
    toAcpStreamEvent(start, memory)
    expect(toAcpStreamEvent(output('wrong', 'other'), memory)).toEqual([])
    expect(toAcpStreamEvent({ ...output(''), _meta: { terminal_output: { terminal_id: 'bash-1', data: {} } } }, memory)).toEqual([])
    expect(toAcpStreamEvent({ ...finish, rawOutput: { text: 'native output' } }, memory)).toContainEqual(
      expect.objectContaining({ type: 'tool-result', output: { text: 'native output' } }),
    )
  })

  it('重发终端引用时不丢已累积输出，原始文本内容也保留', () => {
    const memory: AcpInputMemory = new Map()
    toAcpStreamEvent(start, memory)
    toAcpStreamEvent(output('hello\n'), memory)
    expect(toAcpStreamEvent({ ...output('world\n'), content: [...start.content, terminalText('extra')] }, memory))
      .toContainEqual(expect.objectContaining({
        acpContent: [...start.content, terminalText('extra'), terminalText('hello\nworld\n')],
      }))
  })
})

const agent = { id: 'pi-test', name: 'Pi', command: 'mock-agent', args: [], preset: 'pi' }
let source: AcpTurnSource
beforeEach(() => {
  vi.clearAllMocks()
  source = {
    sessionId: 'session', prompt: vi.fn(async () => {}),
    nextUpdate: vi.fn(async () => ({ kind: 'stop' as const, stopReason: 'end_turn' })),
    drainAll: vi.fn(() => []),
  }
  const result = { source, configOptions: null, modes: null }
  mock.connection = {
    version: 'v1',
    initialize: vi.fn(async () => ({
      promptImage: null, canList: false, canDelete: false, canFork: false,
      canClose: false, canCancel: true, authMethods: [],
    })),
    newSession: vi.fn(async () => result), resumeSession: vi.fn(async () => result),
    forkSession: vi.fn(async () => result), closeSession: vi.fn(), cancelTurn: vi.fn(),
    setConfigOption: vi.fn(), setMode: vi.fn(), listSessions: vi.fn(), deleteSession: vi.fn(),
    login: vi.fn(), logout: vi.fn(), close: vi.fn(),
  }
})
afterEach(() => { disposeAcpSessions(); vi.restoreAllMocks() })

describe('Pi 终端实时与回放链路', () => {
  const updates = [
    { ...start, title: 'bash' },
    { sessionUpdate: 'tool_call_update', toolCallId: 'bash-1', title: start.title },
    output('hello\n'), output('world\n'), finish,
  ]

  it('实时轮次推送完整输出', async () => {
    for (const update of updates) vi.mocked(source.nextUpdate).mockResolvedValueOnce({ kind: 'session_update', update })
    const events: AgentStreamEvent[] = []
    await runAcpAgent({
      agent, conversationId: 'conv', requestId: 'request',
      workspace: { id: 'ws', name: 'Workspace', path: '/workspace', createdAt: 0, updatedAt: 0 },
      history: [{ id: 'u', role: 'user', parts: [{ type: 'text', text: 'hello' }], createdAt: 0 }],
      onEvent: (event) => { events.push(event) },
    })
    expect(events).toContainEqual(expect.objectContaining({
      type: 'tool-call', acpContent: [start.content[0], terminalText('hello\nworld\n')],
    }))
    expect(events).toContainEqual(expect.objectContaining({ type: 'tool-result', output: expect.objectContaining({ stdout: 'hello\nworld\n' }) }))
  })

  it('历史回放合成单张工具卡，保留命令标题、累积内容和最终结果', async () => {
    vi.mocked(source.drainAll).mockReturnValueOnce(updates.map((update) => ({ kind: 'session_update', update })))
    const messages = await replayAcpSession({ agent, conversationId: 'conv', workspacePath: '/workspace', sessionId: 'session' })
    expect(messages).toHaveLength(1)
    expect(messages[0].parts).toEqual([expect.objectContaining({
      type: 'tool-call', title: start.title, toolAdapterProfile: 'pi',
      acpContent: [start.content[0], terminalText('hello\nworld\n')],
      output: { stdout: 'hello\nworld\n', exitCode: 0, signal: null },
    })])
  })
})
