/**
 * 回归：**待发送队列是「那条会话自己的事」，与用户此刻看哪块无关**。
 *
 * ## 防的是什么
 *
 * 队列的语义是「这一轮跑完，我自己把下一条接着发出去」。以前这条链路的每一环都按
 * **活跃会话**走：
 *
 * - `pump`（把下一条顶上来）恒取 `activeConversationId`；
 * - `settleRound` 收尾时还额外要求「必须仍然是焦点会话」才续 —— 于是分屏时在 B 标签
 *   排三条、随手点回 A 看别的，B 的第一轮跑完，队列就停在那儿不动了；
 * - `sendQueuedMessage`（队列里挑一条立刻发）同样按活跃会话走，在 B 上点会把 A 的
 *   消息发出去。
 *
 * 现在的口径：**队列自己跑到底**（`pump(conversationId)`），焦点只影响「屏幕上显示谁」。
 *
 * ## 钉住四件事
 *
 * 1. `pump(非焦点会话)` 发的是**那条会话**的队首（以前发的是焦点会话的队首）；
 * 2. 不传 scope 时仍是活跃会话（内部调用点的默认值不变）；
 * 3. `sendQueuedMessage(id, 会话)` 落到那条会话上。
 * 4. 派发不能越过未确认的修改；WS 回读不能覆盖本地仍在提交的队列。
 */
import { describe, expect, it, vi } from 'vitest'
import { createConversationSlice } from '../index'
import type { ConversationQueueOperation, ConversationQueueState } from '@fizz/contracts/agent-api'
import { ApiError } from '@fizz/agent-client/api'

const FOCUS = 'conv-a'
const OTHER = 'conv-b'

/** 测试沿用 ES2022 编译目标，不为 Promise.withResolvers 升级三端的运行时要求。 */
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function makeStore() {
  const api = {
    mutateConversationQueue: vi.fn(async (_id: string, _operations: ConversationQueueOperation[]): Promise<ConversationQueueState> => ({ items: [], paused: false, pausedReason: null })),
    getConversationQueue: vi.fn(async (_id: string): Promise<ConversationQueueState> => ({ items: [], paused: false, pausedReason: null })),
    pumpConversationQueue: vi.fn(async () => ({ started: true })),
    activeRun: vi.fn(async () => ({ run: null as null | { conversationId: string; requestId: string; assistantMessageId?: string } })),
    setConversationTarget: vi.fn(async () => ({ ok: true })),
    abort: vi.fn(async (): Promise<{ aborted?: boolean; ok?: boolean }> => ({ ok: true })),
    removeSteer: vi.fn(async (_conversationId: string, _id: string, _requeue?: boolean): Promise<import('@fizz/contracts/agent-api').SteerRemoveResult> => ({ ok: true, removed: true })),
    // 兜底停止成功后要拉权威历史（`stopConversation` 的「本地没有 request」分支）
    getConversation: vi.fn(async () => ({ messages: [], backend: 'builtin' as const })),
    // 运行中「点队列发送」= 插话：投进服务端收件箱，回一条带 id 的消息
    steer: vi.fn(async (_id: string, text: string) => ({
      message: {
        id: 'steer-1',
        role: 'user' as const,
        parts: [{ type: 'text' as const, text }],
        createdAt: 1
      }
    }))
  }
  const conversations = [
    { id: FOCUS, backend: 'builtin', workspaceId: 'ws-1', title: 'A' },
    { id: OTHER, backend: 'builtin', workspaceId: 'ws-1', title: 'B' }
  ]
  const boot = {
    conversations,
    workspaces: [{ id: 'ws-1', path: '/tmp/ws', name: 'ws' }],
    runningConversations: {},
    models: [],
    acpAgents: [],
    chatTarget: null,
    reasoningEffort: null,
    mcpServerIds: [],
    browserSettings: null,
    slices: {},
    getApi: () => api,
    setBusy: () => undefined,
    setError: vi.fn()
  }
  const state: Record<string, unknown> = { ...boot, activeConversationId: null }
  const set = (partial: unknown): void => {
    const patch =
      typeof partial === 'function' ? (partial as (s: unknown) => object)(state) : partial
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
  Object.assign(state, boot, { activeConversationId: FOCUS })

  // 开跑整轮太重（要 api / 目标 / SSE）：模拟确认开跑，再检查「发到哪条会话、发了什么」。
  const runRound = vi.fn(
    async (
      _text: string,
      _files?: unknown,
      onStarted?: () => void,
      _scope?: string | null
    ) => {
      onStarted?.()
      return true
    }
  )
  state.runRound = runRound

  const readSlice = slice.readSlice as (id: string | null) => {
    queuedMessages: { id: string; text: string; files: []; createdAt: number }[]
    pendingSteers: { id: string }[]
    queuePausedReason: string | null
    queuePaused: boolean
  }
  const writeSlice = slice.writeSlice as (
    id: string,
    fn: (s: Record<string, unknown>) => Record<string, unknown>
  ) => void

  /** 往某条会话的队列里塞两条（模拟在 B 标签连发几条，会话正在跑） */
  const queueIn = (id: string, texts: string[]): void => {
    writeSlice(id, (s) => ({
      ...s,
      queuedMessages: texts.map((text, i) => ({
        id: `${id}-q${i}`,
        text,
        files: [] as [],
        createdAt: i
      }))
    }))
  }

  return {
    state,
    api,
    runRound,
    readSlice,
    queueIn,
    pump: slice.pump as (
      scope?: string | null,
      opts?: { force?: boolean }
    ) => Promise<void>,
    setQueuePaused: slice.setQueuePaused as (
      paused: boolean,
      scope?: string | null
    ) => void,
    sendQueuedMessage: slice.sendQueuedMessage as (
      id: string,
      scope?: string | null
    ) => Promise<boolean>,
    cancelSteer: slice.cancelSteer as (id: string, scope: string) => Promise<boolean>,
    removeSteer: slice.removeSteer as (id: string, scope: string) => Promise<boolean>,
    stopConversation: slice.stopConversation as (id: string) => Promise<void>,
    updateQueuedMessage: slice.updateQueuedMessage as (id: string, text: string, scope: string) => void,
    removeQueuedMessage: slice.removeQueuedMessage as (id: string, scope: string) => void,
    enqueueMessage: slice.enqueueMessage as (text: string, files: [], scope: string) => void,
    refreshConversationQueue: slice.refreshConversationQueue as (id: string) => Promise<void>,
    clearAllLocalState: slice.clearAllLocalState as () => void,
    dropSlice: slice.dropSlice as (id: string) => void,
    writeSlice
  }
}

describe('pump：服务端按会话派发', () => {
  it('非焦点会话把自己的队列交给服务端，不依赖当前焦点', async () => {
    const { api, runRound, readSlice, queueIn, pump } = makeStore()
    queueIn(OTHER, ['第二条', '第三条'])

    // 用户此刻在看 A（焦点），B 的第一轮刚收尾
    await pump(OTHER)

    expect(api.pumpConversationQueue).toHaveBeenCalledWith(OTHER, { force: undefined })
    expect(runRound).not.toHaveBeenCalled()
    expect(readSlice(OTHER).queuedMessages.map((m) => m.text)).toEqual(['第二条', '第三条'])
  })

  it('不传 scope 时仍按活跃会话（内部调用点的默认值不变）', async () => {
    const { api, runRound, queueIn, pump } = makeStore()
    queueIn(FOCUS, ['A 队首'])

    await pump()

    expect(api.pumpConversationQueue).toHaveBeenCalledWith(FOCUS, { force: undefined })
    expect(runRound).not.toHaveBeenCalled()
  })

  it('那条会话正在跑就不动队列（不会并发两轮）', () => {
    const { state, runRound, readSlice, queueIn, pump } = makeStore()
    queueIn(OTHER, ['第二条'])
    state.runningConversations = { [OTHER]: true }

    pump(OTHER)

    expect(runRound).not.toHaveBeenCalled()
    expect(readSlice(OTHER).queuedMessages.map((m) => m.text)).toEqual(['第二条'])
  })

  it('空队列仍让服务端检查权威队列；没有会话才是 no-op', async () => {
    const { api, runRound, pump } = makeStore()
    await pump(OTHER)
    await pump(null)
    expect(runRound).not.toHaveBeenCalled()
    expect(api.pumpConversationQueue).toHaveBeenCalledTimes(1)
    expect(api.pumpConversationQueue).toHaveBeenCalledWith(OTHER, { force: undefined })
  })

  it('force 点击发现本地仍标运行但服务端已空闲：清掉陈旧标记后照常派发', async () => {
    const { api, state, queueIn, pump } = makeStore()
    queueIn(OTHER, ['下一条'])
    state.runningConversations = { [OTHER]: true }
    api.activeRun.mockResolvedValueOnce({ run: null })

    await pump(OTHER, { force: true })

    expect(api.activeRun).toHaveBeenCalledWith(OTHER)
    expect(api.pumpConversationQueue).toHaveBeenCalledWith(OTHER, { force: true })
    expect((state.runningConversations as Record<string, boolean>)[OTHER]).toBeUndefined()
  })

  it('force 点击探测到服务端确实仍在跑：不并开新一轮，保留运行标记', async () => {
    const { api, state, queueIn, pump } = makeStore()
    queueIn(OTHER, ['下一条'])
    state.runningConversations = { [OTHER]: true }
    api.activeRun.mockResolvedValueOnce({
      run: { conversationId: OTHER, requestId: 'run-1' }
    })

    await pump(OTHER, { force: true })

    expect(api.pumpConversationQueue).not.toHaveBeenCalled()
    expect((state.runningConversations as Record<string, boolean>)[OTHER]).toBe(true)
  })

  it('派发成功后主动回读权威队列并探测新一轮（不依赖推送事件到达）', async () => {
    const { api, queueIn, pump } = makeStore()
    queueIn(FOCUS, ['下一条'])

    await pump(FOCUS, { force: true })

    expect(api.pumpConversationQueue).toHaveBeenCalledWith(FOCUS, { force: true })
    await vi.waitFor(() => expect(api.getConversationQueue).toHaveBeenCalledWith(FOCUS))
    await vi.waitFor(() => expect(api.activeRun).toHaveBeenCalledWith(FOCUS))
  })
})

describe('sendQueuedMessage：作用域', () => {
  it('在非焦点标签点「立刻发」：发的是本标签那条，不是焦点会话的', async () => {
    const { api, runRound, readSlice, queueIn, sendQueuedMessage } = makeStore()
    queueIn(FOCUS, ['A 的消息'])
    queueIn(OTHER, ['B 的消息'])

    await sendQueuedMessage('conv-b-q0', OTHER)

    expect(api.pumpConversationQueue).toHaveBeenCalledWith(OTHER, { id: 'conv-b-q0', force: true })
    expect(runRound).not.toHaveBeenCalled()
    // A 的队列原封不动
    expect(readSlice(FOCUS).queuedMessages.map((m) => m.text)).toEqual(['A 的消息'])
  })
})

describe('setQueuePaused：手动暂停掐住自动链', () => {
  it('暂停后 pump 不再自动发，队列原样留着', () => {
    const { api, readSlice, runRound, queueIn, pump, setQueuePaused } = makeStore()
    queueIn(OTHER, ['第二条'])
    setQueuePaused(true, OTHER)

    // 本轮自然结束 → settleRound 会调 pump；暂停状态下必须停下
    pump(OTHER)

    expect(runRound).not.toHaveBeenCalled()
    expect(api.pumpConversationQueue).not.toHaveBeenCalled()
    expect(readSlice(OTHER).queuedMessages.map((m) => m.text)).toEqual(['第二条'])
    expect(readSlice(OTHER).queuePaused).toBe(true)
  })

  it('force 无视暂停（「立即发送 / 启动」是显式动作），但开关不被悄悄改掉', async () => {
    const { api, readSlice, runRound, queueIn, pump, setQueuePaused } = makeStore()
    queueIn(FOCUS, ['A 队首'])
    setQueuePaused(true, FOCUS)

    await pump(FOCUS, { force: true })

    expect(api.pumpConversationQueue).toHaveBeenCalledWith(FOCUS, { force: true })
    expect(runRound).not.toHaveBeenCalled()
    expect(readSlice(FOCUS).queuePaused).toBe(true)
  })

  it('恢复暂停时若空闲，立刻顶下一条（点「启动」就得动起来）', async () => {
    const { api, readSlice, runRound, queueIn, setQueuePaused } = makeStore()
    queueIn(FOCUS, ['A 队首'])
    setQueuePaused(true, FOCUS)
    expect(runRound).not.toHaveBeenCalled()

    setQueuePaused(false, FOCUS)

    await vi.waitFor(() => expect(api.pumpConversationQueue).toHaveBeenCalledWith(FOCUS, { force: true }))
    expect(runRound).not.toHaveBeenCalled()
    expect(readSlice(FOCUS).queuePaused).toBe(false)
  })

  it('暂停只掐自动链：本会话正在跑的那轮不受影响', () => {
    const { state, api, runRound, queueIn, pump, setQueuePaused } = makeStore()
    queueIn(FOCUS, ['第二条'])
    state.runningConversations = { [FOCUS]: true }

    setQueuePaused(true, FOCUS)
    pump(FOCUS)

    expect(runRound).not.toHaveBeenCalled()
    expect(api.pumpConversationQueue).not.toHaveBeenCalled()
  })
})

describe('sendQueuedMessage：跑着时 = 插话', () => {
  it('投进当前轮收件箱：成功后从队列移入插话列表，不另起新一轮', async () => {
    const { state, api, runRound, readSlice, queueIn, sendQueuedMessage } =
      makeStore()
    queueIn(FOCUS, ['插话的内容'])
    state.runningConversations = { [FOCUS]: true }

    const started = await sendQueuedMessage('conv-a-q0', FOCUS)

    expect(started).toBe(true)
    expect(api.steer).toHaveBeenCalledWith(FOCUS, '插话的内容', [], 'conv-a-q0')
    expect(runRound).not.toHaveBeenCalled()
    expect(readSlice(FOCUS).queuedMessages).toEqual([])
    expect(readSlice(FOCUS).pendingSteers.map((m) => m.id)).toEqual(['steer-1'])
  })
})

describe('未生效插话的取消/移除', () => {
  it('WS 先通知队列出队、插话 POST 后应答时，回读不能先把原行删空', async () => {
    const f = makeStore()
    f.queueIn(OTHER, ['原消息'])
    f.state.runningConversations = { [OTHER]: true }
    const pending = deferred<Awaited<ReturnType<typeof f.api.steer>>>()
    f.api.steer.mockReturnValue(pending.promise)
    const sending = f.sendQueuedMessage('conv-b-q0', OTHER)
    await vi.waitFor(() => expect(f.api.steer).toHaveBeenCalledOnce())
    await f.refreshConversationQueue(OTHER)
    expect(f.readSlice(OTHER).queuedMessages).toHaveLength(1)
    pending.resolve({ message: { id: 'steer-late', role: 'user', parts: [{ type: 'text', text: '原消息' }], createdAt: 1 } })
    await sending
    expect(f.readSlice(OTHER).queuedMessages).toEqual([])
    expect(f.readSlice(OTHER).pendingSteers.map((item) => item.id)).toEqual(['steer-late'])
  })

  it('服务端确认后同一提交把插话退回原会话队列；原目标不变，焦点会话不受影响', async () => {
    const f = makeStore()
    f.queueIn(OTHER, ['原消息'])
    f.state.runningConversations = { [OTHER]: true }
    const queued = f.readSlice(OTHER).queuedMessages[0]
    await f.sendQueuedMessage(queued.id, OTHER)
    f.api.removeSteer.mockResolvedValue({ ok: true, removed: true, queuedMessage: queued })
    expect(await f.cancelSteer('steer-1', OTHER)).toBe(true)
    expect(f.api.removeSteer).toHaveBeenCalledWith(OTHER, 'steer-1', true)
    expect(f.readSlice(OTHER).pendingSteers).toEqual([])
    expect(f.readSlice(OTHER).queuedMessages).toEqual([queued])
    expect(f.readSlice(FOCUS).queuedMessages).toEqual([])
    expect(f.api.abort).not.toHaveBeenCalled()
  })

  it('网络失败保留插话并报错，不能在客户端伪造取消/入队成功', async () => {
    const f = makeStore()
    f.queueIn(OTHER, ['原消息'])
    f.state.runningConversations = { [OTHER]: true }
    await f.sendQueuedMessage('conv-b-q0', OTHER)
    f.api.removeSteer.mockRejectedValue(new Error('网络异常'))
    expect(await f.cancelSteer('steer-1', OTHER)).toBe(false)
    expect(f.readSlice(OTHER).pendingSteers).toHaveLength(1)
    expect(f.readSlice(OTHER).queuedMessages).toEqual([])
    expect(await f.removeSteer('steer-1', OTHER)).toBe(false)
    expect(f.readSlice(OTHER).pendingSteers).toHaveLength(1)
    expect(f.state.setError).toHaveBeenCalledWith('网络异常')
  })

  it('服务端已消费时提示不可撤回，不再次入队造成重复发送', async () => {
    const f = makeStore()
    f.queueIn(OTHER, ['原消息'])
    f.state.runningConversations = { [OTHER]: true }
    await f.sendQueuedMessage('conv-b-q0', OTHER)
    f.api.removeSteer.mockResolvedValue({ ok: true, removed: false })
    expect(await f.cancelSteer('steer-1', OTHER)).toBe(false)
    expect(f.readSlice(OTHER).queuedMessages).toEqual([])
    expect(f.readSlice(OTHER).pendingSteers).toEqual([])
    expect(f.state.setError).toHaveBeenCalledWith(expect.stringContaining('已生效'))
  })

  it('队列转插话只写一次消息总数，避免先删后加造成一帧缩高', async () => {
    const f = makeStore()
    f.queueIn(OTHER, ['原消息'])
    f.state.runningConversations = { [OTHER]: true }
    const totals: number[] = []
    let underlyingState = f.state.slices
    Object.defineProperty(f.state, 'slices', {
      configurable: true,
      get: () => underlyingState,
      set: (value) => {
        underlyingState = value
        const slice = (value as Record<string, { queuedMessages: unknown[]; pendingSteers: unknown[] }>)[OTHER]
        if (slice) totals.push(slice.queuedMessages.length + slice.pendingSteers.length)
      },
    })
    await f.sendQueuedMessage('conv-b-q0', OTHER)
    expect(totals.length).toBeGreaterThan(0)
    expect(totals.every((total) => total === 1)).toBe(true)
  })
})

describe('stopConversation：手动停止掐住队列自动续发', () => {
  /**
   * 回归：用户在跑着的会话里排了一条，然后点「停止」—— 队列不能自己发出去。
   *
   * 以前 `stopConversation` 先 `await api.abort()` 再 `controller.abort()`：服务端
   * 被 abort 时会先关掉 SSE，`runRound` 的收场在本地 controller 还没 abort 之前就
   * 跑到了「自然收尾」分支，`pump()` 于是把队首发了出去。现在停止那一刻就同步置
   * `queuePaused`，`pump` 认得它。
   */
  it('停止后队列暂停，之后收尾的 pump 不再自动发下一条', async () => {
    const { state, readSlice, queueIn, pump, runRound, stopConversation, writeSlice } =
      makeStore()
    queueIn(FOCUS, ['停下来别发'])
    state.runningConversations = { [FOCUS]: true }
    writeSlice(FOCUS, (s) => ({
      ...s,
      request: {
        id: 'run-1',
        assistantId: 'a1',
        controller: { abort: vi.fn(), signal: { aborted: false } }
      }
    }))

    await stopConversation(FOCUS)

    expect(readSlice(FOCUS).queuePaused).toBe(true)
    // 模拟收尾时那次 pump：暂停状态下必须不动
    pump(FOCUS)
    expect(runRound).not.toHaveBeenCalled()
    expect(readSlice(FOCUS).queuedMessages.map((m) => m.text)).toEqual([
      '停下来别发'
    ])
  })

  /**
   * 回归：本地没有 `request` 不代表服务端没在跑 —— 这一轮可能是队列泵 / 定时任务 /
   * 另一个端起的，本端还没 attach 回来。以前这里直接 `return`，「停止」是空操作
   * （进程继续跑、端口继续占）。
   */
  it('本地还没有这一轮的现场时，按会话 id 兜底停服务端那一轮', async () => {
    const { api, state, stopConversation } = makeStore()
    state.runningConversations = { [FOCUS]: true }
    api.abort.mockResolvedValueOnce({ aborted: true })

    await stopConversation(FOCUS)

    expect(api.abort).toHaveBeenCalledWith('', FOCUS)
    // 停完拉一次权威历史：服务端 abort 会等这一轮落盘才应答，此时才能看到已生成的部分
    expect(api.getConversation).toHaveBeenCalledWith(FOCUS, undefined)
    expect(state.runningConversations).toEqual({})
  })
})

describe('队列提交与派发顺序', () => {
  it.each(['pump', 'manual', 'steer'] as const)('%s 等待此前编辑确认后才派发', async (mode) => {
    const store = makeStore()
    store.queueIn(FOCUS, ['旧需求'])
    const pending = deferred<ConversationQueueState>()
    store.api.mutateConversationQueue.mockReturnValueOnce(pending.promise)
    store.updateQueuedMessage('conv-a-q0', '新需求', FOCUS)
    if (mode === 'steer') store.state.runningConversations = { [FOCUS]: true }
    const sent = mode === 'pump'
      ? store.pump(FOCUS)
      : store.sendQueuedMessage('conv-a-q0', FOCUS)
    await Promise.resolve()
    expect(store.api.pumpConversationQueue).not.toHaveBeenCalled()
    expect(store.api.steer).not.toHaveBeenCalled()
    pending.resolve({ items: [], paused: false, pausedReason: null })
    await sent
    await vi.waitFor(() => expect(mode === 'steer' ? store.api.steer : store.api.pumpConversationQueue).toHaveBeenCalledTimes(1))
    if (mode === 'steer') expect(store.api.steer).toHaveBeenCalledWith(FOCUS, '新需求', [], 'conv-a-q0')
  })

  it('编辑保存失败时阻止派发并保留本地需求，显式重试先补交修改', async () => {
    const store = makeStore()
    store.queueIn(FOCUS, ['旧需求'])
    store.api.mutateConversationQueue.mockRejectedValue(new Error('offline'))
    store.updateQueuedMessage('conv-a-q0', '新需求', FOCUS)
    expect(await store.sendQueuedMessage('conv-a-q0', FOCUS)).toBe(false)
    expect(store.api.pumpConversationQueue).not.toHaveBeenCalled()
    expect(store.readSlice(FOCUS).queuedMessages[0].text).toBe('新需求')
    store.api.mutateConversationQueue.mockResolvedValue({ items: [], paused: false, pausedReason: null })
    expect(await store.sendQueuedMessage('conv-a-q0', FOCUS)).toBe(true)
    expect(store.api.mutateConversationQueue.mock.lastCall?.[1]).toContainEqual({ type: 'update', item: expect.objectContaining({ text: '新需求' }) })
  })

  it('等待提交期间被删除的指定条目不能继续发送', async () => {
    const store = makeStore()
    store.queueIn(FOCUS, ['旧需求'])
    const pending = deferred<ConversationQueueState>()
    store.api.mutateConversationQueue.mockReturnValueOnce(pending.promise)
    store.updateQueuedMessage('conv-a-q0', '新需求', FOCUS)
    const sent = store.sendQueuedMessage('conv-a-q0', FOCUS)
    store.removeQueuedMessage('conv-a-q0', FOCUS)
    pending.resolve({ items: [], paused: false, pausedReason: null })
    expect(await sent).toBe(false)
    expect(store.api.pumpConversationQueue).not.toHaveBeenCalled()
    expect(store.api.steer).not.toHaveBeenCalled()
  })

  it.each(['pump', 'manual'] as const)('%s 等待期间的后续编辑也必须先确认', async (mode) => {
    const store = makeStore()
    store.queueIn(FOCUS, ['旧需求'])
    const pending = deferred<ConversationQueueState>()
    store.api.mutateConversationQueue.mockReturnValueOnce(pending.promise)
    const sent = mode === 'pump' ? store.pump(FOCUS) : store.sendQueuedMessage('conv-a-q0', FOCUS)
    store.updateQueuedMessage('conv-a-q0', '新需求', FOCUS)
    await vi.waitFor(() => expect(store.api.mutateConversationQueue).toHaveBeenCalledTimes(1))
    expect(store.api.pumpConversationQueue).not.toHaveBeenCalled()
    pending.resolve({ items: [], paused: false, pausedReason: null })
    await sent
    expect(store.api.pumpConversationQueue).toHaveBeenCalledTimes(1)
  })

  it('自动派发等待编辑确认时又暂停，不得继续派发', async () => {
    const store = makeStore()
    store.queueIn(FOCUS, ['旧需求'])
    const pending = deferred<ConversationQueueState>()
    store.api.mutateConversationQueue.mockReturnValueOnce(pending.promise)
    store.updateQueuedMessage('conv-a-q0', '新需求', FOCUS)
    const sent = store.pump(FOCUS)
    store.setQueuePaused(true, FOCUS)
    pending.resolve({ items: [], paused: false, pausedReason: null })
    await sent
    expect(store.api.pumpConversationQueue).not.toHaveBeenCalled()
    expect(store.readSlice(FOCUS).queuePaused).toBe(true)
  })

  it.each(['edit', 'remove'] as const)('插话 409 回落派发前也等待期间的 %s 确认', async (operation) => {
    const store = makeStore()
    store.queueIn(FOCUS, ['旧需求'])
    store.state.runningConversations = { [FOCUS]: true }
    const steer = deferred<void>()
    store.api.steer.mockImplementationOnce(async () => {
      await steer.promise
      throw new ApiError('本轮已结束', 409)
    })
    const sent = store.sendQueuedMessage('conv-a-q0', FOCUS)
    await vi.waitFor(() => expect(store.api.steer).toHaveBeenCalledTimes(1))
    const pending = deferred<ConversationQueueState>()
    store.api.mutateConversationQueue.mockReturnValueOnce(pending.promise)
    if (operation === 'edit') store.updateQueuedMessage('conv-a-q0', '新需求', FOCUS)
    else store.removeQueuedMessage('conv-a-q0', FOCUS)
    store.state.runningConversations = {}
    steer.resolve(undefined)
    await vi.waitFor(() => expect(store.api.mutateConversationQueue).toHaveBeenCalledTimes(1))
    expect(store.api.pumpConversationQueue).not.toHaveBeenCalled()
    pending.resolve({ items: [], paused: false, pausedReason: null })
    await sent
    expect(store.api.pumpConversationQueue).toHaveBeenCalledTimes(operation === 'edit' ? 1 : 0)
  })

  it.each(['reset', 'drop'] as const)('%s 后旧会话的待提交意图不能被重新发送', async (mode) => {
    const store = makeStore()
    store.queueIn(FOCUS, ['旧需求'])
    const pending = deferred<ConversationQueueState>()
    store.api.mutateConversationQueue.mockReturnValueOnce(pending.promise)
    store.updateQueuedMessage('conv-a-q0', '旧连接的修改', FOCUS)
    await vi.waitFor(() => expect(store.api.mutateConversationQueue).toHaveBeenCalledTimes(1))
    store.enqueueMessage('旧连接的新增', [], FOCUS)
    if (mode === 'reset') store.clearAllLocalState()
    else store.dropSlice(FOCUS)
    store.queueIn(FOCUS, ['新现场'])
    pending.resolve({ items: [], paused: false, pausedReason: null })
    await store.pump(FOCUS)
    expect(store.api.mutateConversationQueue).toHaveBeenCalledTimes(1)
    expect(store.readSlice(FOCUS).queuedMessages.map((item) => item.text)).toEqual(['新现场'])
  })
})

describe('队列 WS 回读与乐观操作', () => {
  it('旧快照回到途中新增 C / D，不能覆盖本地顺序或生成漏掉 C 的重排', async () => {
    const store = makeStore()
    store.queueIn(FOCUS, ['A', 'B'])
    const old = deferred<ConversationQueueState>()
    store.api.getConversationQueue.mockReturnValueOnce(old.promise)
    const refreshed = store.refreshConversationQueue(FOCUS)
    await vi.waitFor(() => expect(store.api.getConversationQueue).toHaveBeenCalledTimes(1))
    const pending = deferred<ConversationQueueState>()
    store.api.mutateConversationQueue.mockReturnValueOnce(pending.promise)
    store.enqueueMessage('C', [], FOCUS)
    old.resolve({ items: [
      { id: 'conv-a-q0', text: 'A', createdAt: 0 },
      { id: 'conv-a-q1', text: 'B', createdAt: 1 }
    ], paused: false, pausedReason: null })
    await Promise.resolve()
    await Promise.resolve()
    expect(store.readSlice(FOCUS).queuedMessages.map((item) => item.text)).toEqual(['A', 'B', 'C'])
    store.enqueueMessage('D', [], FOCUS)
    const expected = store.readSlice(FOCUS).queuedMessages
    store.api.getConversationQueue.mockResolvedValue({ items: expected, paused: false, pausedReason: null })
    pending.resolve({ items: [], paused: false, pausedReason: null })
    await refreshed
    expect(store.readSlice(FOCUS).queuedMessages.map((item) => item.text)).toEqual(['A', 'B', 'C', 'D'])
    const reorders = store.api.mutateConversationQueue.mock.calls.flatMap(([, operations]) => operations).filter((operation) => operation.type === 'reorder')
    expect(reorders.at(-1)).toEqual({ type: 'reorder', ids: expected.map((item) => item.id) })
  })

  it('入队时把当前会话的模型目标冻进队列项，切模型后入队的消息带新目标', () => {
    const store = makeStore()
    store.state.conversations = [
      { id: FOCUS, backend: 'builtin', workspaceId: 'ws-1', title: 'A', configId: 'cfg-new', modelId: 'model-new' }
    ]
    store.state.models = [{ id: 'cfg-new', models: [{ id: 'model-new' }] }]
    store.enqueueMessage('切模型后发', [], FOCUS)
    const item = store.readSlice(FOCUS).queuedMessages[0] as unknown as {
      target?: { backend: string; configId?: string; modelId?: string }
    }
    expect(item.target).toEqual({ backend: 'builtin', configId: 'cfg-new', modelId: 'model-new' })
  })

  it('提交失败时 WS 回读也不能抹掉本地缓存', async () => {
    const store = makeStore()
    store.queueIn(FOCUS, ['A'])
    store.api.mutateConversationQueue.mockRejectedValue(new Error('offline'))
    store.enqueueMessage('C', [], FOCUS)
    await store.refreshConversationQueue(FOCUS)
    expect(store.readSlice(FOCUS).queuedMessages.map((item) => item.text)).toEqual(['A', 'C'])
    expect(store.api.getConversationQueue).not.toHaveBeenCalled()
  })

  it('回读刚开始就新增消息，必须先等待修改确认再请求快照', async () => {
    const store = makeStore()
    store.queueIn(FOCUS, ['A'])
    const pending = deferred<ConversationQueueState>()
    store.api.mutateConversationQueue.mockReturnValueOnce(pending.promise)
    const refreshed = store.refreshConversationQueue(FOCUS)
    store.enqueueMessage('C', [], FOCUS)
    const items = store.readSlice(FOCUS).queuedMessages
    store.api.getConversationQueue.mockResolvedValue({ items, paused: false, pausedReason: null })
    await vi.waitFor(() => expect(store.api.mutateConversationQueue).toHaveBeenCalledTimes(1))
    expect(store.api.getConversationQueue).not.toHaveBeenCalled()
    pending.resolve({ items, paused: false, pausedReason: null })
    await refreshed
    expect(store.readSlice(FOCUS).queuedMessages).toEqual(items)
  })
})
