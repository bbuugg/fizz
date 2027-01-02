/**
 * 防回归：编排层把「一轮完成」与「进程结束」分开，避免误判等待、串写、重启残留和依赖提前放行。
 *
 * worker_agents 默认只列已安装且可委派的配置；全量查询也不能泄露启动参数或环境变量。
 *
 * completed 只代表当前一轮结束（交互式 CLI 还停在提示符上），此时 worker_send 应能再开
 * 一轮并重新进入 running；只有进程真正退出（processEndedAt）后才拒绝写入。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrchestrationDispatch, OrchestrationMessage, OrchestrationRun, OrchestrationTask } from '@fizz/workspace/orchestration'
import type { CliAgentView } from '@fizz/workspace/terminal-agent'
import type { AgentConfirmInput } from '@fizz/agent/types'

const mock = vi.hoisted(() => {
  const data = {
    orchestrationRuns: [] as OrchestrationRun[],
    orchestrationTasks: [] as OrchestrationTask[],
    orchestrationDispatches: [] as OrchestrationDispatch[],
    orchestrationMessages: [] as OrchestrationMessage[]
  }
  return {
    data,
    profile: { completionMode: 'auto', enabled: true },
    cliAgents: [] as CliAgentView[],
    workerRuntimes: new Map<string, {
      terminalId: string
      write(text: string): boolean
      kill(): void
      beginRound?(message?: string): void
    }>(),
    write: vi.fn<(terminalId: string, data: string) => boolean>(() => true),
    kill: vi.fn(),
    detach: vi.fn(),
    screenText: '',
    peer: null as null | {
      onData(buf: Buffer): void
      onExit(code: number, killed?: boolean): void
      onProgress(progress: unknown): void
      send(message: unknown): void
    },
    terminalStatus: undefined as undefined | {
      state: string
      active: boolean
      waitingForInput?: boolean
      message?: string
      agentId?: string
      agentName?: string
      prompt?: string
    },
    terminalStatuses: [] as Array<{
      terminalId: string
      agentId: string
      agentName: string
      state: string
      active: boolean
      conversationId?: string
      workspaceId?: string
      message?: string
      prompt?: string
    }>,
    terminalInfo: undefined as undefined | {
      tab: { id: string; cwd: string; shellId: string }
      conversationId: string
      workspaceId: string
    },
    observe: vi.fn(),
    applyHookEvent: vi.fn(),
    conversations: new Map<string, { id: string; archivedAt?: number }>(),
    queue: [] as unknown[],
    queuePaused: false,
    activeByConversation: new Map<string, string>(),
    startingByConversation: new Set<string>(),
    startTurn: vi.fn(async (_input: unknown): Promise<unknown> => ({ ok: true, run: {} }))
  }
})

vi.mock('./state', () => ({
  domain: {
    getWorkspace: () => ({ id: 'ws', path: '/ws' }),
    getConversation: (id: string) => mock.conversations.get(id),
    getConversationQueueState: () => ({
      items: mock.queue,
      paused: mock.queuePaused,
      pausedReason: mock.queuePaused ? ('failed' as const) : null
    })
  },
  chatRuns: {
    activeByConversation: mock.activeByConversation,
    startingByConversation: mock.startingByConversation
  },
  store: {
    mutate: <T,>(fn: (data: typeof mock.data) => T): T => fn(mock.data),
    snapshot: () => mock.data,
    flushCore: async () => undefined
  },
  markDirty: vi.fn(),
  orchestrationWorkers: mock.workerRuntimes
}))

vi.mock('./chat-turn', () => ({
  startTurn: (input: unknown) => mock.startTurn(input)
}))

vi.mock('./terminal/persistent', () => ({
  terminalSessions: {
    connect: vi.fn((_url: URL, _create: unknown, peer: typeof mock.peer) => {
      mock.peer = peer
      return { detach: mock.detach, screenText: async () => mock.screenText }
    }),
    info: (id: string) => (mock.terminalInfo && mock.terminalInfo.tab.id === id ? mock.terminalInfo : undefined),
    observe: (id: string, peer: typeof mock.peer) => {
      mock.observe(id, peer)
      mock.peer = peer
      return { detach: mock.detach, screenText: async () => mock.screenText }
    },
    write: (terminalId: string, data: string) => mock.write(terminalId, data),
    kill: () => {
      mock.kill()
      return true
    }
  }
}))

vi.mock('./terminal/pty', () => ({
  openTerminalSession: vi.fn()
}))

vi.mock('./terminal/agent-resolver', () => ({
  resolveCliLaunch: () => ({ command: 'claude', args: [] }),
  canDelegate: (id: string) => {
    const agent = mock.cliAgents.find(agent => agent.id === id)
    return agent ? agent.enabled && agent.allowDelegation && agent.promptMode !== 'none' : mock.profile.enabled
  },
  cliProfile: (id: string) => ({ id, name: 'Claude Code', ...mock.profile }),
  listCliAgents: () => mock.cliAgents
}))

vi.mock('./terminal/agent-hooks', () => ({
  hasCliAgentCompletionHook: () => true
}))

vi.mock('./terminal/agent-status', () => ({
  getTerminalAgentStatus: () => mock.terminalStatus,
  listTerminalAgentStatuses: () => mock.terminalStatuses,
  applyTerminalHookEvent: (terminalId: string, input: { event: string; prompt?: string }) => {
    mock.applyHookEvent(terminalId, input)
    mock.terminalStatus = {
      ...mock.terminalStatus,
      state: input.event === 'working' ? 'working' : input.event,
      active: true
    }
    return null
  }
}))

import {
  adoptOrchestrationWorker,
  cancelOrchestrationDispatch,
  completeOrchestrationDispatch,
  createOrchestrationRun,
  createOrchestrationTask,
  createOrchestrationToolCallbacks,
  dispatchOrchestrationWorker,
  getOrchestrationDispatch,
  getOrchestrationTask,
  listAdoptableTerminalAgents,
  sendWorkerMessage,
  waitForOrchestrationDispatches
} from './orchestration'
import {
  clearConversationNotices,
  consumeConversationNotice,
  queueConversationNotice,
  scheduleConversationWake
} from './conversation-notices'
import { AGENT_SUBMIT_DELAY_MS } from './terminal/agent-input'
import { recoverInterruptedWorkers } from './orchestration-state'

async function startWorker() {
  const run = createOrchestrationRun({ conversationId: 'conv', workspaceId: 'ws' })
  const task = createOrchestrationTask({ runId: run.id, title: 'work', prompt: 'do it' })
  const dispatch = await dispatchOrchestrationWorker({ taskId: task.id })
  return { task, dispatch }
}

async function finishRound(message: string) {
  mock.terminalStatus = { agentId: mock.terminalStatus?.agentId, state: 'done', active: true, message }
  await vi.advanceTimersByTimeAsync(1000)
}

beforeEach(() => {
  vi.clearAllMocks()
  mock.profile = { completionMode: 'auto', enabled: true }
  mock.cliAgents.length = 0
  clearConversationNotices()
  mock.data.orchestrationRuns.length = 0
  mock.data.orchestrationTasks.length = 0
  mock.data.orchestrationDispatches.length = 0
  mock.data.orchestrationMessages.length = 0
  mock.workerRuntimes.clear()
  mock.write.mockReturnValue(true)
  mock.peer = null
  mock.screenText = ''
  mock.terminalStatus = undefined
  mock.terminalStatuses.length = 0
  mock.terminalInfo = undefined
  mock.observe.mockClear()
  mock.conversations.clear()
  mock.conversations.set('conv', { id: 'conv' })
  mock.queue.length = 0
  mock.queuePaused = false
  mock.activeByConversation.clear()
  mock.startingByConversation.clear()
  mock.startTurn.mockReset()
  mock.startTurn.mockResolvedValue({ ok: true, run: {} })
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

function catalogAgent(id: string, overrides: Partial<CliAgentView> = {}): CliAgentView {
  return {
    id, name: id, description: 'purpose', preset: 'claude', installed: true,
    enabled: true, allowDelegation: true, launchMode: 'auto', command: 'claude', args: [],
    promptMode: 'arg', completionMode: 'auto', builtin: false, overridden: false, envKeys: [],
    ...overrides
  }
}

describe('orchestration · worker_agents 目录', () => {
  beforeEach(() => {
    mock.cliAgents.push(
      catalogAgent('ready'),
      catalogAgent('missing', { installed: false }),
      catalogAgent('disabled', { enabled: false }),
      catalogAgent('no-delegation', { allowDelegation: false }),
      catalogAgent('no-prompt', { promptMode: 'none' })
    )
  })

  it('不传参数时只列已安装、启用且可委派的配置', async () => {
    const tools = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    expect(await tools.agents()).toEqual([expect.objectContaining({ id: 'ready', installed: true })])
  })

  it('all=false 与默认过滤一致', async () => {
    const tools = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    expect(await tools.agents({ all: false })).toEqual(await tools.agents())
  })

  it('all=true 返回完整目录和状态，不把禁止委派的配置标成可委派', async () => {
    const tools = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    expect(await tools.agents({ all: true })).toEqual([
      expect.objectContaining({ id: 'ready', installed: true, enabled: true, allowDelegation: true, delegatable: true }),
      expect.objectContaining({ id: 'missing', installed: false, delegatable: true }),
      expect.objectContaining({ id: 'disabled', enabled: false, delegatable: false }),
      expect.objectContaining({ id: 'no-delegation', allowDelegation: false, delegatable: false }),
      expect.objectContaining({ id: 'no-prompt', delegatable: false })
    ])
  })

  it('没有可用配置时返回空数组，不回退到不可用目录', async () => {
    mock.cliAgents.shift()
    const tools = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    expect(await tools.agents()).toEqual([])
  })

  it('同一回调每次查询都按最新配置过滤', async () => {
    const tools = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    await tools.agents()
    mock.cliAgents[0]!.enabled = false
    mock.cliAgents[1]!.installed = true
    expect(await tools.agents()).toEqual([expect.objectContaining({ id: 'missing' })])
  })

  it('全量查询仍只返回目录字段，不暴露路径、参数和环境变量名', async () => {
    mock.cliAgents = [catalogAgent('custom', {
      command: '/private/agent', path: '/private/agent', args: ['--token', 'secret'], envKeys: ['PRIVATE_TOKEN']
    })]
    const tools = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    expect(await tools.agents({ all: true })).toEqual([{
      id: 'custom', name: 'custom', description: 'purpose', preset: 'claude', installed: true,
      enabled: true, allowDelegation: true, delegatable: true
    }])
  })
})

describe('orchestration · 委派边界', () => {
  it('关闭委派时启动失败不留下空任务，现有终端不能再追问', async () => {
    const { dispatch } = await startWorker()
    mock.profile.enabled = false
    const tools = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    await expect(tools.start({ prompt: '新任务' })).rejects.toThrow()
    expect(mock.data.orchestrationRuns).toHaveLength(1)
    await expect(tools.send({ dispatchId: dispatch.id, message: '追加' })).rejects.toThrow()
    expect(mock.write).not.toHaveBeenCalled()
  })

  it('一次性 CLI 只按退出码收尾，不被提前发来的 done 误导', async () => {
    mock.profile.completionMode = 'exit'
    const { dispatch } = await startWorker()
    await finishRound('未退出')
    expect(getOrchestrationDispatch(dispatch.id)?.status).toBe('running')
    mock.peer!.onExit(1)
    await settleAsync(0)
    expect(getOrchestrationDispatch(dispatch.id)).toMatchObject({ status: 'failed', processExitCode: 1 })
  })

  it('重启只中断未完成的轮次，保留旧结果，关闭所有旧句柄', async () => {
    const a = await startWorker()
    completeOrchestrationDispatch(a.dispatch.id, '保留')
    const b = await startWorker()
    const child = createOrchestrationTask({ runId: b.task.runId, title: '后续', prompt: '后续', dependsOn: [b.task.id] })
    recoverInterruptedWorkers(mock.data)
    expect(getOrchestrationDispatch(a.dispatch.id)).toMatchObject({ result: '保留', processEndedAt: expect.any(Number) })
    expect(getOrchestrationDispatch(b.dispatch.id)).toMatchObject({ status: 'failed', processEndedAt: expect.any(Number) })
    expect(getOrchestrationTask(child.id)?.status).toBe('blocked')
  })
  it('等待人工授权不能完成，也不能释放依赖', async () => {
    const { dispatch } = await startWorker()
    mock.terminalStatus = { state: 'waiting', active: true, waitingForInput: true }
    await vi.advanceTimersByTimeAsync(60_000)
    expect(getOrchestrationDispatch(dispatch.id)?.status).toBe('running')
    const tools = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    expect(await awaitWithTimers(tools.wait({}))).toMatchObject({ waitingForInput: [dispatch.id], settled: [] })
  })

  it('输出恢复会重新计时，只有持续空闲才返回推断完成', async () => {
    const { dispatch } = await startWorker()
    mock.terminalStatus = { state: 'waiting', active: true }
    await vi.advanceTimersByTimeAsync(29_000)
    mock.peer!.onData(Buffer.from('more output'))
    await vi.advanceTimersByTimeAsync(3000)
    expect(getOrchestrationDispatch(dispatch.id)?.status).toBe('running')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(getOrchestrationDispatch(dispatch.id)).toMatchObject({ status: 'completed', inferredCompletion: true })
  })

  it('同终端并发消息按正文、回车成对提交，第二轮不回放第一轮', async () => {
    const { dispatch } = await startWorker()
    await finishRound('old answer')
    const both = Promise.all(['甲', '乙'].map(text => sendWorkerMessage(dispatch.id, text)))
    await vi.advanceTimersByTimeAsync(2 * AGENT_SUBMIT_DELAY_MS)
    await both
    expect(mock.write.mock.calls.map(call => call[1])).toEqual(['甲', '\r', '乙', '\r'])
    await finishRound('new answer')
    const tools = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    const result = JSON.stringify(await tools.wait({ dispatchIds: [dispatch.id] }))
    expect(result).not.toContain('old answer')
    expect(result.match(/new answer/g)).toHaveLength(1)
  })

  it('未知依赖拒绝，失败沿任务链传播', async () => {
    const { task, dispatch } = await startWorker()
    const child = (id: string) => createOrchestrationTask({ runId: task.runId, title: '下游', prompt: '继续', dependsOn: [id] })
    expect(() => child('missing')).toThrow('missing')
    const last = child(child(task.id).id)
    cancelOrchestrationDispatch(dispatch.id)
    expect(getOrchestrationTask(last.id)?.status).toBe('blocked')
  })

  it('失败通知不推荐复用', async () => {
    await startWorker()
    mock.terminalStatus = { state: 'error', active: true, message: '失败' }
    await settleAsync(1600)
    expect(mock.startTurn).toHaveBeenCalledOnce()
    expect(JSON.stringify(mock.startTurn.mock.calls)).not.toContain('worker_send')
  })
})

describe('orchestration · 一轮完成与进程退出分离', () => {
  it('completed 的 dispatch 仍可 worker_send 再开一轮，进程退出后才拒绝', async () => {
    const { task, dispatch } = await startWorker()
    expect(dispatch.status).toBe('running')

    await finishRound('first answer')
    let current = getOrchestrationDispatch(dispatch.id)!
    expect(current.status).toBe('completed')
    expect(current.result).toBe('first answer')
    expect(current.endedAt).toBeTypeOf('number')
    expect(current.processEndedAt).toBeUndefined()
    expect(getOrchestrationTask(task.id)?.status).toBe('completed')
    // 轮次完成不拆运行时：观察者 / 写句柄留给后续追问
    expect(mock.workerRuntimes.has(dispatch.id)).toBe(true)
    expect(mock.detach).not.toHaveBeenCalled()

    sendWorkerMessage(dispatch.id, 'follow up')
    expect(mock.write).toHaveBeenCalledWith(dispatch.terminalId, 'follow up')
    expect(mock.write).not.toHaveBeenCalledWith(dispatch.terminalId, '\r')
    await vi.advanceTimersByTimeAsync(AGENT_SUBMIT_DELAY_MS)
    expect(mock.write).toHaveBeenCalledWith(dispatch.terminalId, '\r')
    expect(mock.applyHookEvent).toHaveBeenCalledWith(dispatch.terminalId, {
      event: 'working',
      prompt: 'follow up'
    })
    current = getOrchestrationDispatch(dispatch.id)!
    expect(current.status).toBe('running')
    expect(current.endedAt).toBeUndefined()
    expect(current.result).toBeUndefined()
    expect(current.processEndedAt).toBeUndefined()
    expect(getOrchestrationTask(task.id)?.status).toBe('dispatched')

    await finishRound('second answer')
    current = getOrchestrationDispatch(dispatch.id)!
    expect(current.status).toBe('completed')
    expect(current.result).toBe('second answer')

    // 进程退出：保留已完成这一轮的结果，只补上 processEndedAt
    mock.peer!.onExit(0)
    await settleAsync(0)
    current = getOrchestrationDispatch(dispatch.id)!
    expect(current.status).toBe('completed')
    expect(current.result).toBe('second answer')
    expect(current.processEndedAt).toBeTypeOf('number')
    expect(current.processExitCode).toBe(0)
    expect(mock.workerRuntimes.has(dispatch.id)).toBe(false)
    expect(mock.detach).toHaveBeenCalled()

    await expect(sendWorkerMessage(dispatch.id, 'too late')).rejects.toThrow('Worker 进程已结束')
  })

  it('completed 的 dispatch 被 worker_stop 只停进程，不抹掉本轮结果', async () => {
    const { dispatch } = await startWorker()
    await finishRound('done already')

    const stopped = cancelOrchestrationDispatch(dispatch.id)!
    expect(mock.kill).toHaveBeenCalled()
    expect(stopped.status).toBe('completed')
    expect(stopped.result).toBe('done already')
    expect(stopped.processEndedAt).toBeTypeOf('number')
    expect(mock.workerRuntimes.has(dispatch.id)).toBe(false)
  })

  it('用户手动停止终端（killed）时静默取消，不唤醒主 Agent', async () => {
    const { task, dispatch } = await startWorker()
    mock.peer!.onExit(-1, true)
    await settleAsync(500)
    const current = getOrchestrationDispatch(dispatch.id)!
    expect(current.status).toBe('cancelled')
    expect(current.processEndedAt).toBeTypeOf('number')
    expect(getOrchestrationTask(task.id)?.status).toBe('cancelled')
    expect(mock.startTurn).not.toHaveBeenCalled()
    expect(mock.detach).toHaveBeenCalled()
  })
})

describe('orchestration worker 权限闸门', () => {
  it('readonly 时在创建任何 run/task 前拒绝 worker_start', async () => {
    const callbacks = createOrchestrationToolCallbacks({
      conversationId: 'conv', workspaceId: 'ws', getPermissionMode: () => 'readonly'
    })
    await expect(callbacks.start({ prompt: 'run a command' })).rejects.toThrow('只读模式')
    expect(mock.data.orchestrationRuns).toHaveLength(0)
    expect(mock.data.orchestrationTasks).toHaveLength(0)
  })

  it('confirm 档无确认通道时拒绝，获批后才继续创建任务', async () => {
    const denied = createOrchestrationToolCallbacks({
      conversationId: 'conv', workspaceId: 'ws', getPermissionMode: () => 'confirm'
    })
    await expect(denied.start({ prompt: 'run a command' })).rejects.toThrow('没有可用的确认通道')
    expect(mock.data.orchestrationTasks).toHaveLength(0)

    const requestConfirm = vi.fn<(request: AgentConfirmInput) => Promise<boolean>>(async () => true)
    const approved = createOrchestrationToolCallbacks({
      conversationId: 'conv', workspaceId: 'ws', getPermissionMode: () => 'confirm', requestConfirm
    })
    await approved.start({ prompt: 'run a command' })
    expect(requestConfirm).toHaveBeenCalledOnce()
    expect(requestConfirm.mock.calls[0]?.[0].toolName).toBe('worker_start')
    expect(mock.data.orchestrationTasks).toHaveLength(1)
  })
})

/** 推进假定时器 + 冲刷异步微任务（自动唤醒里有动态 import） */
async function settleAsync(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms)
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

/** 等待 promise 时按其内部 250ms 轮询推进假时钟 */
async function awaitWithTimers<T>(promise: Promise<T>): Promise<T> {
  let settled = false
  let value: T | undefined
  void promise.then((result) => {
    value = result
    settled = true
  })
  for (let i = 0; i < 20 && !settled; i++) {
    await Promise.resolve()
    if (settled) break
    await vi.advanceTimersByTimeAsync(250)
  }
  if (!settled) throw new Error('wait promise did not resolve')
  return value as T
}

describe('orchestration · worker_wait 等待多个 worker（任一完成即返回）', () => {
  it('任一完成即返回该 dispatch，其余留在 running，可继续等第二个', async () => {
    const { dispatch: a } = await startWorker()
    const { dispatch: b } = await startWorker()
    completeOrchestrationDispatch(a.id, 'A done')

    const first = await awaitWithTimers(waitForOrchestrationDispatches([a.id, b.id], 10_000))
    expect(first.dispatch?.id).toBe(a.id)
    expect(first.settled.map((d) => d.id)).toEqual([a.id])
    expect(first.running).toEqual([b.id])
    expect(first.timedOut).toBe(false)

    const secondWait = waitForOrchestrationDispatches([b.id], 10_000)
    await vi.advanceTimersByTimeAsync(250)
    completeOrchestrationDispatch(b.id, 'B done')
    const second = await awaitWithTimers(secondWait)
    expect(second.dispatch?.id).toBe(b.id)
    expect(second.settled.map((d) => d.id)).toEqual([b.id])
    expect(second.running).toEqual([])
    expect(second.timedOut).toBe(false)
  })

  it('超时返回 timedOut 与仍在运行的 id；不存在的 id 不白等', async () => {
    const { dispatch } = await startWorker()
    const timedOut = await awaitWithTimers(waitForOrchestrationDispatches([dispatch.id], 100))
    expect(timedOut.dispatch).toBeNull()
    expect(timedOut.settled).toEqual([])
    expect(timedOut.running).toEqual([dispatch.id])
    expect(timedOut.timedOut).toBe(true)

    const missing = await waitForOrchestrationDispatches(['dispatch-not-exist'], 10_000)
    expect(missing).toEqual({ dispatch: null, settled: [], running: [], timedOut: false })
  })

  it('callbacks.wait 不传目标时等待当前会话任意运行的 worker，并返回 running 供继续等待', async () => {
    const callbacks = createOrchestrationToolCallbacks({
      conversationId: 'conv',
      workspaceId: 'ws'
    })
    const { task: taskA, dispatch: a } = await startWorker()
    const { dispatch: b } = await startWorker()
    completeOrchestrationDispatch(a.id, 'A done')

    const result = (await callbacks.wait({ timeoutMs: 1000 })) as {
      dispatch: { id: string } | null
      settled: Array<{ id: string }>
      running: string[]
      messages: Array<{ dispatchId?: string }>
      timedOut: boolean
    }
    expect(result.dispatch?.id).toBe(a.id)
    expect(result.settled.map((d) => d.id)).toEqual([a.id])
    expect(result.running).toEqual([b.id])
    expect(result.messages.some((m) => m.dispatchId === a.id)).toBe(true)
    expect(result.timedOut).toBe(false)

    // taskIds 多目标也走同一套 any 语义
    completeOrchestrationDispatch(b.id, 'B done')
    const byTask = (await callbacks.wait({ taskIds: [taskA.id], timeoutMs: 1000 })) as {
      dispatch: { id: string } | null
    }
    expect(byTask.dispatch?.id).toBe(a.id)
  })

  it('等待被中止信号打断时立刻收场，不等轮询也不拖到超时', async () => {
    const { dispatch } = await startWorker()
    const controller = new AbortController()
    const pending = waitForOrchestrationDispatches([dispatch.id], 10_000, controller.signal)
    controller.abort()
    await expect(pending).resolves.toMatchObject({
      dispatch: null,
      settled: [],
      running: [],
      timedOut: false
    })
  })

  it('callbacks.wait 透传中止信号并立即返回', async () => {
    const callbacks = createOrchestrationToolCallbacks({
      conversationId: 'conv',
      workspaceId: 'ws'
    })
    const { dispatch } = await startWorker()
    const controller = new AbortController()
    const pending = callbacks.wait({ dispatchIds: [dispatch.id], timeoutMs: 10_000 }, {
      signal: controller.signal
    })
    controller.abort()
    const result = (await pending) as {
      dispatch: unknown
      running: string[]
      timedOut: boolean
    }
    expect(result.dispatch).toBeNull()
    expect(result.running).toEqual([])
    expect(result.timedOut).toBe(false)
  })

  it('callbacks.wait 单 taskId 且尚无 dispatch 时不等待', async () => {
    const callbacks = createOrchestrationToolCallbacks({
      conversationId: 'conv',
      workspaceId: 'ws'
    })
    const run = createOrchestrationRun({ conversationId: 'conv', workspaceId: 'ws' })
    const dep = createOrchestrationTask({ runId: run.id, title: '前置', prompt: '前置' })
    const task = createOrchestrationTask({
      runId: run.id,
      title: 'blocked',
      prompt: 'wait for dep',
      dependsOn: [dep.id]
    })
    const result = (await callbacks.wait({ taskIds: [task.id], timeoutMs: 1000 })) as {
      dispatch: unknown
      running: string[]
    }
    expect(result.dispatch).toBeNull()
    expect(result.running).toEqual([])
  })
})

describe('orchestration · worker 完成通知与主智能体自动唤醒', () => {
  it('主智能体空闲时 worker 完成 → 自动开启新一轮，消息带通知与结果，且不重复唤醒', async () => {
    const { dispatch } = await startWorker()
    expect(mock.startTurn).not.toHaveBeenCalled()

    completeOrchestrationDispatch(dispatch.id, 'worker result')
    expect(mock.startTurn).not.toHaveBeenCalled()
    await settleAsync(120)

    expect(mock.startTurn).toHaveBeenCalledTimes(1)
    const input = mock.startTurn.mock.calls[0]?.[0] as {
      conversationId: string
      text: string
      userMessageId: string
    }
    expect(input.conversationId).toBe('conv')
    // 自动唤醒的消息走 pasted-text 围栏，前端会渲染成「粘贴原文卡片」
    expect(input.text.startsWith('```pasted-text\n')).toBe(true)
    expect(input.text).toContain('[worker 通知]')
    expect(input.text).toContain(dispatch.id)
    expect(input.text).toContain('worker result')
    // 终端仍存活：通知里明确提示优先 worker_send 复用，不要默认重新 worker_start
    expect(input.text).toContain('worker_send')
    expect(input.text).toContain('不要重新 worker_start')
    expect(input.userMessageId).toMatch(/^notice-/)

    await settleAsync(1000)
    expect(mock.startTurn).toHaveBeenCalledTimes(1)
  })

  it('主智能体运行中不抢跑；本轮结束后的调度才自动唤醒', async () => {
    const { dispatch } = await startWorker()
    mock.activeByConversation.set('conv', 'req-1')
    completeOrchestrationDispatch(dispatch.id, 'deferred result')
    await settleAsync(200)
    expect(mock.startTurn).not.toHaveBeenCalled()

    mock.activeByConversation.delete('conv')
    scheduleConversationWake('conv', 0)
    await settleAsync(0)
    expect(mock.startTurn).toHaveBeenCalledTimes(1)
  })

  it('会话有待发送队列时让用户消息优先，不自动唤醒', async () => {
    const { dispatch } = await startWorker()
    mock.queue.push({ id: 'queued-user-message' })
    completeOrchestrationDispatch(dispatch.id, 'queued later')
    await settleAsync(200)
    expect(mock.startTurn).not.toHaveBeenCalled()
  })

  it('队列处于暂停 / 失败态时不挡自动唤醒', async () => {
    const { dispatch } = await startWorker()
    mock.queue.push({ id: 'paused-user-message' })
    mock.queuePaused = true
    completeOrchestrationDispatch(dispatch.id, 'wake anyway')
    await settleAsync(200)
    expect(mock.startTurn).toHaveBeenCalledTimes(1)
  })

  it('worker_wait 消费完成通知后，本轮结束不会再被自动唤醒', async () => {
    const callbacks = createOrchestrationToolCallbacks({
      conversationId: 'conv',
      workspaceId: 'ws'
    })
    const { dispatch } = await startWorker()
    completeOrchestrationDispatch(dispatch.id, 'handled by wait')
    const waited = (await callbacks.wait({ dispatchIds: [dispatch.id], timeoutMs: 1000 })) as {
      dispatch: { id: string } | null
    }
    expect(waited.dispatch?.id).toBe(dispatch.id)
    await settleAsync(500)
    expect(mock.startTurn).not.toHaveBeenCalled()
  })

  it('worker_send 重开一轮时上一轮待通知作废；cancelled 不触发唤醒', async () => {
    const { dispatch: a } = await startWorker()
    completeOrchestrationDispatch(a.id, 'old round')
    sendWorkerMessage(a.id, 'another round')
    await settleAsync(500)
    expect(mock.startTurn).not.toHaveBeenCalled()

    const { dispatch: b } = await startWorker()
    cancelOrchestrationDispatch(b.id)
    await settleAsync(500)
    expect(mock.startTurn).not.toHaveBeenCalled()
  })

  it('已归档 / 已删除会话的完成通知直接丢弃', async () => {
    const { dispatch: a } = await startWorker()
    mock.conversations.set('conv', { id: 'conv', archivedAt: Date.now() })
    completeOrchestrationDispatch(a.id, 'archived result')
    await settleAsync(200)
    expect(mock.startTurn).not.toHaveBeenCalled()

    const { dispatch: b } = await startWorker()
    mock.conversations.delete('conv')
    completeOrchestrationDispatch(b.id, 'deleted result')
    await settleAsync(200)
    expect(mock.startTurn).not.toHaveBeenCalled()
  })

  it('子智能体完成 / 失败通知同样自动唤醒，消息带名称、摘要、taskId 与结果 / 错误', async () => {
    queueConversationNotice({
      kind: 'subagent',
      conversationId: 'conv',
      id: 'sub-task-1',
      title: '侦察',
      summary: '找入口',
      status: 'done',
      result: '找到了入口',
      createdAt: Date.now()
    })
    queueConversationNotice({
      kind: 'subagent',
      conversationId: 'conv',
      id: 'sub-task-2',
      title: '验证',
      status: 'failed',
      error: '命令失败',
      createdAt: Date.now() + 1
    })
    await settleAsync(120)
    expect(mock.startTurn).toHaveBeenCalledTimes(1)
    const input = mock.startTurn.mock.calls[0]?.[0] as { conversationId: string; text: string }
    expect(input.conversationId).toBe('conv')
    expect(input.text.startsWith('```pasted-text\n')).toBe(true)
    expect(input.text).toContain('[子智能体通知]')
    expect(input.text).toContain('侦察（找入口）')
    expect(input.text).toContain('taskId=sub-task-1')
    expect(input.text).toContain('找到了入口')
    expect(input.text).toContain('验证')
    expect(input.text).toContain('taskId=sub-task-2')
    expect(input.text).toContain('命令失败')
  })

  it('子智能体通知被 task 领取（consume）后不再自动唤醒', async () => {
    queueConversationNotice({
      kind: 'subagent',
      conversationId: 'conv',
      id: 'sub-task-3',
      title: '侦察',
      status: 'done',
      result: '结论',
      createdAt: Date.now()
    })
    expect(consumeConversationNotice('subagent', 'sub-task-3', 'conv')).toBe(true)
    expect(consumeConversationNotice('subagent', 'sub-task-3', 'conv')).toBe(false)
    await settleAsync(200)
    expect(mock.startTurn).not.toHaveBeenCalled()
  })

  it('后台命令完成通知同样自动唤醒，消息带标题、摘要、taskId 与结果 / 错误', async () => {
    queueConversationNotice({
      kind: 'command',
      conversationId: 'conv',
      id: 'cmd-1',
      title: '构建',
      summary: 'npm run build',
      status: 'done',
      result: '构建成功',
      createdAt: Date.now()
    })
    queueConversationNotice({
      kind: 'command',
      conversationId: 'conv',
      id: 'cmd-2',
      title: '测试',
      status: 'failed',
      error: '退出码 1',
      createdAt: Date.now() + 1
    })
    await settleAsync(120)
    expect(mock.startTurn).toHaveBeenCalledTimes(1)
    const input = mock.startTurn.mock.calls[0]?.[0] as { conversationId: string; text: string }
    expect(input.conversationId).toBe('conv')
    expect(input.text).toContain('[后台命令通知]')
    expect(input.text).toContain('构建（npm run build）')
    expect(input.text).toContain('taskId=cmd-1')
    expect(input.text).toContain('构建成功')
    expect(input.text).toContain('测试')
    expect(input.text).toContain('taskId=cmd-2')
    expect(input.text).toContain('退出码 1')
  })
})

describe('orchestration · worker 结果取渲染后的屏幕文本', () => {
  it('主智能体收到的是清理后的屏幕文本，不含 TUI 重绘残影', async () => {
    const { dispatch } = await startWorker()
    mock.peer!.onData(Buffer.from('─────  ⋮ Working\r\n最终回答：已完成'))
    mock.screenText = '最终回答：已完成'
    mock.terminalStatus = { state: 'done', active: true }
    await settleAsync(1000)
    const current = getOrchestrationDispatch(dispatch.id)!
    expect(current.status).toBe('completed')
    expect(current.result).toBe('最终回答：已完成')

    await settleAsync(120)
    const input = mock.startTurn.mock.calls[0]?.[0] as { text: string }
    expect(input.text).toContain('最终回答：已完成')
    expect(input.text).not.toContain('Working')
  })

  it('拿不到屏幕文本时退回原始输出，也会剥离转义序列与 TUI 装饰行', async () => {
    const { dispatch } = await startWorker()
    mock.screenText = ''
    mock.peer!.onData(Buffer.from('\u001b[2K\u001b[1G─────  ⋮ Working\r\n\u001b[32m好的\u001b[0m'))
    mock.terminalStatus = { state: 'done', active: true }
    await settleAsync(1000)
    const current = getOrchestrationDispatch(dispatch.id)!
    expect(current.status).toBe('completed')
    expect(current.result).toBe('好的')
  })

  it('进程退出时同样取屏幕文本', async () => {
    const { dispatch } = await startWorker()
    mock.screenText = '退出前的最终结果'
    mock.peer!.onExit(0)
    await settleAsync(0)
    const current = getOrchestrationDispatch(dispatch.id)!
    expect(current.status).toBe('completed')
    expect(current.result).toBe('退出前的最终结果')
  })
})

describe('orchestration · worker_list 有界摘要', () => {
  it('截断长 prompt/result、限制历史消息数量，并保留 counts/omitted', async () => {
    const run = createOrchestrationRun({ conversationId: 'conv', workspaceId: 'ws', title: 'big' })
    const task = createOrchestrationTask({ runId: run.id, title: 'task', prompt: 'p'.repeat(5000) })
    const storedTask = mock.data.orchestrationTasks.find((item) => item.id === task.id)!
    storedTask.result = `prefix-${'r'.repeat(5000)}`
    mock.data.orchestrationDispatches.push({
      id: 'disp-summary',
      runId: run.id,
      taskId: task.id,
      terminalId: 'term-summary',
      agentId: 'claude',
      status: 'completed',
      startedAt: Date.now(),
      result: `dispatch-${'r'.repeat(5000)}`
    })
    for (let i = 0; i < 80; i += 1) {
      mock.data.orchestrationMessages.push({
        id: `msg-${i}`,
        runId: run.id,
        taskId: task.id,
        dispatchId: 'disp-summary',
        from: 'worker',
        kind: 'worker_done',
        content: `${i}:${'x'.repeat(2000)}`,
        createdAt: i
      })
    }

    const callbacks = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    const listed = (await callbacks.list()) as {
      tasks: Array<Record<string, unknown>>
      dispatches: Array<Record<string, unknown>>
      messages: Array<Record<string, unknown>>
      counts: Record<string, number>
      omitted: Record<string, number>
    }

    expect(listed.tasks[0]).not.toHaveProperty('prompt')
    expect(String(listed.tasks[0]?.promptPreview)).toMatch(/…$/)
    expect(String(listed.tasks[0]?.resultPreview)).toMatch(/^prefix-/)
    expect(String(listed.tasks[0]?.resultPreview)).toMatch(/…$/)
    expect(listed.dispatches[0]).not.toHaveProperty('result')
    expect(String(listed.dispatches[0]?.resultPreview)).toMatch(/^dispatch-/)
    expect(listed.messages).toHaveLength(20)
    expect(String(listed.messages.at(-1)?.contentPreview)).toMatch(/^79:/)
    expect(String(listed.messages.at(-1)?.contentPreview).length).toBeLessThanOrEqual(241)
    expect(listed.counts.tasks).toBe(1)
    expect(listed.counts.messages).toBe(80)
    expect(listed.omitted.messages).toBe(60)
    expect(JSON.stringify(listed).length).toBeLessThan(30_000)
  })
})

describe('orchestration · 接管手动启动的终端 agent（worker_adopt）', () => {
  const terminalInfo = {
    tab: { id: 'term-manual', cwd: '/ws', shellId: 'bash' },
    conversationId: 'conv',
    workspaceId: 'ws'
  }

  it('绑定待办不能用旧结果交差；提交前 CLI 退出不再回车', async () => {
    mock.terminalInfo = terminalInfo
    mock.terminalStatus = { agentId: 'claude', state: 'done', active: true }
    const run = createOrchestrationRun({ conversationId: 'conv', workspaceId: 'ws' })
    const task = createOrchestrationTask({ runId: run.id, title: '新任务', prompt: '新任务' })
    const d = await adoptOrchestrationWorker({ terminalId: 'term-manual', taskId: task.id })
    await vi.advanceTimersByTimeAsync(2000)
    expect(getOrchestrationTask(task.id)?.status).toBe('dispatched')
    const tools = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    expect(await awaitWithTimers(tools.wait({}))).toMatchObject({ awaitingInstruction: [d.id], settled: [] })
    const rejected = expect(sendWorkerMessage(d.id, '新任务')).rejects.toThrow()
    mock.terminalStatus.active = false
    await vi.advanceTimersByTimeAsync(1000)
    await rejected
    expect(mock.write.mock.calls.map(call => call[1])).toEqual(['新任务'])
    expect(getOrchestrationDispatch(d.id)?.status).toBe('failed')
    expect(mock.workerRuntimes.has(d.id)).toBe(false)
  })

  it('CLI 被替换时释放接管，不写入新进程', async () => {
    mock.terminalInfo = terminalInfo
    mock.terminalStatus = { agentId: 'claude', state: 'working', active: true }
    const d = await adoptOrchestrationWorker({ terminalId: 'term-manual' }, terminalInfo)
    mock.terminalStatus.agentId = 'codex'
    await vi.advanceTimersByTimeAsync(1000)
    expect(getOrchestrationDispatch(d.id)?.processEndedAt).toBeTypeOf('number')
    await expect(sendWorkerMessage(d.id, '继续')).rejects.toThrow()
    expect(mock.write).not.toHaveBeenCalled()
  })

  it('工作态终端：worker_list 可见 → 接管 → 发消息 → 等完成，不新建终端', async () => {
    mock.terminalInfo = terminalInfo
    mock.terminalStatus = { agentId: 'claude', agentName: 'Claude Code', state: 'working', active: true }
    mock.terminalStatuses = [
      { terminalId: 'term-manual', agentId: 'claude', agentName: 'Claude Code', state: 'working', active: true, conversationId: 'conv', workspaceId: 'ws' }
    ]
    const callbacks = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })

    const listed = (await callbacks.list()) as { terminalAgents: Array<{ terminalId: string }> }
    expect(listed.terminalAgents).toEqual([
      expect.objectContaining({ terminalId: 'term-manual', agentId: 'claude', agentName: 'Claude Code' })
    ])

    const dispatch = (await callbacks.adopt({ terminalId: 'term-manual', title: '手动任务' })) as OrchestrationDispatch
    expect(dispatch).toMatchObject({
      terminalId: 'term-manual',
      agentId: 'claude',
      origin: 'adopted',
      status: 'running'
    })
    expect(mock.observe).toHaveBeenCalledWith('term-manual', expect.anything())
    expect(getOrchestrationTask(dispatch.taskId)?.status).toBe('dispatched')
    // 接管之后不再是「可接管的 terminalAgents」
    expect(listAdoptableTerminalAgents('conv', 'ws')).toHaveLength(0)

    sendWorkerMessage(dispatch.id, '继续处理')
    expect(mock.write).toHaveBeenCalledWith('term-manual', '继续处理')
    await vi.advanceTimersByTimeAsync(AGENT_SUBMIT_DELAY_MS)
    expect(mock.write).toHaveBeenCalledWith('term-manual', '\r')

    await finishRound('手动终端的结果')
    expect(getOrchestrationDispatch(dispatch.id)).toMatchObject({
      status: 'completed',
      result: '手动终端的结果',
      origin: 'adopted'
    })
    expect(getOrchestrationTask(dispatch.taskId)?.status).toBe('completed')
  })

  it('空闲终端：接管后等待首条指令，不自动唤醒；worker_send 开始一轮', async () => {
    mock.terminalInfo = terminalInfo
    mock.terminalStatus = {
      agentId: 'codex',
      agentName: 'Codex',
      state: 'waiting',
      active: true,
      message: '停在输入提示符'
    }
    mock.terminalStatuses = [
      { terminalId: 'term-manual', agentId: 'codex', agentName: 'Codex', state: 'waiting', active: true, conversationId: 'conv', workspaceId: 'ws' }
    ]
    const callbacks = createOrchestrationToolCallbacks({ conversationId: 'conv', workspaceId: 'ws' })
    // 不传 terminalId：唯一可接管终端自动选中
    const dispatch = (await callbacks.adopt({})) as OrchestrationDispatch
    expect(dispatch).toMatchObject({
      terminalId: 'term-manual',
      agentId: 'codex',
      origin: 'adopted',
      status: 'running',
      awaitingInstruction: true
    })
    expect(getOrchestrationTask(dispatch.taskId)?.status).toBe('dispatched')
    await settleAsync(500)
    expect(mock.startTurn).not.toHaveBeenCalled()

    sendWorkerMessage(dispatch.id, '开始下一轮')
    expect(mock.write).toHaveBeenCalledWith('term-manual', '开始下一轮')
    await vi.advanceTimersByTimeAsync(AGENT_SUBMIT_DELAY_MS)
    expect(mock.write).toHaveBeenCalledWith('term-manual', '\r')
    expect(mock.applyHookEvent).toHaveBeenCalledWith(
      'term-manual',
      expect.objectContaining({ event: 'working', prompt: '开始下一轮' })
    )
    expect(getOrchestrationDispatch(dispatch.id)).toMatchObject({ status: 'running' })

    await finishRound('第二轮完成')
    expect(getOrchestrationDispatch(dispatch.id)).toMatchObject({
      status: 'completed',
      result: '第二轮完成'
    })
  })

  it('停止接管的 worker 只解除观察，不杀用户终端', async () => {
    mock.terminalInfo = terminalInfo
    mock.terminalStatus = { agentId: 'claude', agentName: 'Claude Code', state: 'working', active: true }
    mock.terminalStatuses = [
      { terminalId: 'term-manual', agentId: 'claude', agentName: 'Claude Code', state: 'working', active: true, conversationId: 'conv', workspaceId: 'ws' }
    ]
    const dispatch = await adoptOrchestrationWorker({ terminalId: 'term-manual' }, { conversationId: 'conv', workspaceId: 'ws' })
    const stopped = cancelOrchestrationDispatch(dispatch.id)!
    expect(stopped.status).toBe('cancelled')
    expect(stopped.detachedAt).toBeTypeOf('number')
    expect(mock.kill).not.toHaveBeenCalled()
    expect(mock.detach).toHaveBeenCalled()
    expect(mock.workerRuntimes.has(dispatch.id)).toBe(false)
    await expect(sendWorkerMessage(dispatch.id, 'x')).rejects.toThrow('已解除接管')
  })

  it('接管中的终端被用户手动停止时静默取消，不唤醒主 Agent', async () => {
    mock.terminalInfo = terminalInfo
    mock.terminalStatus = { agentId: 'claude', agentName: 'Claude Code', state: 'working', active: true }
    mock.terminalStatuses = [
      { terminalId: 'term-manual', agentId: 'claude', agentName: 'Claude Code', state: 'working', active: true, conversationId: 'conv', workspaceId: 'ws' }
    ]
    const dispatch = await adoptOrchestrationWorker({ terminalId: 'term-manual' }, { conversationId: 'conv', workspaceId: 'ws' })
    mock.peer!.onExit(-1, true)
    await settleAsync(500)
    const current = getOrchestrationDispatch(dispatch.id)!
    expect(current.status).toBe('cancelled')
    expect(current.processEndedAt).toBeTypeOf('number')
    expect(mock.startTurn).not.toHaveBeenCalled()
    expect(mock.detach).toHaveBeenCalled()
  })

  it('拒绝不存在 / 跨工作区 / 无 agent / 重复接管的终端', async () => {
    const ctx = { conversationId: 'conv', workspaceId: 'ws' }
    await expect(adoptOrchestrationWorker({ terminalId: 'term-manual' }, ctx)).rejects.toThrow('终端不存在或已关闭')
    mock.terminalInfo = { ...terminalInfo, workspaceId: 'other' }
    await expect(adoptOrchestrationWorker({ terminalId: 'term-manual' }, ctx)).rejects.toThrow('不属于当前工作区')
    mock.terminalInfo = { ...terminalInfo, conversationId: 'other-conv' }
    await expect(adoptOrchestrationWorker({ terminalId: 'term-manual' }, ctx)).rejects.toThrow('不属于当前会话')

    mock.terminalInfo = terminalInfo
    await expect(adoptOrchestrationWorker({ terminalId: 'term-manual' }, ctx)).rejects.toThrow('没有正在运行的 CLI Agent')
    mock.terminalStatus = { agentId: 'claude', agentName: 'Claude Code', state: 'working', active: true }
    await adoptOrchestrationWorker({ terminalId: 'term-manual' }, ctx)
    await expect(adoptOrchestrationWorker({ terminalId: 'term-manual' }, ctx)).rejects.toThrow('已被接管或派发')
  })
})
