/**
 * 防回归：待发送队列必须由服务端按序派发，多个触发不能重复发同一项，失败停链必须保留队列。
 * 队列轮次也必须提供助手消息 ID，供运行摘要、客户端占位和落盘复用，避免历史合并重复回复。
 */
import { describe, expect, it, vi } from 'vitest'
import type { ChatRequest } from '@fizz/agent'
import type { ConversationQueueState } from '@fizz/workspace'
import type { QueuedMessage } from '@fizz/workspace/message-types'
import { dispatchConversationQueue } from './conversation-queue-pump'

const CONVERSATION_ID = 'conversation-queue'

function harness(initial: ConversationQueueState) {
  let state = initial
  const dispatching = new Set<string>()
  const domain = {
    getConversationQueueState: vi.fn(() => state),
    markConversationQueueItemDispatched: vi.fn((_id: string, itemId: string) => {
      state = { ...state, items: state.items.filter((item) => item.id !== itemId), pausedReason: null }
    }),
    setConversationQueueFailure: vi.fn(() => {
      state = { ...state, pausedReason: 'failed' }
    })
  }
  const startTurn = vi.fn(async (_input: Pick<ChatRequest, 'conversationId' | 'text' | 'files' | 'assistantMessageId' | 'backend' | 'configId' | 'modelId' | 'acpOverrides' | 'reasoningEffort' | 'contextWindow'>): Promise<{ ok: true } | { ok: false; status: number; message: string }> => ({
    ok: true
  }))
  const onQueueChanged = vi.fn()
  const log = vi.fn()
  const deps = {
    domain,
    dispatching,
    isRunning: vi.fn(() => false),
    startTurn,
    onQueueChanged,
    log
  }
  return { get state() { return state }, domain, dispatching, startTurn, onQueueChanged, log, deps }
}

describe('服务端队列派发', () => {
  it('按队首启动并在接受后出队；并发 pump 不会重复派发', async () => {
    const first: QueuedMessage = {
      id: 'q-first', text: '先发', createdAt: 1,
      files: [{ name: 'note.txt', mediaType: 'text/plain', url: '/api/uploads/note.txt' }]
    }
    const second: QueuedMessage = { id: 'q-second', text: '后发', createdAt: 2 }
    const f = harness({ items: [first, second], paused: false, pausedReason: null })
    let resolveStart!: (result: { ok: true }) => void
    f.startTurn.mockImplementation(() => new Promise((resolve) => { resolveStart = resolve }))

    const firstPump = dispatchConversationQueue(CONVERSATION_ID, {}, f.deps)
    const concurrentPump = await dispatchConversationQueue(CONVERSATION_ID, {}, f.deps)
    expect(concurrentPump).toEqual({ started: false })
    expect(f.startTurn).toHaveBeenCalledTimes(1)
    expect(f.startTurn).toHaveBeenCalledWith({ conversationId: CONVERSATION_ID, text: first.text, files: first.files, assistantMessageId: expect.stringMatching(/^a-.+/) })

    f.deps.isRunning.mockReturnValue(true)
    resolveStart({ ok: true })
    await expect(firstPump).resolves.toEqual({ started: true })
    expect(f.domain.markConversationQueueItemDispatched).toHaveBeenCalledWith(CONVERSATION_ID, first.id)
    expect(f.state.items).toEqual([second])
    expect(f.onQueueChanged).toHaveBeenCalledWith(CONVERSATION_ID)
    expect(f.dispatching.has(CONVERSATION_ID)).toBe(false)
  })

  it('队首携带模型目标时显式透传给 startTurn，避免用会话落盘旧模型', async () => {
    const first: QueuedMessage = {
      id: 'q-target', text: '切模型后入队的消息', createdAt: 1,
      target: { backend: 'builtin', configId: 'cfg-new', modelId: 'model-new' }
    }
    const f = harness({ items: [first], paused: false, pausedReason: null })

    await expect(dispatchConversationQueue(CONVERSATION_ID, {}, f.deps)).resolves.toEqual({ started: true })
    expect(f.startTurn).toHaveBeenCalledWith({
      conversationId: CONVERSATION_ID,
      text: first.text,
      assistantMessageId: expect.stringMatching(/^a-.+/),
      backend: 'builtin',
      configId: 'cfg-new',
      modelId: 'model-new'
    })
  })

  it('派发预选外部 Agent 时保留模式、思考档和显式关闭的开关', async () => {
    const acpOverrides = { modeId: 'plan', thoughtLevel: 'high', configOptionValues: { multitask: false } }
    const target = { backend: 'acp', configId: 'new', modelId: 'm' } as const
    const f = harness({ items: [{ id: 'q', text: 'next', createdAt: 1, target, acpOverrides }], paused: false, pausedReason: null })
    await dispatchConversationQueue(CONVERSATION_ID, {}, f.deps)
    expect(f.startTurn.mock.calls[0][0]).toMatchObject({ ...target, acpOverrides })
  })

  it('队首没有模型目标时不传模型字段，保持落盘行为', async () => {
    const first: QueuedMessage = { id: 'q-no-target', text: '默认模型', createdAt: 1 }
    const f = harness({ items: [first], paused: false, pausedReason: null })

    await expect(dispatchConversationQueue(CONVERSATION_ID, {}, f.deps)).resolves.toEqual({ started: true })
    expect(f.startTurn).toHaveBeenCalledWith({
      conversationId: CONVERSATION_ID,
      text: first.text,
      assistantMessageId: expect.stringMatching(/^a-.+/)
    })
  })

  it('finish-triggered pump arriving before the dispatch lock releases is retried after a fast turn', async () => {
    const first: QueuedMessage = { id: 'q-fast-1', text: '第一条', createdAt: 1 }
    const second: QueuedMessage = { id: 'q-fast-2', text: '第二条', createdAt: 2 }
    const f = harness({ items: [first, second], paused: false, pausedReason: null })
    let resolveStart!: (result: { ok: true }) => void
    f.startTurn.mockImplementationOnce(() => new Promise((resolve) => { resolveStart = resolve }))

    const firstPump = dispatchConversationQueue(CONVERSATION_ID, {}, f.deps)
    await dispatchConversationQueue(CONVERSATION_ID, {}, f.deps)
    resolveStart({ ok: true })
    await expect(firstPump).resolves.toEqual({ started: true })
    await vi.waitFor(() => expect(f.startTurn).toHaveBeenCalledTimes(2))

    expect(f.startTurn).toHaveBeenLastCalledWith({ conversationId: CONVERSATION_ID, text: second.text, assistantMessageId: expect.any(String) })
    expect(f.startTurn.mock.calls[0]![0].assistantMessageId).not.toBe(f.startTurn.mock.calls[1]![0].assistantMessageId)
    expect(f.state.items).toEqual([])
  })

  it('失败时保留队列并写入失败暂停；下一条不会被自动烧掉', async () => {
    const item: QueuedMessage = { id: 'q-fail', text: '需要重试', createdAt: 1 }
    const f = harness({ items: [item], paused: false, pausedReason: null })
    f.startTurn.mockResolvedValue({ ok: false, status: 400, message: '模型配置不可用' })

    await expect(dispatchConversationQueue(CONVERSATION_ID, {}, f.deps)).resolves.toEqual({ started: false })
    expect(f.domain.markConversationQueueItemDispatched).not.toHaveBeenCalled()
    expect(f.domain.setConversationQueueFailure).toHaveBeenCalledWith(CONVERSATION_ID)
    expect(f.state).toEqual({ items: [item], paused: false, pausedReason: 'failed' })
    expect(f.onQueueChanged).toHaveBeenCalledWith(CONVERSATION_ID)
  })

  it('自动派发遵守暂停，显式发送可选择指定项并越过暂停', async () => {
    const first: QueuedMessage = { id: 'q-first', text: '第一条', createdAt: 1 }
    const second: QueuedMessage = { id: 'q-second', text: '手动选中', createdAt: 2 }
    const f = harness({ items: [first, second], paused: true, pausedReason: 'failed' })

    await expect(dispatchConversationQueue(CONVERSATION_ID, {}, f.deps)).resolves.toEqual({ started: false })
    expect(f.startTurn).not.toHaveBeenCalled()

    await expect(dispatchConversationQueue(CONVERSATION_ID, { id: second.id, force: true }, f.deps))
      .resolves.toEqual({ started: true })
    expect(f.startTurn).toHaveBeenCalledWith({ conversationId: CONVERSATION_ID, text: second.text, assistantMessageId: expect.any(String) })
    expect(f.domain.markConversationQueueItemDispatched).toHaveBeenCalledWith(CONVERSATION_ID, second.id)
  })

  it('另一轮正在启动时保留队首，避免和用户发送并发', async () => {
    const item: QueuedMessage = { id: 'q-active', text: '排队', createdAt: 1 }
    const f = harness({ items: [item], paused: false, pausedReason: null })
    f.deps.isRunning.mockReturnValue(true)

    await expect(dispatchConversationQueue(CONVERSATION_ID, {}, f.deps)).resolves.toEqual({ started: false })
    expect(f.startTurn).not.toHaveBeenCalled()
    expect(f.state.items).toEqual([item])
  })
})
