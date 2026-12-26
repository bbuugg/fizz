/**
 * 回归：**分屏两个标签时，模型 pill 不能同步成同一个**。
 *
 * ## 防的是什么
 *
 * 用户报的现象：主区域开两个对话标签、并排分离（分屏），各自用不同模型；点第一个
 * 标签，两个标签的模型 pill 都变成第一个的；点第二个，又都变成第二个的。
 *
 * 根因：`chatTarget` / `reasoningEffort` / `mcpServerIds` / `browserSettings` 当时是
 * store 上的**一份全局状态**，语义是「焦点会话的现场」，`openConversation` 每开一个会话
 * 就按那个会话重写一遍。单标签时「焦点即视图」没问题，分屏时两个标签同时可见，非焦点
 * 那个的 composer 读的也是这份 —— 于是跟着焦点标签一起变。
 *
 * ## 现在的口径（本文件钉住）
 *
 * 会话的现场**只有一份真源**：会话清单里那条（`persist*` 先乐观改清单项再发请求）。
 * 全局只剩草稿页那一份 `draftSettings`，它跟任何会话都无关。
 *
 * 1. `scopedSettingsOf(会话)` 一律从**清单项**派生 —— 焦点标签也不例外；`null` 才读草稿；
 * 2. 清单里还没有那条会话（刚建好、清单没刷到）时退回草稿：那份选择正是建它用的；
 * 3. `setChatTarget(target, 会话)` 只改那条会话，既不碰草稿也不碰别的会话；
 * 4. `setChatTarget(target, null)` 只改草稿，一个会话都不碰；
 * 5. 不传 scope 的旧调用行为不变（作用于焦点会话）。
 * 6. ACP 的 MCP 选择同样写草稿 / 会话并持久化，不能因后端类型被丢弃。
 * 7. 快速切模跳过中间请求时，不能丢失中间已经收窄的上下文窗口。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createConversationSlice } from '../index'
import type { ConversationTargetInput, ConversationTargetResult } from '@fizz/contracts/agent-api'
import type { AcpProbeResult } from '@fizz/acp'
import { clearAcpCapabilityCache } from '@fizz/agent-kit/shared/lib/acp-capability-cache'

// 能力缓存是模块级的（产品里跟页面同寿）：用例之间必须清，否则上一个用例的探测结果
// 会让下一个用例的「探测中」直接变成「已完成」。
beforeEach(() => { clearAcpCapabilityCache() })

const FOCUS = 'conv-a'
const OTHER = 'conv-b'
const DRAFT_TARGET = {
  backend: 'builtin',
  configId: 'cfg-c',
  modelId: 'model-c'
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}
const effort = (values: string[], current = values[0]) => ({
  configId: 'effort', current, options: values.map((value) => ({ value, name: value }))
})
const capability = (values: string[]): AcpProbeResult => ({
  models: { configId: null, options: [], current: null }, modes: null,
  thoughtLevel: values.length ? effort(values) : null, options: [], authMethods: [],
})

/** 两条会话 + 一份不同的草稿：三者各不相同，断言才有意义 */
function makeStore() {
  const api = {
    setConversationTarget: vi.fn<(id: string, target: ConversationTargetInput) => Promise<ConversationTargetResult | null>>(async () => null),
    setChatContextWindow: vi.fn(async (_requestId: string, _window: number) => ({ updated: true })),
    probeAcpCapabilities: vi.fn<(agentId: string, modelId?: string) => Promise<AcpProbeResult>>(),
  }
  const conversations = [
    {
      id: FOCUS,
      backend: 'builtin',
      configId: 'cfg-a',
      modelId: 'model-a',
      workspaceId: 'ws-1',
      title: 'A',
      createdAt: 1,
      updatedAt: 1
    },
    {
      id: OTHER,
      backend: 'builtin',
      configId: 'cfg-b',
      modelId: 'model-b',
      workspaceId: 'ws-1',
      title: 'B',
      createdAt: 2,
      updatedAt: 2
    }
  ]
  const models = [
    { id: 'cfg-a', name: 'A', models: [{ id: 'model-a', name: 'model-a' }] },
    { id: 'cfg-b', name: 'B', models: [{ id: 'model-b', name: 'model-b' }] },
    { id: 'cfg-c', name: 'C', models: [{ id: 'model-c', name: 'model-c', contextWindow: 64_000 }] }
  ]
  const boot = {
    conversations,
    conversationsLoaded: true,
    workspaces: [{ id: 'ws-1', path: '/tmp/ws', name: 'ws' }],
    runningConversations: {},
    models,
    acpAgents: [],
    // 草稿页（「开始新对话」）那份待定选择：与两条会话都不同
    sessionIdsByTab: { tab: 'session' },
    localSessions: { session: { sessionId: 'session', persistence: 'local', acp: null, settings: {
      chatTarget: DRAFT_TARGET,
      reasoningEffort: null,
      mcpServerIds: [],
      browserSettings: null
    } } },
    slices: {},
    getApi: () => api,
    setBusy: () => undefined,
    setError: () => undefined
  }
  const state: Record<string, unknown> = {
    ...boot,
    activeConversationId: null
  }
  const set = (partial: unknown): void => {
    const patch =
      typeof partial === 'function'
        ? (partial as (s: unknown) => object)(state)
        : partial
    Object.assign(state, patch as object)
  }
  const get = (): unknown => state
  const slice = (
    createConversationSlice as unknown as (
      set: unknown,
      get: unknown,
      api: unknown
    ) => Record<string, unknown>
  )(set, get, {})
  Object.assign(state, slice)
  // slice 初始化会写回 `activeConversationId: null` 等默认值：摆成「焦点在 A」的那一刻
  Object.assign(state, boot, { activeConversationId: FOCUS })

  const conversationOf = (id: string): Record<string, unknown> =>
    (state.conversations as Record<string, unknown>[]).find(
      (c) => c.id === id
    ) as Record<string, unknown>

  const scopedOf = slice.scopedSettingsOf as (id: string | null, tab?: string) => {
    chatTarget: unknown
    mcpServerIds: string[]
  }

  return { state, api, slice, conversationOf, scopedOf }
}

function local(state: Record<string, unknown>) {
  return (state.localSessions as Record<string, {settings: unknown; acp: unknown}>).session
}

describe('scopedSettingsOf：按会话取现场', () => {
  it('焦点会话也从清单项派生，不是「store 里那份」', () => {
    const { scopedOf } = makeStore()

    expect(scopedOf(FOCUS).chatTarget).toEqual({
      backend: 'builtin',
      configId: 'cfg-a',
      modelId: 'model-a'
    })
    expect(scopedOf(OTHER).chatTarget).toEqual({
      backend: 'builtin',
      configId: 'cfg-b',
      modelId: 'model-b'
    })
  })

  it('只有新对话页（null）才读草稿那份', () => {
    const { scopedOf } = makeStore()

    expect(scopedOf(null).chatTarget).toBeNull()
    expect(scopedOf(null, 'tab').chatTarget).toEqual(DRAFT_TARGET)
    // 会话读的永远不是草稿：以前两处共用一份，分屏时就是它俩互相污染
    expect(scopedOf(FOCUS).chatTarget).not.toEqual(DRAFT_TARGET)
  })

  it('清单未到或来源标签已关闭时不能借用无标签入口的选择', () => {
    const { scopedOf, slice } = makeStore()
    expect(scopedOf('conv-just-created').chatTarget).toBeNull()
    const read = slice.scopedSettingsOf as (id: null, key: string) => { chatTarget: unknown }
    expect(read(null, 'closed').chatTarget).toBeNull()
  })
})

describe('setChatTarget：作用域', () => {
  it('切模型的旧快照不能覆盖随后选择的 MCP', async () => {
    const { api, slice, conversationOf, scopedOf } = makeStore()
    const pending = deferred<ConversationTargetResult>()
    api.setConversationTarget.mockReturnValueOnce(pending.promise)
    const change = slice.setChatTarget as (target: typeof DRAFT_TARGET, scope: string) => void
    change(DRAFT_TARGET, OTHER)
    const setMcp = slice.setMcpServerIds as (ids: string[], scope: string) => void
    setMcp(['latest'], OTHER)
    pending.resolve({ conversation: { ...conversationOf(OTHER), id: OTHER, workspaceId: 'ws', title: '对话',
      messages: [], createdAt: 0, updatedAt: 0, mcpServerIds: ['old'] } })
    await vi.waitFor(() => expect(api.setConversationTarget).toHaveBeenCalledTimes(2))
    expect(scopedOf(OTHER).mcpServerIds).toEqual(['latest'])
  })

  it('切换握手冻结发送和重复选取，完成后保留统一历史标记并解除冻结', async () => {
    const { api, slice, conversationOf, state } = makeStore()
    const pending = deferred<ConversationTargetResult>()
    api.setConversationTarget.mockReturnValueOnce(pending.promise)
    const change = slice.setChatTarget as (target: { backend: 'acp'; configId: string; modelId?: string }, scope: string) => void
    change({ backend: 'acp', configId: 'agent' }, OTHER)
    const view = () => (state.slices as Record<string, { preparingSend: boolean; messages: unknown[] }>)[OTHER]
    expect(view().preparingSend).toBe(true)
    change({ backend: 'acp', configId: 'agent', modelId: 'other-model' }, OTHER)
    expect(api.setConversationTarget).toHaveBeenCalledTimes(1)
    const messages = [{ id: 'from-other-agent', role: 'user' as const, parts: [], createdAt: 0 }]
    pending.resolve({ conversation: { ...conversationOf(OTHER), id: OTHER, workspaceId: 'ws', title: '对话',
      backend: 'acp', configId: 'agent', messages, createdAt: 0, updatedAt: 0,
      unifiedTimeline: true, acpBindings: [{ agentId: 'agent' }] } })
    await vi.waitFor(() => expect(view().preparingSend).toBe(false))
    expect(view().messages).toEqual(messages)
    expect(conversationOf(OTHER)).toHaveProperty('unifiedTimeline', true)
    expect(conversationOf(OTHER)).not.toHaveProperty('messages')
  })
  it('Agent 切换失败回滚目标，保留原时间线，不污染焦点会话', async () => {
    const { api, slice, conversationOf, state } = makeStore()
    const before = { ...conversationOf(OTHER) }
    api.setConversationTarget.mockRejectedValueOnce(new Error('当前轮仍在运行'))
    const change = slice.setChatTarget as (target: { backend: 'acp'; configId: string }, scope: string) => void
    change({ backend: 'acp', configId: 'agent' }, OTHER)
    expect(conversationOf(OTHER).backend).toBe('acp')
    await vi.waitFor(() => expect(conversationOf(OTHER)).toEqual(before))
    expect(conversationOf(FOCUS).backend).toBe('builtin')
    expect((state.slices as Record<string, { error: string }>)[OTHER].error).toBe('当前轮仍在运行')
  })

  it('在某个会话上选模型：只写那条会话，草稿与别的会话都不动', () => {
    const { state, api, slice, conversationOf } = makeStore()
    const setChatTarget = slice.setChatTarget as (
      target: { backend: string; configId: string; modelId: string },
      scope?: string | null, tab?: string
    ) => void

    // 模拟「在 B 标签的下拉里从 model-b 换成 model-c」
    setChatTarget({ ...DRAFT_TARGET }, OTHER)

    // B 自己那条被改（乐观写本地清单，pill 立刻生效；同时落盘）
    expect(conversationOf(OTHER).modelId).toBe('model-c')
    expect(api.setConversationTarget).toHaveBeenCalledWith(
      OTHER,
      expect.objectContaining({ configId: 'cfg-c', modelId: 'model-c' })
    )
    // 焦点会话 A 的清单项不能被顺手改掉
    expect(conversationOf(FOCUS).modelId).toBe('model-a')
    // 草稿那份也不能被改（以前「焦点会话仍同步全局那份」就是从这里串的）
    expect(
      (local(state).settings as { chatTarget: unknown }).chatTarget
    ).toEqual(DRAFT_TARGET)
  })

  it('在新对话页选模型：只写草稿，一个会话都不碰', () => {
    const { state, api, slice, conversationOf } = makeStore()
    const setChatTarget = slice.setChatTarget as (
      target: { backend: string; configId: string; modelId: string },
      scope?: string | null, tab?: string
    ) => void

    setChatTarget({ backend: 'builtin', configId: 'cfg-a', modelId: 'model-a' }, null, "tab")

    expect(
      (local(state).settings as { chatTarget: unknown }).chatTarget
    ).toEqual({ backend: 'builtin', configId: 'cfg-a', modelId: 'model-a' })
    expect(conversationOf(FOCUS).modelId).toBe('model-a')
    expect(conversationOf(OTHER).modelId).toBe('model-b')
    expect(api.setConversationTarget).not.toHaveBeenCalled()
  })

  it('不传 scope 时行为不变：作用于焦点会话', () => {
    const { api, slice, conversationOf } = makeStore()
    const setChatTarget = slice.setChatTarget as (target: {
      backend: string
      configId: string
      modelId: string
    }) => void

    setChatTarget({ ...DRAFT_TARGET })

    expect(conversationOf(FOCUS).modelId).toBe('model-c')
    expect(api.setConversationTarget).toHaveBeenCalledWith(
      FOCUS,
      expect.objectContaining({ configId: 'cfg-c', modelId: 'model-c' })
    )
  })

  it('切换到较小模型时，把显式会话窗口收窄到新上限', () => {
    const { api, slice, conversationOf } = makeStore()
    conversationOf(OTHER).contextWindow = 96_000
    const setChatTarget = slice.setChatTarget as (
      target: { backend: string; configId: string; modelId: string },
      scope?: string | null, tab?: string
    ) => void

    setChatTarget({ ...DRAFT_TARGET }, OTHER)

    expect(conversationOf(OTHER).contextWindow).toBe(64_000)
    expect(api.setConversationTarget).toHaveBeenCalledWith(
      OTHER,
      expect.objectContaining({ modelId: 'model-c', contextWindow: 64_000 })
    )
    expect(conversationOf(FOCUS).contextWindow).toBeUndefined()
  })

  it('上下文窗口覆盖只写指定会话；null 恢复跟随模型上限', async () => {
    const { api, slice, conversationOf } = makeStore()
    const setContextWindow = slice.setContextWindow as (
      contextWindow: number | null,
      scope?: string | null, tab?: string
    ) => void

    setContextWindow(32_000, OTHER)
    expect(conversationOf(OTHER).contextWindow).toBe(32_000)
    expect(conversationOf(FOCUS).contextWindow).toBeUndefined()
    expect(api.setConversationTarget).toHaveBeenCalledWith(OTHER, { contextWindow: 32_000 })

    setContextWindow(null, OTHER)
    expect(conversationOf(OTHER).contextWindow).toBeUndefined()
    await vi.waitFor(() => {
      expect(api.setConversationTarget).toHaveBeenLastCalledWith(OTHER, { contextWindow: null })
    })
  })

  /**
   * 防回归：滑块松手时只改会话配置 = 「下一轮生效」，而用户期望运行中立刻生效。
   * 该会话有在跑的 request 时必须再发一条上行，把活窗口写到那条 run 上。
   */
  it('运行中改窗口会把活值也发给服务端；恢复上限发解析后的模型上限', () => {
    const { state, api, slice } = makeStore()
    // OTHER 这一轮正在跑；按 scope 找它的 requestId，不能串到焦点会话 FOCUS
    state.slices = { [OTHER]: { request: { id: 'run-b' } } }
    const setContextWindow = slice.setContextWindow as (
      contextWindow: number | null,
      scope?: string | null, tab?: string
    ) => void

    setContextWindow(32_000, OTHER)
    expect(api.setChatContextWindow).toHaveBeenCalledWith('run-b', 32_000)

    // null = 恢复模型上限：原样透传，由服务端按模型上限解析
    setContextWindow(null, OTHER)
    expect(api.setChatContextWindow).toHaveBeenLastCalledWith('run-b', null)
  })

  it('没有在跑的轮次时不发运行中请求', () => {
    const { api, slice } = makeStore()
    const setContextWindow = slice.setContextWindow as (
      contextWindow: number | null,
      scope?: string | null, tab?: string
    ) => void
    setContextWindow(32_000, OTHER)
    expect(api.setChatContextWindow).not.toHaveBeenCalled()
  })
})

// 防回归：模型卡只能用当前模型的档位，迟到响应不能串会话、串模型或复活已删除的能力。
describe('ACP 模型卡配置同步', () => {
  const options = [{ configId: 'fast', name: 'Fast', kind: 'boolean' as const, current: true, options: [] }]

  it('已有会话首次切到 ACP 模型，一次点击就填充右栏', async () => {
    const { api, slice, conversationOf } = makeStore()
    const target = { backend: 'acp' as const, configId: 'opencode', modelId: 'model-first' }
    api.setConversationTarget.mockResolvedValueOnce({ conversation: {
      ...target, id: OTHER, workspaceId: 'ws', title: '对话', messages: [], createdAt: 0, updatedAt: 0,
    } })
    api.probeAcpCapabilities.mockResolvedValueOnce({ ...capability(['high']), options })
    const change = slice.setChatTarget as (value: typeof target, scope: string) => void
    change(target, OTHER)
    await vi.waitFor(() => expect(conversationOf(OTHER).acpOptions).toEqual({ options }))
    expect(conversationOf(OTHER).acpThoughtLevel).toEqual(effort(['high']))
    expect(api.setConversationTarget).toHaveBeenCalledTimes(1)
    expect(api.probeAcpCapabilities).toHaveBeenCalledWith('opencode', 'model-first')
  })

  it.each([{ loading: true, error: null }, { loading: false, error: '读取失败' }, { loading: false, error: null }])(
    '模式草稿拒绝未就绪配置或无效候选：%j', ({ loading, error }) => {
      const { state, slice } = makeStore()
      const draft = { agentId: 'agent', modelId: 'model', loading, error,
        modes: { configId: 'mode', current: 'vendor:build', available: [{ id: 'vendor:build', name: '构建' }, { id: 'vendor:plan', name: '规划' }] },
        mode: 'vendor:build', thoughtLevel: null, thought: null }
      local(state).acp = draft
      const select = slice.setDraftAcpMode as (value: string | null, tab: string) => void
      select(loading || error ? 'vendor:plan' : 'invented', "tab")
      expect(local(state).acp).toBe(draft)
    },
  )

  it('模式草稿保留原始值，允许清除选择；不触碰任何已有会话', () => {
    const { state, slice, api, conversationOf } = makeStore()
    local(state).acp = { agentId: 'agent', modelId: 'model', loading: false, error: null,
      modes: { configId: 'mode', current: 'vendor:build', available: [{ id: 'vendor:build', name: '构建' }] },
      mode: null, thoughtLevel: null, thought: null }
    const select = slice.setDraftAcpMode as (value: string | null, tab: string) => void
    select('vendor:build', "tab")
    expect(local(state).acp).toHaveProperty('mode', 'vendor:build')
    select(null, "tab")
    expect(local(state).acp).toHaveProperty('mode', null)
    expect(api.setConversationTarget).not.toHaveBeenCalled()
    expect(conversationOf(FOCUS).modelId).toBe('model-a')
    expect(conversationOf(OTHER).modelId).toBe('model-b')
  })

  it('已有会话立即使用 target 回传的新档位，明确 null 会清掉旧档', async () => {
    const { state, api, slice, conversationOf } = makeStore()
    const change = slice.setChatTarget as (target: { backend: 'acp'; configId: string; modelId: string }, scope: string) => void
    Object.assign(conversationOf(OTHER), { backend: 'acp', configId: 'agent', acpThoughtLevel: effort(['low', 'high'], 'high') })
    const first = deferred<ConversationTargetResult>()
    api.setConversationTarget.mockReturnValueOnce(first.promise)
    change({ backend: 'acp', configId: 'agent', modelId: 'new-model' }, OTHER)
    expect((state.slices as Record<string, { acpConfigLoading: boolean }>)[OTHER].acpConfigLoading).toBe(true)
    first.resolve({ acpSessionState: { modes: null, thoughtLevel: effort(['medium', 'max']), options: { options } } })
    await vi.waitFor(() => expect(conversationOf(OTHER).acpThoughtLevel).toEqual(effort(['medium', 'max'])))
    expect(conversationOf(OTHER).acpOptions).toEqual({ options })
    api.setConversationTarget.mockResolvedValueOnce({ acpSessionState: { modes: null, thoughtLevel: null, options: null } })
    change({ backend: 'acp', configId: 'agent', modelId: 'plain' }, OTHER)
    await vi.waitFor(() => expect(conversationOf(OTHER).acpThoughtLevel).toBeUndefined())
    expect(conversationOf(OTHER).acpOptions).toBeUndefined()
    expect(api.probeAcpCapabilities).not.toHaveBeenCalled()
    expect(conversationOf(FOCUS).modelId).toBe('model-a')
  })

  it('首次探测未完成时仍能换模型，迟到的选项不能覆盖新模型', async () => {
    const { api, slice, conversationOf } = makeStore()
    const target = { backend: 'acp' as const, configId: 'opencode', modelId: 'slow' }
    const probe = deferred<AcpProbeResult>()
    api.probeAcpCapabilities.mockReturnValueOnce(probe.promise)
    api.setConversationTarget.mockResolvedValueOnce({ conversation: {
      ...target, id: OTHER, workspaceId: 'ws', title: '对话', messages: [], createdAt: 0, updatedAt: 0,
    } }).mockResolvedValueOnce({ acpSessionState: { modes: null, thoughtLevel: effort(['max']), options: null } })
    const change = slice.setChatTarget as (value: typeof target, scope: string) => void
    change(target, OTHER)
    await vi.waitFor(() => expect(api.probeAcpCapabilities).toHaveBeenCalled())
    change({ ...target, modelId: 'latest' }, OTHER)
    await vi.waitFor(() => expect(conversationOf(OTHER).acpThoughtLevel).toEqual(effort(['max'])))
    probe.resolve({ ...capability(['low']), options })
    await probe.promise
    expect(conversationOf(OTHER).acpOptions).toBeUndefined()
    expect(conversationOf(OTHER).modelId).toBe('latest')
  })

  it('快速换模型串行保存，旧响应不能覆盖最终模型和思考档', async () => {
    const { api, slice, conversationOf } = makeStore()
    const change = slice.setChatTarget as (target: { backend: 'acp'; configId: string; modelId: string }, scope: string) => void
    Object.assign(conversationOf(OTHER), { backend: 'acp', configId: 'agent' })
    const old = deferred<ConversationTargetResult>()
    api.setConversationTarget.mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce({ acpSessionState: { modes: null, thoughtLevel: effort(['max']) } })
    change({ backend: 'acp', configId: 'agent', modelId: 'model-old' }, OTHER)
    change({ backend: 'acp', configId: 'agent', modelId: 'model-latest' }, OTHER)
    expect(api.setConversationTarget).toHaveBeenCalledTimes(1)
    old.resolve({ acpSessionState: { modes: null, thoughtLevel: effort(['low']) } })
    await vi.waitFor(() => expect(conversationOf(OTHER).acpThoughtLevel).toEqual(effort(['max'])))
    expect(conversationOf(OTHER).modelId).toBe('model-latest')
    expect(api.setConversationTarget).toHaveBeenCalledTimes(2)
  })

  it('草稿按 agent + 模型缓存；新模型保留有效选择、移除无效选择', async () => {
    const { state, api, slice } = makeStore()
    const probe = slice.probeDraftAcp as (agent: string, model: string, tab: string) => Promise<void>
    api.probeAcpCapabilities.mockResolvedValueOnce(capability(['low', 'high']))
      .mockResolvedValueOnce(capability(['high', 'max'])).mockResolvedValueOnce(capability([]))
    await probe('agent', 'model-a', "tab")
    ;(slice.setDraftAcpThought as (value: string, tab: string) => void)("high", "tab")
    await probe('agent', 'model-b', "tab")
    expect(local(state).acp).toMatchObject({ modelId: 'model-b', thought: 'high' })
    await probe('agent', 'plain', "tab")
    expect(local(state).acp).toMatchObject({ modelId: 'plain', thought: null, thoughtLevel: null })
    await probe('agent', 'model-b', "tab")
    expect(api.probeAcpCapabilities).toHaveBeenCalledTimes(3)
    expect(local(state).acp).toMatchObject({ modelId: 'model-b', thoughtLevel: effort(['high', 'max']) })
  })

  it('草稿探测旧响应晚到也不能覆盖刚选的新模型', async () => {
    const { state, api, slice } = makeStore()
    const probe = slice.probeDraftAcp as (agent: string, model: string, tab: string) => Promise<void>
    const old = deferred<AcpProbeResult>()
    api.probeAcpCapabilities.mockReturnValueOnce(old.promise).mockResolvedValueOnce(capability(['max']))
    const pending = probe('agent', 'model-old', "tab")
    await probe('agent', 'model-latest', "tab")
    old.resolve(capability(['low']))
    await pending
    expect(local(state).acp).toMatchObject({ modelId: 'model-latest', thoughtLevel: effort(['max']), loading: false })
  })
})

describe('setDraftAcpPermissionMode：草稿的权限答复档', () => {
  /**
   * 防回归：草稿页的「权限答复」pill 也要能改。
   *
   * 它和模式 / 思考档不是一回事：策略是我们自己的（不依赖探测结果），所以探测中 /
   * 探测失败时照样能选；但又必须跟着 agent 走 —— 换个 Agent 不能把上一个的放行带过去。
   */
  it('先探再选：换模型仍保留，换 agent 清空', async () => {
    const { state, api, slice } = makeStore()
    const probe = slice.probeDraftAcp as (agent: string, model: string, tab: string) => Promise<void>
    const pick = slice.setDraftAcpPermissionMode as (mode: 'allow' | 'confirm' | null, tab: string) => void
    api.probeAcpCapabilities.mockResolvedValue(capability([]))

    await probe('agent', 'model-a', "tab")
    pick('allow', "tab")
    expect(local(state).acp).toMatchObject({ agentId: 'agent', permissionMode: 'allow' })

    await probe('agent', 'model-b', "tab")
    expect(local(state).acp).toMatchObject({ agentId: 'agent', modelId: 'model-b', permissionMode: 'allow' })

    await probe('agent-2', 'model-a', "tab")
    expect(local(state).acp).toMatchObject({ agentId: 'agent-2', permissionMode: null })
  })

  it('探测中也能选（不依赖 agent 广告的模式），confirm 落成缺省 null', async () => {
    const { state, api, slice } = makeStore()
    const probe = slice.probeDraftAcp as (agent: string, model: string, tab: string) => Promise<void>
    const pick = slice.setDraftAcpPermissionMode as (mode: 'allow' | 'confirm' | null, tab: string) => void
    api.probeAcpCapabilities.mockReturnValueOnce(new Promise(() => undefined))

    void probe('agent', 'model-a', "tab")
    expect(local(state).acp).toMatchObject({ loading: true })

    pick('allow', "tab")
    expect(local(state).acp).toMatchObject({ loading: true, permissionMode: 'allow' })
    pick('confirm', "tab")
    expect((local(state).acp as { permissionMode: unknown }).permissionMode).toBeNull()
  })
})

describe('setMcpServerIds：作用域', () => {
  it('ACP 新对话的选择留在草稿，不误写焦点会话', () => {
    const { state, api, slice, scopedOf } = makeStore()
    Object.assign(local(state).settings as object, {
      chatTarget: { backend: 'acp', configId: 'agent-a' }
    })
    const setMcpServerIds = slice.setMcpServerIds as (
      ids: string[], scope: string | null, tab?: string
    ) => void

    setMcpServerIds(['mcp-files'], null, "tab")

    expect(scopedOf(null, "tab").mcpServerIds).toEqual(['mcp-files'])
    expect(api.setConversationTarget).not.toHaveBeenCalled()
  })

  it('已有 ACP 会话的 MCP 选择立即显示，清空请求按顺序持久化', async () => {
    const { api, slice, conversationOf, scopedOf } = makeStore()
    conversationOf(OTHER).backend = 'acp'
    const setMcpServerIds = slice.setMcpServerIds as (
      ids: string[], scope: string
    ) => void

    setMcpServerIds(['mcp-files'], OTHER)

    expect(scopedOf(OTHER).mcpServerIds).toEqual(['mcp-files'])
    expect(api.setConversationTarget).toHaveBeenLastCalledWith(OTHER, {
      mcpServerIds: ['mcp-files']
    })
    setMcpServerIds([], OTHER)
    expect(scopedOf(OTHER).mcpServerIds).toEqual([])
    expect(api.setConversationTarget).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => expect(api.setConversationTarget).toHaveBeenLastCalledWith(OTHER, { mcpServerIds: [] }))
    expect(scopedOf(OTHER).mcpServerIds).toEqual([])
    expect(conversationOf(FOCUS).mcpServerIds).toBeUndefined()
    expect(scopedOf(null, "tab").mcpServerIds).toEqual([])
  })

  it('某个会话只改自己的清单，草稿那份不动', () => {
    const { state, slice, conversationOf } = makeStore()
    const setMcpServerIds = slice.setMcpServerIds as (
      ids: string[],
      scope?: string | null, tab?: string
    ) => void

    setMcpServerIds(['mcp-files'], OTHER)

    expect(conversationOf(OTHER).mcpServerIds).toEqual(['mcp-files'])
    expect(conversationOf(FOCUS).mcpServerIds).toBeUndefined()
    expect(
      (local(state).settings as { mcpServerIds: string[] }).mcpServerIds
    ).toEqual([])
  })
})

/**
 * 防回归：**选中即记**「上次用过的模型」。
 *
 * 以前只在一轮真的开跑时记（`run-loop`），于是「选完模型 → 关页面 / 切标签 / 刷新」
 * 之后再开新会话又得重选一遍。用户要的就是「我给这张页面选的模型下次还在」。
 */
describe('setChatTarget：选中即记住上次的模型', () => {
  const LAST_KEY = 'fizz.web.lastTarget'

  function stubStorage(): Map<string, string> {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    })
    return store
  }

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('在新对话页选模型：写进 localStorage（新会话预选用它）', () => {
    const store = stubStorage()
    const { slice } = makeStore()
    const change = slice.setChatTarget as (
      target: { backend: string; configId: string; modelId: string },
      scope: string | null, tab?: string
    ) => void

    change({ backend: 'builtin', configId: 'cfg-c', modelId: 'model-c' }, null, "tab")

    expect(JSON.parse(store.get(LAST_KEY)!)).toEqual({
      backend: 'builtin',
      configId: 'cfg-c',
      modelId: 'model-c'
    })
  })

  it('在已有会话上换模型：同样记（下次新会话按它预选）', () => {
    const store = stubStorage()
    const { slice } = makeStore()
    const change = slice.setChatTarget as (
      target: { backend: string; configId: string; modelId: string },
      scope: string
    ) => void

    change({ backend: 'builtin', configId: 'cfg-b', modelId: 'model-b' }, OTHER)

    expect(JSON.parse(store.get(LAST_KEY)!)).toEqual({
      backend: 'builtin',
      configId: 'cfg-b',
      modelId: 'model-b'
    })
  })

  it('清空选择（null）不动上次的记录', () => {
    const store = stubStorage()
    const { slice } = makeStore()
    const change = slice.setChatTarget as (
      target: { backend: string; configId: string; modelId: string } | null,
      scope: string | null, tab?: string
    ) => void

    change(null, null, "tab")

    expect(store.has(LAST_KEY)).toBe(false)
  })
})

/**
 * 防回归：探测在途时用户可以继续点别的模型（UI 不再锁）。
 *
 * 同会话的写入本来就串行排队，这里再加一条：**排队期间已经被覆盖的那一笔直接跳过**，
 * 不为中间那次选择白跑一次探测（ACP 要起进程）。第一笔在飞取消不了，但它的回包会被
 * `targetRequests` 判成过期而丢弃。
 */
describe('persistTarget：连点模型只落最后一次', () => {
  function stubStorage(): void {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => undefined,
    })
  }
  afterEach(() => { vi.unstubAllGlobals() })

  it('跳过小窗口模型的请求，仍将已收窄的窗口随最终模型保存', async () => {
    stubStorage()
    const { api, slice, conversationOf } = makeStore()
    conversationOf(FOCUS).contextWindow = 96_000
    const gate = deferred<ConversationTargetResult | null>()
    api.setConversationTarget.mockReturnValueOnce(gate.promise)
    const change = slice.setChatTarget as (target: typeof DRAFT_TARGET, scope: string) => void

    change({ backend: 'builtin', configId: 'cfg-b', modelId: 'model-b' }, FOCUS)
    change({ ...DRAFT_TARGET }, FOCUS)
    change({ backend: 'builtin', configId: 'cfg-a', modelId: 'model-a' }, FOCUS)
    expect(conversationOf(FOCUS).contextWindow).toBe(64_000)
    gate.resolve(null)

    await vi.waitFor(() => expect(api.setConversationTarget).toHaveBeenCalledTimes(2))
    expect(api.setConversationTarget).toHaveBeenLastCalledWith(FOCUS, expect.objectContaining({
      modelId: 'model-a', contextWindow: 64_000,
    }))
  })

  it('中间那一笔不发请求，最终落定的是最后一次选择', async () => {
    stubStorage()
    const { api, slice } = makeStore()
    const gate = deferred<ConversationTargetResult | null>()
    api.setConversationTarget.mockImplementationOnce(() => gate.promise)
    const change = slice.setChatTarget as (
      target: { backend: string; configId: string; modelId: string },
      scope: string
    ) => void

    change({ backend: 'builtin', configId: 'cfg-b', modelId: 'model-b' }, FOCUS)
    change({ backend: 'builtin', configId: 'cfg-c', modelId: 'model-c' }, FOCUS)
    change({ backend: 'builtin', configId: 'cfg-a', modelId: 'model-a' }, FOCUS)
    gate.resolve(null)

    // 第一笔（在飞）+ 最后一笔；中间那笔被跳过
    await vi.waitFor(() => expect(api.setConversationTarget).toHaveBeenCalledTimes(2))
    expect(api.setConversationTarget.mock.calls.at(-1)?.[1]).toMatchObject({
      configId: 'cfg-a',
      modelId: 'model-a',
    })
  })
})
