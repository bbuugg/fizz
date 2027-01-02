/**
 * 防回归：协调者 prompt 必须把 `terminalAgents` 说成「实时快照」并要求本轮重新查询。
 *
 * 真实事故：用户在侧栏手动开了 4 个终端并启动 CLI agent，随后让主 Agent 派活；
 * 主 Agent 复用了上一轮（当时确实为空）的 `worker_list` 结果，直接回答「terminalAgents 为空」，
 * 还重新 `worker_start` 拉起了同类 agent 而不是 `worker_adopt` 接管。
 * 工具本身没错——错在提示词没有告诉模型这个列表会变、必须现查。
 */
import { describe, expect, it, vi } from 'vitest'
import { validateToolArguments } from '@earendil-works/pi-ai'
import { ORCHESTRATION_HINT, buildOrchestrationTools, buildOrchestrationHostedTools } from './worker-tools'

describe('orchestration worker tool guidance', () => {
  it('hint says terminalAgents is live state and must be re-queried in the current turn', () => {
    expect(ORCHESTRATION_HINT).toMatch(/terminalAgents/)
    expect(ORCHESTRATION_HINT).toMatch(/CURRENT turn/)
    expect(ORCHESTRATION_HINT).toMatch(/never answer from or reuse/i)
  })

  it('hint tells the coordinator to adopt existing terminal agents before worker_start', () => {
    expect(ORCHESTRATION_HINT).toMatch(/worker_adopt/)
    expect(ORCHESTRATION_HINT).toMatch(/worker_start[\s\S]*worker_list|worker_list[\s\S]*worker_start/)
  })

  it('worker_list / worker_start / worker_adopt descriptions carry the same rule', () => {
    const tools = buildOrchestrationTools({
      start: async () => null,
      list: async () => null,
      adopt: async () => null,
      dispatch: async () => null,
      wait: async () => null,
      send: async () => null,
      stop: async () => null,
      agents: async () => null
    })
    expect(tools.worker_list?.description).toMatch(/LIVE snapshot/i)
    expect(tools.worker_list?.description).toMatch(/current turn/i)
    expect(tools.worker_start?.description).toMatch(/worker_list in the current turn/i)
    expect(tools.worker_start?.description).toMatch(/worker_adopt/)
    expect(tools.worker_adopt?.description).toMatch(/worker_list in the current turn/i)
  })
})

/** 防回归：内置工具和 hosted MCP 必须透传全量目录参数，不能只有 schema 声明而执行时丢失。 */
function agentCallbacks() {
  return {
    start: async () => null, list: async () => null, adopt: async () => null,
    dispatch: async () => null, wait: async () => null, send: async () => null,
    stop: async () => null, agents: vi.fn(async (_input?: { all?: boolean }) => [])
  }
}

describe('worker_agents 参数传递', () => {
  it('内置工具保留无参调用，并透传 all=true 和 all=false', async () => {
    const callbacks = agentCallbacks()
    const tools = buildOrchestrationTools(callbacks)
    const execute = tools.worker_agents!.execute!
    const options = { toolCallId: 'agents', messages: [] }
    expect(await execute({}, options)).toBe('[]')
    await execute({ all: true }, options)
    await execute({ all: false }, options)
    expect(callbacks.agents.mock.calls).toEqual([[{}], [{ all: true }], [{ all: false }]])
  })

  it('hosted MCP 公布相同的可选参数并透传到回调', async () => {
    const callbacks = agentCallbacks()
    const tools = await buildOrchestrationHostedTools(callbacks)
    const agents = tools.find(tool => tool.name === 'worker_agents')!
    expect(agents.inputSchema).toMatchObject({ properties: { all: { type: 'boolean' } } })
    expect(await agents.execute({})).toBe('[]')
    await agents.execute({ all: true })
    expect(callbacks.agents.mock.calls).toEqual([[{}], [{ all: true }]])
  })

  it('非法 all 类型由 Pi 工具校验在调用回调前拒绝', () => {
    const callbacks = agentCallbacks()
    const tools = buildOrchestrationTools(callbacks)
    const definition = { name: 'worker_agents', description: '', parameters: tools.worker_agents!.parameters }
    expect(() => validateToolArguments(definition as never, { type: 'toolCall', id: 'agents', name: 'worker_agents', arguments: { all: 123 } } as never)).toThrow()
    expect(callbacks.agents).not.toHaveBeenCalled()
  })
})

/** 防回归：整轮停止时 worker_wait 必须立刻收场，并把中止信号带到等待回调里。 */
describe('worker_wait 中止', () => {
  it('内置工具透传 abortSignal，回调中止后返回停止文案而不是仍在等待的结果', async () => {
    const controller = new AbortController()
    const wait = vi.fn(async (_input: unknown, options?: { signal?: AbortSignal }) => {
      expect(options?.signal).toBe(controller.signal)
      controller.abort()
      return { dispatch: null, settled: [], running: [], messages: [], timedOut: false }
    })
    const tools = buildOrchestrationTools({ ...agentCallbacks(), wait })
    const out = await tools.worker_wait!.execute!({}, {
      toolCallId: 'wait',
      messages: [],
      abortSignal: controller.signal
    })
    expect(out).toBe('The user stopped worker_wait; do not retry it this turn.')
    expect(wait).toHaveBeenCalledOnce()
  })

  it('信号已中止时不再调用等待回调', async () => {
    const controller = new AbortController()
    controller.abort()
    const wait = vi.fn(async () => null)
    const tools = buildOrchestrationTools({ ...agentCallbacks(), wait })
    const out = await tools.worker_wait!.execute!({}, {
      toolCallId: 'wait',
      messages: [],
      abortSignal: controller.signal
    })
    expect(out).toBe('The user stopped worker_wait; do not retry it this turn.')
    expect(wait).not.toHaveBeenCalled()
  })

  it('hosted MCP 工具同样把 abortSignal 透传给等待回调', async () => {
    const controller = new AbortController()
    const wait = vi.fn(async (_input: unknown, options?: { signal?: AbortSignal }) => {
      expect(options?.signal).toBe(controller.signal)
      controller.abort()
      return null
    })
    const tools = await buildOrchestrationHostedTools({ ...agentCallbacks(), wait })
    const tool = tools.find((candidate) => candidate.name === 'worker_wait')!
    const out = await tool.execute({}, { abortSignal: controller.signal })
    expect(out).toBe('The user stopped worker_wait; do not retry it this turn.')
    expect(wait).toHaveBeenCalledOnce()
  })
})
