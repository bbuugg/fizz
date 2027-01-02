import { localSessionsByTab } from '../session-index'
/**
 * 回归：刷新恢复必须先补齐历史，再回放同一轮并续上直播。
 * 切会话时首批历史与落底信号必须同时发布，避免先闪出第一条消息。
 * 用受控 Promise 模拟历史、运行态与 SSE 的不同到达顺序，不起服务器、不启动 agent。
 * 同时防止 SSE 已收到 end、运行态广播仍在跑时，把已完成轮次误当远端新任务恢复。
 * 收尾时迟到的 HTTP 清单不能把 WS 已清掉的红点写回来。
 * 切换 Agent 时的首次提交必须等绑定确认后只发送一次，失败保留草稿。
 * 发送前的进程准备只影响发送钮，不能让消息列表进入骨架 / 顶部恢复提示。
 * 服务端队列开跑时，即使历史还是上一轮的快照，也必须从 start 帧补齐用户消息。
 * 新建 ACP 首次发送：进程准备完成、首条消息落地前不激活或绑定草稿，避免闪空态。
 */
import { describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { AgentApi } from '@fizz/agent-client/api'
import { ApiError } from '@fizz/agent-client/api'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import type { AgentConversation } from '@fizz/workspace/conversation-types'
import type { ChatRequest, ChatRunSummary, ChatStreamFrame } from '@fizz/agent'
import type { ConversationHistoryResult } from '@fizz/workspace'
import type { QueuedMessage } from '@fizz/workspace/message-types'
import type { AgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { createConversationSlice } from '../index'
import { activeTabKey, resetLayout } from '@fizz/agent-kit/shared/lib/panel-store'
import { conversationOfTab, openNewConversationTab, subscribeConversationDrafts } from '@fizz/agent-kit/features/chat/conversation-tabs'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

function message(id: string, role: AgentChatMessage['role'], text = id): AgentChatMessage {
  return { id, role, parts: [{ type: 'text', text }], createdAt: 1 }
}

const HISTORY = [message('u-old', 'user'), message('a-old', 'assistant'), message('u-now', 'user')]

function fixture(backend: 'builtin' | 'acp') {
  const id = `recovery-${backend}`
  const conversation: AgentConversation = {
    id, backend, configId: 'cfg', acpSessionId: 'session', workspaceId: 'ws',
    title: '恢复测试', createdAt: 1, updatedAt: 1,
    messages: backend === 'acp' ? [] : HISTORY
  }
  const run: ChatRunSummary = {
    requestId: `run-${id}`, conversationId: id, status: 'running', startedAt: 1,
    assistantMessageId: 'a-live'
  }
  const connection = deferred<void>()
  let emit!: (frame: ChatStreamFrame) => void
  const api = {
    getConversation: vi.fn(async () => conversation),
    activeRun: vi.fn(async (): Promise<{ run: ChatRunSummary | null }> => ({ run })),
    getAcpTranscript: vi.fn(async (): Promise<{ messages: AgentChatMessage[]; run: ChatRunSummary | null }> => ({ messages: HISTORY, run })),
    attachRun: vi.fn(async (_id: string, onFrame: (frame: ChatStreamFrame) => void) => {
      emit = onFrame
      onFrame({ type: 'start', requestId: run.requestId })
      onFrame({ type: 'event', requestId: run.requestId, event: { type: 'text-delta', delta: '已经生成' } })
      onFrame({ type: 'replay-end', requestId: run.requestId })
      await connection.promise
    }),
    getConversationQueue: vi.fn(async (): Promise<{ items: QueuedMessage[]; paused: boolean; pausedReason: 'failed' | null }> => ({
      items: [], paused: false, pausedReason: null
    })),
    mutateConversationQueue: vi.fn(async () => ({ items: [], paused: false, pausedReason: null })),
    pumpConversationQueue: vi.fn(async () => ({ started: false })),
    listAcpProcesses: vi.fn(async (): ReturnType<AgentApi['listAcpProcesses']> => ({ sessions: [{
      agentId: 'cfg', conversationId: id, sessionId: 'session',
      alive: true, running: false, pid: 1, idleMs: 0, uptimeMs: 1,
    }] })),
    listConversations: vi.fn(async () => [conversation]),
  }
  const store = createStore<AgentStore>((set, get, host) => ({
    ...createConversationSlice(set, get, host),
    conversations: [conversation], conversationsLoaded: true,
    activeConversationId: id,
    workspaces: [{ id: 'ws', name: 'workspace', path: '/workspace' }],
    models: [], acpAgents: [],
    getApi: () => api as unknown as AgentApi,
    setBusy: () => undefined, setError: vi.fn()
  }) as unknown as AgentStore)
  const read = () => store.getState().readSlice(id)
  const text = () => read().messages.find((m) => m.id === 'a-live')?.parts
  const finish = async () => {
    connection.resolve()
    await vi.waitFor(() => expect(read().streaming).toBe(false))
  }
  return { id, store, api, run, conversation, connection, read, text, finish,
    emit: (frame: ChatStreamFrame) => emit(frame) }
}

describe.each(['builtin', 'acp'] as const)('%s · 刷新恢复', (backend) => {
  it.each([true, false])('首次展示历史时同步处理落底，收尾不重复定位（resetScroll=%s）', async (resetScroll) => {
    const f = fixture(backend)
    f.api.activeRun.mockResolvedValue({ run: null })
    f.api.getAcpTranscript.mockResolvedValue({ messages: HISTORY, run: null })
    const before = f.read().scrollResetSeq
    const expected = before + Number(resetScroll)
    let firstVisible: number | undefined
    const unsubscribe = f.store.subscribe((state) => {
      const slice = state.slices[f.id]
      if (slice?.messages.length) firstVisible ??= slice.scrollResetSeq
    })
    try {
      await f.store.getState().loadConversation(f.id, resetScroll ? undefined : { resetScroll: false })
      expect(firstVisible).toBe(expected)
      expect(f.read().scrollResetSeq).toBe(expected)
    } finally {
      unsubscribe()
    }
  })

  it('队列开跑的 start 帧先补齐用户消息及附件，再承接回复，不依赖历史刷新', async () => {
    const f = fixture(backend)
    const previous = HISTORY.slice(0, 2)
    const userMessage: AgentChatMessage = {
      id: 'u-queued', role: 'user', createdAt: 2,
      parts: [
        { type: 'file', name: 'queue.png', mediaType: 'image/png', url: '/api/uploads/queue.png' },
        { type: 'text', text: '下一条排队消息' },
      ],
    }
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: previous }))
    f.store.setState({ activeConversationId: 'another-conversation' })
    f.api.getConversation.mockResolvedValue({ ...f.conversation, messages: backend === 'acp' ? [] : previous })
    f.api.getAcpTranscript.mockResolvedValue({ messages: previous, run: f.run })
    let atStart: AgentChatMessage[] | undefined
    const unsubscribe = f.store.subscribe((state) => {
      const messages = state.slices[f.id]?.messages
      if (!atStart && messages?.some((m) => m.id === userMessage.id)) atStart = messages
    })
    f.api.attachRun.mockImplementation(async (_id, onFrame) => {
      onFrame({ type: 'start', requestId: f.run.requestId, userMessage })
      onFrame({ type: 'event', requestId: f.run.requestId, event: { type: 'text-delta', delta: '队列回复' } })
      onFrame({ type: 'replay-end', requestId: f.run.requestId })
      await f.connection.promise
    })
    const pending = f.store.getState().loadConversation(f.id, { remoteRequestId: f.run.requestId })
    try {
      await vi.waitFor(() => expect(f.text()).toEqual([{ type: 'text', text: '队列回复' }]))
      expect(atStart?.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-queued', 'a-live'])
      expect(atStart?.at(-1)?.parts).toEqual([])
      expect(f.read().messages.find((m) => m.id === userMessage.id)).toEqual(userMessage)
      expect(f.store.getState().activeConversationId).toBe('another-conversation')

      // 重连 / 回放 start 时按消息 id 去重，不清掉已经生成的助手正文，也不再补落底信号。
      const seqBeforeReplay = f.read().scrollResetSeq
      f.store.getState().handleFrame(f.id, 'a-live', {
        type: 'start', requestId: f.run.requestId, userMessage,
      })
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-queued', 'a-live'])
      expect(f.text()).toEqual([{ type: 'text', text: '队列回复' }])
      expect(f.read().scrollResetSeq).toBe(seqBeforeReplay)
    } finally {
      unsubscribe()
      await f.finish()
      await pending
    }
  })

  /**
   * 防回归：队列消息由服务端自动发出时，这条用户消息是随 `start` 帧补进来的，本地没有
   * `runRound` 那次落底信号。不补 bump 的表现是「队列里那条自动发出去了，消息区没跟着
   * 滚到最新」。重放同一帧（消息已在）不能再 bump，否则重连会把正在翻历史的用户拽到底。
   */
  it('服务端代发轮次的 start 帧补一次落底信号，重放同一帧不再 bump', () => {
    const f = fixture(backend)
    const userMessage: AgentChatMessage = {
      id: 'u-queued', role: 'user', createdAt: 2,
      parts: [{ type: 'text', text: '排队消息' }],
    }
    f.store.getState().writeSlice(f.id, (s) => ({
      ...s,
      messages: [...HISTORY.slice(0, 2), message('a-live', 'assistant', '')],
    }))
    const before = f.read().scrollResetSeq
    f.store.getState().handleFrame(f.id, 'a-live', {
      type: 'start', requestId: f.run.requestId, userMessage,
    })
    expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-queued', 'a-live'])
    expect(f.read().scrollResetSeq).toBe(before + 1)

    f.store.getState().handleFrame(f.id, 'a-live', {
      type: 'start', requestId: f.run.requestId, userMessage,
    })
    expect(f.read().scrollResetSeq).toBe(before + 1)
  })

  /**
   * 防回归：会话进行中刷新页面，接回的回放不能「一帧一帧重演」。
   *
   * 回放从帧日志头部重建整轮。以前帧一到就落 store，长的一轮（几十个工具步骤）在屏幕上
   * 就是逐条往外冒、列表一路往下滚（用户反馈的「刷刷刷出现很多消息」）。现在回放帧攒到
   * `replay-end` 才在同一个同步块里一次落地：之前一帧都不写，之后现场直接是完整的。
   */
  it('回放帧攒到 replay-end 一次落地，不逐帧重演', async () => {
    const f = fixture(backend)
    let emit!: (frame: ChatStreamFrame) => void
    f.api.attachRun.mockImplementation(async (_id, onFrame) => {
      emit = onFrame
      onFrame({ type: 'start', requestId: f.run.requestId })
      onFrame({ type: 'event', requestId: f.run.requestId, event: { type: 'text-delta', delta: '第一段' } })
      onFrame({ type: 'event', requestId: f.run.requestId, event: { type: 'text-delta', delta: '第二段' } })
      await f.connection.promise
    })
    const pending = f.store.getState().loadConversation(f.id, { remoteRequestId: f.run.requestId })
    try {
      await vi.waitFor(() => expect(f.read().replaying).toBe(true))
      await vi.waitFor(() => expect(f.api.attachRun).toHaveBeenCalledTimes(1))
      // 回放还没放完：三帧都到了，一帧都不落
      expect(f.text()).toEqual([])

      // replay-end 一到，整批同步落地 —— 不用等任何异步，也不会先出现「只有第一段」
      emit({ type: 'replay-end', requestId: f.run.requestId })
      expect(f.text()).toEqual([{ type: 'text', text: '第一段第二段' }])
      expect(f.read().replaying).toBe(false)

      // 回放结束后的直播帧照常即到即落
      emit({ type: 'event', requestId: f.run.requestId, event: { type: 'text-delta', delta: '直播' } })
      await vi.waitFor(() =>
        expect(f.text()).toEqual([{ type: 'text', text: '第一段第二段直播' }])
      )
    } finally {
      await f.finish()
      await pending
    }
  })

  it('start 不重复插入乐观消息或历史消息，也不按相同正文误删不同提问', () => {
    const f = fixture(backend)
    const userMessage = message('u-queued', 'user', '相同的正文')
    const assistant = message('a-live', 'assistant', '已有回复')
    const previous = message('u-old', 'user', '相同的正文')
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: [previous, userMessage, assistant] }))
    const before = f.read().messages
    f.store.getState().handleFrame(f.id, assistant.id, {
      type: 'start', requestId: f.run.requestId, userMessage,
    })
    expect(f.read().messages).toBe(before)
    expect(f.read().messages).toEqual([previous, userMessage, assistant])
  })

  it('空现场恢复完整历史、已输出正文与后续增量，loading 不等生成结束', async () => {
    const f = fixture(backend)
    let restored = false
    const pending = f.store.getState().loadConversation(f.id).then(() => { restored = true })
    try {
      await vi.waitFor(() => expect(f.api.attachRun).toHaveBeenCalledTimes(1))
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-now', 'a-live'])
      await vi.waitFor(() => expect(f.text()).toEqual([{ type: 'text', text: '已经生成' }]))
      expect(f.read().loading).toBe(false)
      expect(restored).toBe(true)
      expect(f.read().streaming).toBe(true)

      f.emit({ type: 'event', requestId: f.run.requestId, event: { type: 'text-delta', delta: '，继续输出' } })
      await vi.waitFor(() => expect(f.text()).toEqual([{ type: 'text', text: '已经生成，继续输出' }]))
    } finally {
      await f.finish()
      await pending
    }
  })

  it('ACP 统一时间线从会话消息接口同步后不再重复拉 transcript', async () => {
    const f = fixture('acp')
    f.conversation.unifiedTimeline = true
    f.conversation.messages = HISTORY
    const pending = f.store.getState().loadConversation(f.id)
    try {
      await vi.waitFor(() => expect(f.api.attachRun).toHaveBeenCalledTimes(1))
      expect(f.api.getConversation).toHaveBeenCalledTimes(1)
      expect(f.api.getAcpTranscript).not.toHaveBeenCalled()
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-now', 'a-live'])
    } finally {
      await f.finish()
      await pending
    }
  })

  it('首次打开与远端运行通知并发时只恢复一次、只保留一条订阅', async () => {
    const f = fixture(backend)
    const gate = deferred<{ run: ChatRunSummary | null }>()
    f.api.activeRun.mockImplementation(() => gate.promise)
    const first = f.store.getState().loadConversation(f.id)
    const second = f.store.getState().loadConversation(f.id)
    gate.resolve({ run: f.run })
    try {
      await vi.waitFor(() => expect(f.api.attachRun).toHaveBeenCalledTimes(1))
      expect(f.api.getConversation).toHaveBeenCalledTimes(1)
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-now', 'a-live'])
    } finally {
      await f.finish()
      await Promise.all([first, second])
    }
  })

  it('续接轮次已收到 end 时，迟到的同轮运行广播不能触发历史恢复', async () => {
    const f = fixture(backend)
    await f.store.getState().loadConversation(f.id)
    f.emit({ type: 'end', requestId: f.run.requestId, finishReason: 'done' })
    await f.finish()
    f.api.activeRun.mockResolvedValue({ run: null })
    f.api.activeRun.mockClear()
    f.api.getConversation.mockClear()
    f.api.getAcpTranscript.mockClear()
    const before = f.read()

    const pending = f.store.getState().loadConversation(f.id, { remoteRequestId: f.run.requestId })
    const phase = f.read().recoveryPhase
    expect(await pending).toBe(true)
    expect(phase).toBeNull()
    expect(f.api.activeRun).not.toHaveBeenCalled()
    expect(f.api.getConversation).not.toHaveBeenCalled()
    expect(f.api.getAcpTranscript).not.toHaveBeenCalled()
    expect(f.read().messages).toBe(before.messages)
    expect(f.read().scrollResetSeq).toBe(before.scrollResetSeq)
  })

  it('已完成轮次的去重不能拦住新的远端 requestId', async () => {
    const f = fixture(backend)
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY.slice(0, 2) }))
    f.store.getState().handleFrame(f.id, 'a-old', {
      type: 'end', requestId: 'finished-run', finishReason: 'done',
    })
    const pending = f.store.getState().loadConversation(f.id, { remoteRequestId: f.run.requestId })
    try {
      await vi.waitFor(() => expect(f.api.attachRun).toHaveBeenCalledTimes(1))
      expect(f.api.activeRun).toHaveBeenCalledTimes(1)
      expect(f.read().streaming).toBe(true)
      expect(f.read().request?.id).toBe(f.run.requestId)
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-now', 'a-live'])
    } finally {
      await f.finish()
      await pending
    }
  })

  it('没有收到 end 的断流不能被误记为已结束，仍允许恢复同一轮', async () => {
    const f = fixture(backend)
    await f.store.getState().loadConversation(f.id)
    await f.finish()
    f.api.activeRun.mockClear()
    f.api.attachRun.mockClear()

    expect(await f.store.getState().loadConversation(f.id, { remoteRequestId: f.run.requestId })).toBe(true)
    expect(f.api.activeRun).toHaveBeenCalledTimes(1)
    expect(f.api.attachRun).toHaveBeenCalledTimes(1)
  })

  it('切走焦点不会取消这条会话的历史恢复或续流', async () => {
    const f = fixture(backend)
    f.store.setState({ activeConversationId: 'another-conversation' })
    const pending = f.store.getState().loadConversation(f.id)
    try {
      await vi.waitFor(() => expect(f.api.attachRun).toHaveBeenCalledTimes(1))
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-now', 'a-live'])
      expect(f.store.getState().activeConversationId).toBe('another-conversation')
    } finally {
      await f.finish()
      await pending
    }
  })

  it('已有直播时补拉历史不会擦掉占位或把同一批正文回放两遍', async () => {
    const f = fixture(backend)
    const attaching = f.store.getState().attachRun(f.id)
    await vi.waitFor(() => expect(f.text()).toEqual([{ type: 'text', text: '已经生成' }]))
    const restoring = f.store.getState().loadConversation(f.id)
    try {
      await vi.waitFor(() => expect(f.api.getConversation).toHaveBeenCalledTimes(1))
      await vi.waitFor(() => expect(f.read().loading).toBe(false))
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-now', 'a-live'])
      expect(f.text()).toEqual([{ type: 'text', text: '已经生成' }])
      expect(f.api.attachRun).toHaveBeenCalledTimes(1)
      f.emit({ type: 'event', requestId: f.run.requestId, event: { type: 'text-delta', delta: '尾巴' } })
      await vi.waitFor(() => expect(f.text()).toEqual([{ type: 'text', text: '已经生成尾巴' }]))
    } finally {
      await f.finish()
      await Promise.all([attaching, restoring])
    }
  })

  it('手动重载复用恢复流程，返回时历史就绪但生成仍在继续', async () => {
    const f = fixture(backend)
    let result: boolean | undefined
    const pending = f.store.getState().reloadConversation(f.id).then((ok) => { result = ok })
    try {
      await vi.waitFor(() => expect(f.api.attachRun).toHaveBeenCalledTimes(1))
      await vi.waitFor(() => expect(result).toBe(true))
      expect(f.read().loading).toBe(false)
      expect(f.read().streaming).toBe(true)
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-now', 'a-live'])
    } finally {
      await f.finish()
      await pending
    }
  })

  it('后台标签直接恢复时也要恢复这条会话的待发送队列', async () => {
    const f = fixture(backend)
    const queue = [{ id: 'q-remote', text: '下一条', createdAt: 2 }]
      f.api.getConversationQueue.mockResolvedValue({ items: queue, paused: false, pausedReason: null })
    const pending = f.store.getState().loadConversation(f.id)
    try {
      await vi.waitFor(() => expect(f.read().queuedMessages).toEqual(queue))
    } finally {
      await f.finish()
      await pending
    }
  })
})

describe('ACP · 历史来源与轮次边界', () => {
  it('去重迟到的运行广播不影响用户主动重新加载已完成的会话', async () => {
    const f = fixture('acp')
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY }))
    f.store.getState().handleFrame(f.id, 'a-old', {
      type: 'end', requestId: f.run.requestId, finishReason: 'done',
    })
    f.api.activeRun.mockResolvedValue({ run: null })
    f.api.getAcpTranscript.mockResolvedValue({ messages: HISTORY, run: null })

    expect(await f.store.getState().reloadConversation(f.id)).toBe(true)
    expect(f.api.getAcpTranscript).toHaveBeenCalledTimes(1)
    expect(f.read().messages).toEqual(HISTORY)
    expect(f.read().recoveryPhase).toBeNull()
  })

  it('运行中快照只有本轮提问时，不能把本地旧回复移到新提问后面', async () => {
    const f = fixture('acp')
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY }))
    f.api.getAcpTranscript.mockResolvedValue({ messages: [HISTORY[2]], run: f.run })
    const pending = f.store.getState().loadConversation(f.id)
    try {
      await vi.waitFor(() => expect(f.text()).toEqual([{ type: 'text', text: '已经生成' }]))
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-now', 'a-live'])
      expect(f.read().messages[1]).toEqual(HISTORY[1])
    } finally {
      await f.finish()
      await pending
    }
  })

  it('侧栏与错误重试并发共用恢复状态，显示实际阶段且不清空旧消息', async () => {
    const f = fixture('acp')
    f.api.activeRun.mockResolvedValue({ run: null })
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY }))
    const gate = deferred<{ messages: AgentChatMessage[]; run: ChatRunSummary | null }>()
    f.api.getAcpTranscript.mockImplementation(() => gate.promise)
    const first = f.store.getState().reloadAcpSession(f.id)
    const second = f.store.getState().reloadConversation(f.id)
    expect(first).toBe(second)
    expect(f.read().recoveryPhase).toBe('checking')
    await vi.waitFor(() => expect(f.api.getAcpTranscript).toHaveBeenCalledTimes(1))
    expect(f.read().recoveryPhase).toBe('restoring')
    expect(f.read().messages).toEqual(HISTORY)
    gate.resolve({ messages: HISTORY, run: null })
    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(f.read().recoveryPhase).toBeNull()
    expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-now'])
  })

  it('重新加载失败保留消息和具体原因，释放状态后可重试', async () => {
    const f = fixture('acp')
    f.api.activeRun.mockResolvedValue({ run: null })
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY }))
    f.api.getAcpTranscript.mockRejectedValueOnce(new Error('原会话历史加载失败：session missing'))
    expect(await f.store.getState().reloadConversation(f.id)).toBe(false)
    expect(f.read().messages).toEqual(HISTORY)
    expect(f.read().error).toBe('原会话历史加载失败：session missing')
    expect(f.read().recoveryPhase).toBeNull()
    f.api.getAcpTranscript.mockResolvedValue({ messages: HISTORY, run: null })
    expect(await f.store.getState().reloadConversation(f.id)).toBe(true)
    expect(f.read().error).toBeNull()
  })

  it('工作区不可用时明确失败而非误报加载成功，已有记录保留', async () => {
    const f = fixture('acp')
    f.api.activeRun.mockResolvedValue({ run: null })
    f.store.setState({ workspaces: [] })
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY }))
    expect(await f.store.getState().reloadConversation(f.id)).toBe(false)
    expect(f.read().messages).toEqual(HISTORY)
    expect(f.read().error).toContain('工作区')
    expect(f.api.getAcpTranscript).not.toHaveBeenCalled()
  })

  it('恢复期间切换很多标签不能淘汰恢复锁和原消息', async () => {
    const f = fixture('acp')
    f.api.activeRun.mockResolvedValue({ run: null })
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY, touchedAt: 0 }))
    const gate = deferred<{ messages: AgentChatMessage[]; run: ChatRunSummary | null }>()
    f.api.getAcpTranscript.mockImplementation(() => gate.promise)
    const pending = f.store.getState().reloadConversation(f.id)
    await vi.waitFor(() => expect(f.api.getAcpTranscript).toHaveBeenCalledTimes(1))
    try {
      for (let i = 0; i < 10; i++) {
        f.store.getState().writeSlice(`other-${i}`, (s) => ({ ...s, touchedAt: i + 1 }))
      }
      f.store.getState().pruneSlices('other-9')
      expect(f.store.getState().slices[f.id]?.messages).toEqual(HISTORY)
      expect(f.store.getState().slices[f.id]?.recoveryPhase).toBe('restoring')
    } finally {
      gate.resolve({ messages: HISTORY, run: null })
      await pending
    }
  })

  it('探测后恰好结束时采用空闲全量回放，不再拼入旧轮帧日志', async () => {
    const f = fixture('acp')
    const full = [message('u-replay-0', 'user'), message('a-replay-1', 'assistant', '最终回复')]
    f.api.getAcpTranscript.mockResolvedValue({ messages: full, run: null })
    let restored = false
    const pending = f.store.getState().loadConversation(f.id).then(() => { restored = true })
    try {
      await vi.waitFor(() => expect(restored).toBe(true))
      expect(f.read().messages).toEqual(full)
      expect(f.api.attachRun).not.toHaveBeenCalled()
      expect(f.read().loading).toBe(false)
    } finally {
      await f.finish()
      await pending
    }
  })

  it('本地有前几轮 user 消息也要补齐远端新一轮的提问', async () => {
    const f = fixture('acp')
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY.slice(0, 2) }))
    const pending = f.store.getState().loadConversation(f.id)
    try {
      await vi.waitFor(() => expect(f.api.attachRun).toHaveBeenCalledTimes(1))
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-now', 'a-live'])
    } finally {
      await f.finish()
      await pending
    }
  })

  it('运行态查询失败不冒充空闲并触发 session/load', async () => {
    const f = fixture('acp')
    f.api.activeRun.mockRejectedValue(new Error('offline'))
    await f.store.getState().loadConversation(f.id)
    expect(f.api.getAcpTranscript).not.toHaveBeenCalled()
    expect(f.read().loading).toBe(false)
    expect(f.read().error).toBeTruthy()
  })

  it('历史快照失败仍续上正在输出的轮次，保留可重试的历史错误', async () => {
    const f = fixture('acp')
    f.api.getAcpTranscript.mockRejectedValue(new Error('snapshot unavailable'))
    const pending = f.store.getState().loadConversation(f.id)
    try {
      await vi.waitFor(() => expect(f.api.attachRun).toHaveBeenCalledTimes(1))
      expect(f.read().error).toBe('snapshot unavailable')
      expect(f.read().loading).toBe(false)
      await vi.waitFor(() => expect(f.text()).toEqual([{ type: 'text', text: '已经生成' }]))
    } finally {
      await f.finish()
      await pending
    }
  })

  it('空闲回放期间本端开出新一轮时，旧回放不能清掉新消息', async () => {
    const f = fixture('acp')
    f.api.activeRun.mockResolvedValue({ run: null })
    const gate = deferred<{ messages: AgentChatMessage[]; run: ChatRunSummary | null }>()
    f.api.getAcpTranscript.mockImplementation(() => gate.promise)
    const pending = f.store.getState().loadConversation(f.id)
    await vi.waitFor(() => expect(f.api.getAcpTranscript).toHaveBeenCalledTimes(1))
    const fresh = [...HISTORY, message('u-new', 'user'), message('a-new', 'assistant', '新输出')]
    f.store.getState().writeSlice(f.id, (s) => ({
      ...s, messages: fresh, loadGen: s.loadGen + 1, streaming: true,
      request: { id: 'r-new', assistantId: 'a-new', controller: new AbortController() }
    }))
    f.store.getState().markRunning(f.id, true)
    gate.resolve({ messages: [message('u-replay-0', 'user')], run: null })
    await pending
    expect(f.read().messages).toEqual(fresh)
    expect(f.read().request?.id).toBe('r-new')
    expect(f.api.attachRun).not.toHaveBeenCalled()
  })

  /**
   * 防回归：回放与本地**已经是同一份**时不能整份重写。
   *
   * 回放的消息 id 是现编的（`u-replay-N` / `a-replay-N`）：内容一模一样，按整份替换写回去
   * 也会把每条消息的 id 换掉，React 会把整段历史当新节点重挂载（图片重走骨架、列表跳一下），
   * 观感就是「刚发完消息，一堆历史又出现了一遍」（用户报过）。本地已经覆盖回放就保留原对象。
   */
  it('回放与本地已对齐时保留本地消息对象，不按回放 id 重写', async () => {
    const f = fixture('acp')
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY }))
    const before = f.read().messages
    f.api.activeRun.mockResolvedValue({ run: null })
    f.api.getAcpTranscript.mockResolvedValue({
      messages: HISTORY.map((m) => ({ ...m, id: `replay-${m.id}` })),
      run: null,
    })

    await f.store.getState().loadConversation(f.id)

    expect(f.read().messages).toBe(before)
    expect(f.read().messages.map((m) => m.id)).toEqual(HISTORY.map((m) => m.id))
  })
})

/** 回归：进程被回收后的发送必须等历史恢复；准备失败不能清草稿、吃队列或混入上一轮。 */
describe('ACP · 发送前准备', () => {
  function sendingFixture() {
    const f = fixture('acp')
    f.api.activeRun.mockResolvedValue({ run: null })
    f.api.getAcpTranscript.mockResolvedValue({ messages: HISTORY.slice(0, 2), run: null })
    f.store.setState({ acpAgents: [{ id: 'cfg', name: 'test agent', command: 'mock-agent', args: [] }] })
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY.slice(0, 2) }))
    const stream = vi.fn(async (_input: ChatRequest, emit: (frame: ChatStreamFrame) => void) => {
      emit({ type: 'start', requestId: 'new-run' })
      emit({ type: 'event', requestId: 'new-run', event: { type: 'text-delta', delta: '新一轮回复' } })
      await f.connection.promise
      return 'new-run'
    })
    /** 目标写回（PATCH）：`runRound` 只在目标真的变了时才该调它，见下面的回归测试 */
    const targetWrites = vi.fn(async () => ({ ok: true }))
    Object.assign(f.api, {
      streamChat: stream,
      setConversationTarget: targetWrites,
    })
    const started = vi.fn()
    const send = () => f.store.getState().send('新提问', undefined, started, f.id)
    return { ...f, stream, started, send, targetWrites }
  }

  function switchingFixture() {
    const f = sendingFixture()
    const next = { backend: 'acp', configId: 'switched', modelId: 'new-model' } as const
    const binding = deferred<{ conversation: AgentConversation }>()
    const probe = deferred<Awaited<ReturnType<AgentApi['probeAcpCapabilities']>>>()
    const save = vi.fn(() => binding.promise)
    Object.assign(f.api, { setConversationTarget: save, probeAcpCapabilities: () => probe.promise })
    f.store.setState({ acpAgents: [
      ...f.store.getState().acpAgents, { id: next.configId, name: 'new agent', command: 'mock-agent', args: [] },
    ] })
    f.store.getState().setChatTarget(next, f.id)
    const confirm = () => binding.resolve({ conversation: {
      ...f.conversation, ...next, acpSessionId: undefined, unifiedTimeline: true, messages: HISTORY.slice(0, 2),
    } })
    return { ...f, next, binding, confirm, save }
  }

  it('切换 ACP 未回包时首次提交等待绑定，不等选项探测，也不重复发', async () => {
    const f = switchingFixture()
    const pending = f.send()
    expect(await f.send()).toBe(false)
    expect(f.started).not.toHaveBeenCalled()
    expect(f.stream).not.toHaveBeenCalled()
    f.store.setState({ activeConversationId: 'other' })
    f.confirm()
    f.connection.resolve()
    expect(await pending).toBe(true)
    expect(f.started).toHaveBeenCalledOnce()
    expect(f.stream).toHaveBeenCalledOnce()
    expect(f.stream.mock.calls[0][0]).toMatchObject({ ...f.next, conversationId: f.id, text: '新提问' })
    expect(f.save).toHaveBeenCalledOnce()
    expect(f.read().preparingSend).toBe(false)
  })

  it('切换 ACP 失败时保留等待发送的草稿，不向原 Agent 提交', async () => {
    const f = switchingFixture()
    const pending = f.send()
    f.binding.reject(new Error('切换失败'))
    expect(await pending).toBe(false)
    await vi.waitFor(() => expect(f.read().preparingSend).toBe(false))
    expect(f.store.getState().scopedSettingsOf(f.id).chatTarget?.configId).toBe('cfg')
    expect(f.started).not.toHaveBeenCalled()
    expect(f.stream).not.toHaveBeenCalled()
  })

  it('等待切换时删除会话，迟到的失败不能重建现场', async () => {
    const f = switchingFixture()
    const pending = f.send()
    f.store.getState().dropSlice(f.id)
    f.binding.reject(new Error('会话已删除'))
    expect(await pending).toBe(false)
    expect(f.store.getState().slices[f.id]).toBeUndefined()
    expect(f.stream).not.toHaveBeenCalled()
  })

  it('运行中预选新 Agent 只影响之后入队的消息，切回原 Agent 可撤销预选', () => {
    const f = sendingFixture()
    const next = { backend: 'acp', configId: 'new', modelId: 'm' } as const
    f.store.setState({ runningConversations: { [f.id]: true }, acpAgents: [
      ...f.store.getState().acpAgents, { id: 'new', name: 'new agent', command: 'mock-agent', args: [] },
    ] })
    const state = f.store.getState()
    state.enqueueMessage('第一条', [], f.id)
    state.setChatTarget(next, f.id)
    state.enqueueMessage('第二条', [], f.id)
    expect(f.read().queuedMessages.map((item) => item.target)).toEqual([{ backend: 'acp', configId: 'cfg' }, next])
    expect(f.store.getState().conversations[0]).toMatchObject({ configId: 'cfg', acpSessionId: 'session' })
    expect(f.read().preparingSend).toBe(false)
    state.setChatTarget({ backend: 'acp', configId: 'cfg' }, f.id)
    expect(f.read().nextAgentTarget).toBeUndefined()
    expect(f.targetWrites).not.toHaveBeenCalled()
  })

  it('预选的档位按消息冻结，前台发送取最新选择，不写入当前 Agent', async () => {
    const f = sendingFixture()
    const scope = { conversationId: f.id }
    f.store.setState({ runningConversations: { [f.id]: true }, acpAgents: [
      ...f.store.getState().acpAgents, { id: 'next', name: 'next', command: 'mock-agent', args: [] },
    ] })
    Object.assign(f.api, { probeAcpCapabilities: async () => ({ modes: null, options: [],
      thoughtLevel: { current: 'low', options: [{ value: 'high' }, { value: 'low' }] } }) })
    const state = f.store.getState()
    state.setChatTarget({ backend: 'acp', configId: 'next', modelId: 'm' }, f.id)
    await state.probeDraftAcp('next', 'm', scope)
    state.setDraftAcpThought('high', scope)
    state.enqueueMessage('排队', [], f.id)
    state.setDraftAcpThought('low', scope)
    expect(f.read().queuedMessages[0]).toMatchObject({ acpOverrides: { thoughtLevel: 'high' } })
    expect(f.store.getState().localSessions).toEqual({})
    f.connection.resolve()
    f.store.setState({ runningConversations: {} })
    await f.send()
    expect(f.stream.mock.calls[0][0]).toMatchObject({ configId: 'next', acpOverrides: { thoughtLevel: 'low' } })
    expect(f.targetWrites).not.toHaveBeenCalled()
  })

  it('预选跨 Agent 后等本轮结束再发，启动时携带目标，不恢复旧进程或并发 PATCH', async () => {
    const f = sendingFixture()
    const next = { backend: 'acp', configId: 'new', modelId: 'm' } as const
    f.store.setState({ runningConversations: { [f.id]: true }, acpAgents: [
      ...f.store.getState().acpAgents, { id: 'new', name: 'new agent', command: 'mock-agent', args: [] },
    ] })
    f.store.getState().setChatTarget(next, f.id)
    f.store.setState({ runningConversations: {} })
    f.stream.mockImplementationOnce(async (_input, emit) => {
      emit({ type: 'start', requestId: 'run', userMessage: { ...message('new-user', 'user'), agentTarget: next } })
      return 'run'
    })
    await f.send()
    expect(f.stream.mock.calls[0][0]).toMatchObject(next)
    expect(f.read().nextAgentTarget).toBeUndefined()
    expect(f.api.listAcpProcesses).not.toHaveBeenCalled()
    expect(f.targetWrites).not.toHaveBeenCalled()
  })

  it('已读推送先于收尾清单返回时，旧清单不能恢复红点', async () => {
    const f = sendingFixture()
    const list = deferred<AgentConversation[]>()
    f.api.listConversations.mockReturnValueOnce(list.promise)
    f.connection.resolve()
    const sending = f.store.getState().runRound('新提问', undefined, undefined, f.id)
    await vi.waitFor(() => expect(f.api.listConversations).toHaveBeenCalledOnce())
    const unread = { ...f.conversation, unseen: true, unseenRunId: 'new-run' }
    f.store.setState({ conversations: [{ ...unread, messageCount: 4 }] })
    const seen = { ...f.conversation, messageCount: 4, title: '最新标题' }
    f.store.setState({ conversations: [seen] })
    list.resolve([unread])
    await sending
    expect(f.store.getState().conversations[0].unseen).toBeUndefined()
    expect(f.store.getState().conversations[0].title).toBe('最新标题')
  })

  it('没有明确来源的首发不能使用全局配置偷偷建会话', async () => {
    const f = sendingFixture()
    const createConversation = vi.fn(async () => null)
    Object.assign(f.api, { createConversation })
    f.store.setState({ activeConversationId: null, activeWorkspaceId: 'ws', conversations: [], slices: {} })
    expect(await f.store.getState().send('首条提问', undefined, f.started, null)).toBe(false)
    expect(createConversation).not.toHaveBeenCalled()
  })

  it('草稿首次发送在创建 / 检测期间只转发送钮，激活标签也不能触发恢复历史', async () => {
    const f = sendingFixture()
    const created = deferred<AgentConversation>()
    const check = deferred<Awaited<ReturnType<typeof f.api.listAcpProcesses>>>()
    const alive = await f.api.listAcpProcesses()
    Object.assign(f.api, { createConversation: vi.fn(() => created.promise) })
    f.api.listAcpProcesses.mockImplementation(() => check.promise)
    f.store.setState({ activeConversationId: null, activeWorkspaceId: 'ws', conversations: [], slices: {} })
    const visibleStates: Array<{ loading: boolean; phase: string | null; count: number }> = []
    let activated = false
    const unsubscribe = f.store.subscribe((state) => {
      if (state.activeConversationId !== f.id) return
      const slice = state.slices[f.id]
      visibleStates.push({ loading: slice?.loading ?? true, phase: slice?.recoveryPhase ?? null, count: slice?.messages.length ?? 0 })
      if (!activated) {
        activated = true
        state.openConversation(f.id)
      }
    })
    const source = openNewConversationTab()
    f.store.getState().createConversationDraft(source)
    f.store.getState().setChatTarget({ backend: 'acp', configId: 'cfg' }, null, source)
    const pending = f.store.getState().send('首条提问', undefined, f.started, null, source)
    try {
      expect(localSessionsByTab(f.store.getState())[source].persistence).toBe('creating')
      expect(f.store.getState().activeConversationId).toBeNull()
      expect(f.started).not.toHaveBeenCalled()
      created.resolve(f.conversation)
      await vi.waitFor(() => expect(f.read().preparingSend).toBe(true))
      expect(f.read().messages).toEqual([])
      expect(f.read().loading).toBe(false)
      expect(f.read().recoveryPhase).toBeNull()
      expect(f.stream).not.toHaveBeenCalled()
      expect(f.store.getState().activeConversationId).toBeNull()
      expect(localSessionsByTab(f.store.getState())[source].persistence).toBe('persisted')
      check.resolve(alive)
      await vi.waitFor(() => expect(f.stream).toHaveBeenCalledOnce())
      expect(f.started).toHaveBeenCalledOnce()
      expect(f.api.activeRun).not.toHaveBeenCalled()
      expect(f.api.getAcpTranscript).not.toHaveBeenCalled()
      expect(visibleStates.length).toBeGreaterThan(0)
      expect(visibleStates.every((state) => !state.loading && state.phase === null && state.count >= 2)).toBe(true)
      expect(conversationOfTab(source)).toBe(f.id)
    } finally {
      resetLayout([])
      unsubscribe()
      created.resolve(f.conversation)
      check.resolve(alive)
      f.connection.resolve()
      await pending
    }
  })

  it.each([false, true])('首条消息就绪后才绑定原草稿；准备期间切走=%s 不抢焦点', async (switchAway) => {
    const f = sendingFixture()
    const check = deferred<Awaited<ReturnType<typeof f.api.listAcpProcesses>>>()
    const alive = await f.api.listAcpProcesses()
    const createConversation = vi.fn(async () => f.conversation)
    Object.assign(f.api, { createConversation })
    f.api.listAcpProcesses.mockImplementation(() => check.promise)
    f.store.setState({ activeConversationId: null, activeWorkspaceId: 'ws', conversations: [], slices: {} })
    const source = openNewConversationTab()
    f.store.getState().createConversationDraft(source)
    f.store.getState().setChatTarget({ backend: 'acp', configId: 'cfg' }, null, source)
    const boundMessages: AgentChatMessage[][] = []
    const unsubscribe = subscribeConversationDrafts((event) => {
      if (event.type !== 'drop' || event.tabKey !== source) return
      boundMessages.push(f.read().messages)
      f.store.getState().dropConversationDraft(source)
    })
    const pending = f.store.getState().send('首条提问', undefined, f.started, null, source)
    try {
      await vi.waitFor(() => expect(f.read().preparingSend).toBe(true))
      expect(conversationOfTab(source)).toBeNull()
      expect(f.store.getState().activeConversationId).toBeNull()
      expect(f.started).not.toHaveBeenCalled()
      expect(localSessionsByTab(f.store.getState())[source]?.persistence).toBe('persisted')
      expect(await f.store.getState().send('重复点击', undefined, undefined, null, source)).toBe(false)
      expect(createConversation).toHaveBeenCalledOnce()
      const other = switchAway ? openNewConversationTab() : source
      check.resolve(alive)
      await vi.waitFor(() => expect(f.stream).toHaveBeenCalledOnce())
      expect(conversationOfTab(source)).toBe(f.id)
      expect(activeTabKey()).toBe(other)
      expect(f.store.getState().activeConversationId).toBe(switchAway ? null : f.id)
      expect(boundMessages).toHaveLength(1)
      expect(boundMessages[0].map((m) => m.role)).toEqual(['user', 'assistant'])
      expect(boundMessages[0][0].parts).toEqual([{ type: 'text', text: '首条提问' }])
      expect(f.started).toHaveBeenCalledOnce()
      expect(localSessionsByTab(f.store.getState())[source]).toBeUndefined()
    } finally {
      unsubscribe()
      check.resolve(alive)
      f.connection.resolve()
      await pending
      resetLayout([])
    }
  })

  it('首发检测失败仍绑定已保存会话，保留输入，重试只重新检测进程', async () => {
    const f = sendingFixture()
    const createConversation = vi.fn(async () => f.conversation)
    Object.assign(f.api, { createConversation })
    f.api.listAcpProcesses.mockRejectedValue(new Error('进程检测失败'))
    f.store.setState({ activeConversationId: null, activeWorkspaceId: 'ws', conversations: [], slices: {} })
    const source = openNewConversationTab()
    f.store.getState().createConversationDraft(source)
    f.store.getState().setChatTarget({ backend: 'acp', configId: 'cfg' }, null, source)
    try {
      expect(await f.store.getState().send('保留这条提问', undefined, f.started, null, source)).toBe(false)
      expect(conversationOfTab(source)).toBe(f.id)
      expect(f.store.getState().activeConversationId).toBe(f.id)
      expect(f.read().preparingSend).toBe(false)
      expect(f.read().error).toBe('进程检测失败')
      expect(f.started).not.toHaveBeenCalled()
      expect(f.stream).not.toHaveBeenCalled()
      expect(await f.store.getState().send('保留这条提问', undefined, f.started, conversationOfTab(source), source)).toBe(false)
      expect(createConversation).toHaveBeenCalledOnce()
      expect(f.api.listAcpProcesses).toHaveBeenCalledTimes(2)
    } finally {
      resetLayout([])
    }
  })

  it('本端发起的轮次结束后，旧运行广播也不能重新连接 Agent', async () => {
    const f = sendingFixture()
    f.stream.mockImplementation(async (_input, emit) => {
      emit({ type: 'start', requestId: 'new-run' })
      emit({ type: 'event', requestId: 'new-run', event: { type: 'text-delta', delta: '完整回复' } })
      await f.connection.promise
      emit({ type: 'end', requestId: 'new-run', finishReason: 'done' })
      return 'new-run'
    })
    const sending = f.send()
    try {
      await vi.waitFor(() => expect(f.stream).toHaveBeenCalledTimes(1))
      f.connection.resolve()
      expect(await sending).toBe(true)
      const before = f.read()

      const pending = f.store.getState().loadConversation(f.id, { remoteRequestId: 'new-run' })
      const phase = f.read().recoveryPhase
      expect(await pending).toBe(true)
      expect(phase).toBeNull()
      expect(f.api.activeRun).not.toHaveBeenCalled()
      expect(f.api.getAcpTranscript).not.toHaveBeenCalled()
      expect(f.read().messages).toBe(before.messages)
      expect(f.read().messages.at(-1)?.parts).toEqual([{ type: 'text', text: '完整回复' }])
    } finally {
      f.connection.resolve()
      await sending
    }
  })

  it('检测和恢复期间持续标为发送准备中；历史就绪后只新建本轮的两条消息', async () => {
    const f = sendingFixture()
    const check = deferred<Awaited<ReturnType<typeof f.api.listAcpProcesses>>>()
    const transcript = deferred<Awaited<ReturnType<typeof f.api.getAcpTranscript>>>()
    f.api.listAcpProcesses.mockImplementation(() => check.promise)
    f.api.getAcpTranscript.mockImplementation(() => transcript.promise)
    const pending = f.send()
    try {
      expect(f.read().preparingSend).toBe(true)
      expect(await f.send()).toBe(false)
      expect(f.stream).not.toHaveBeenCalled()
      expect(f.started).not.toHaveBeenCalled()
      expect(f.read().messages).toEqual(HISTORY.slice(0, 2))
      check.resolve({ sessions: [] })
      await vi.waitFor(() => expect(f.api.getAcpTranscript).toHaveBeenCalledTimes(1))
      expect(f.read().preparingSend).toBe(true)
      expect(f.read().loading).toBe(false)
      expect(f.read().recoveryPhase).toBeNull()
      expect(f.read().messages).toEqual(HISTORY.slice(0, 2))
      expect(f.stream).not.toHaveBeenCalled()
      transcript.resolve({ messages: HISTORY.slice(0, 2), run: null })
      await vi.waitFor(() => expect(f.stream).toHaveBeenCalledTimes(1))
      const input = f.stream.mock.calls[0][0]
      await vi.waitFor(() => expect(f.read().messages.at(-1)?.parts).toEqual([{ type: 'text', text: '新一轮回复' }]))
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', input.userMessageId, input.assistantMessageId])
      expect(f.read().messages[1]).toEqual(HISTORY[1])
      expect(f.read().preparingSend).toBe(false)
      expect(f.started).toHaveBeenCalledTimes(1)
    } finally {
      check.resolve({ sessions: [] })
      transcript.resolve({ messages: HISTORY.slice(0, 2), run: null })
      f.connection.resolve()
      await pending
    }
  })

  it('进程与绑定会话都就绪时复用它，不重启或回放历史', async () => {
    const f = sendingFixture()
    const pending = f.send()
    try {
      await vi.waitFor(() => expect(f.stream).toHaveBeenCalledTimes(1))
      expect(f.api.listAcpProcesses).toHaveBeenCalledTimes(1)
      expect(f.api.getAcpTranscript).not.toHaveBeenCalled()
      expect(f.read().preparingSend).toBe(false)
    } finally {
      f.connection.resolve()
      await pending
    }
  })

  /**
   * 防回归：目标没变时**不要再 PATCH 一遍**。
   *
   * ACP 那条 PATCH 会去 agent 上 `set_model`（要 load 一次原生会话），跟正在跑的这一轮抢同
   * 一条连接 —— 输入框旁那颗模式 pill 会一直转「正在读取这个外部 Agent 的模式…」，直到本轮
   * 结束才回来（用户报过）。本轮请求本身已经带着 backend / configId / modelId。
   */
  it('目标没变时发送不再重复写回会话目标', async () => {
    const f = sendingFixture()
    const pending = f.send()
    try {
      await vi.waitFor(() => expect(f.stream).toHaveBeenCalledTimes(1))
      expect(f.targetWrites).not.toHaveBeenCalled()
    } finally {
      f.connection.resolve()
      await pending
    }
  })

  /** 防回归：真实发送占位建立后，运行探测触发的分页同步不能把上一轮回复接到本轮后面。 */
  it('发送后并发恢复统一时间线，补回旧回复仍在本轮提问前且直播不被接管', async () => {
    const f = sendingFixture()
    f.conversation.unifiedTimeline = true
    f.store.getState().writeSlice(f.id, (s) => ({
      ...s, historyCursor: 'cursor-before', historyStart: 40, historyTotal: 42,
    }))
    const sending = f.send()
    try {
      await vi.waitFor(() => expect(f.stream).toHaveBeenCalledOnce())
      const input = f.stream.mock.calls[0][0]
      const user = f.read().messages.find((m) => m.id === input.userMessageId)!
      const page: ConversationHistoryResult = {
        ...f.conversation, messages: [message('a-old-tail', 'assistant'), user],
        historySync: { mode: 'append', cursor: 'cursor-after', start: 40, total: 44 },
      }
      f.api.getConversation.mockResolvedValueOnce(page)
      f.api.activeRun.mockResolvedValue({ run: {
        ...f.run, requestId: 'new-run', assistantMessageId: input.assistantMessageId,
      } })
      await f.store.getState().loadConversation(f.id, { remoteRequestId: 'new-run' })
      expect(f.read().messages.map((m) => m.id)).toEqual([
        'u-old', 'a-old', 'a-old-tail', input.userMessageId, input.assistantMessageId,
      ])
      await vi.waitFor(() => expect(f.read().messages.at(-1)?.parts).toEqual([{ type: 'text', text: '新一轮回复' }]))
      expect(f.api.getConversation).toHaveBeenCalledWith(f.id, 'cursor-before')
      expect(f.api.getAcpTranscript).not.toHaveBeenCalled()
      expect(f.api.attachRun).not.toHaveBeenCalled()
      expect(f.read().streaming).toBe(true)
    } finally {
      f.connection.resolve()
      await sending
    }
  })

  /** 防回归：发送后唤醒 / 补历史触发 reset，旧轮次同角色也不能覆盖新轮次，后续 SSE 必须继续写原消息。 */
  it('进程退出后发送，迟到的历史重置保留提问、回复身份和后续输出', async () => {
    const f = sendingFixture()
    f.conversation.unifiedTimeline = true
    f.api.listAcpProcesses.mockResolvedValue({ sessions: [] })
    f.api.getConversation.mockResolvedValue({ ...f.conversation, messages: HISTORY.slice(0, 2) })
    let emit!: (frame: ChatStreamFrame) => void
    f.stream.mockImplementation(async (_input, onFrame) => {
      emit = onFrame
      onFrame({ type: 'start', requestId: 'new-run' })
      onFrame({ type: 'event', requestId: 'new-run', event: { type: 'text-delta', delta: '本轮输出' } })
      await f.connection.promise
      return 'new-run'
    })
    const sending = f.send()
    try {
      await vi.waitFor(() => expect(f.stream).toHaveBeenCalledOnce())
      await vi.waitFor(() => expect(f.read().messages.at(-1)?.parts).toEqual([{ type: 'text', text: '本轮输出' }]))
      const input = f.stream.mock.calls[0][0]
      const history = [...HISTORY.slice(0, 2), message('u-missed', 'user'), message('a-missed', 'assistant')]
      const page: ConversationHistoryResult = {
        ...f.conversation, messages: history,
        historySync: { mode: 'reset', cursor: 'cursor-reset', start: 0, total: history.length },
      }
      f.api.getConversation.mockResolvedValueOnce(page)
      f.api.activeRun.mockResolvedValue({ run: { ...f.run, requestId: 'new-run', assistantMessageId: input.assistantMessageId } })
      await f.store.getState().loadConversation(f.id, { remoteRequestId: 'new-run' })
      expect(f.read().messages.map((m) => m.id)).toEqual([
        'u-old', 'a-old', 'u-missed', 'a-missed', input.userMessageId, input.assistantMessageId,
      ])
      emit({ type: 'event', requestId: 'new-run', event: { type: 'text-delta', delta: '，继续输出' } })
      await vi.waitFor(() => expect(f.read().messages.at(-1)?.parts).toEqual([{ type: 'text', text: '本轮输出，继续输出' }]))
      expect(f.read().messages.at(-2)?.parts).toEqual([{ type: 'text', text: '新提问' }])
      expect(f.read().messages[3]).toBe(history[3])
      expect(f.api.attachRun).not.toHaveBeenCalled()
    } finally {
      f.connection.resolve()
      await sending
    }
  })

  it.each(['进程已退出', '会话尚未就绪', '绑定会话不匹配'] as const)('%s 时先恢复再发送', async (reason) => {
    const f = sendingFixture()
    const { sessions } = await f.api.listAcpProcesses()
    f.api.listAcpProcesses.mockResolvedValue({ sessions: [{ ...sessions[0],
      alive: reason !== '进程已退出',
      sessionId: reason === '会话尚未就绪' ? null : reason === '绑定会话不匹配' ? 'other-session' : 'session',
    }] })
    f.connection.resolve()
    expect(await f.send()).toBe(true)
    expect(f.api.getAcpTranscript).toHaveBeenCalledTimes(1)
    expect(f.stream).toHaveBeenCalledTimes(1)
  })

  it.each(['检测', '恢复'] as const)('%s 失败保留旧记录和草稿，释放 loading 后可重新发送', async (stage) => {
    const f = sendingFixture()
    if (stage === '检测') f.api.listAcpProcesses.mockRejectedValueOnce(new Error('check failed'))
    else {
      f.api.listAcpProcesses.mockResolvedValue({ sessions: [] })
      f.api.getAcpTranscript.mockRejectedValueOnce(new Error('resume failed'))
    }
    f.connection.resolve()
    expect(await f.send()).toBe(false)
    expect(f.started).not.toHaveBeenCalled()
    expect(f.stream).not.toHaveBeenCalled()
    expect(f.read().messages).toEqual(HISTORY.slice(0, 2))
    expect(f.read().preparingSend).toBe(false)
    expect(f.read().error).toContain('failed')
    expect(await f.send()).toBe(true)
    expect(f.started).toHaveBeenCalledTimes(1)
  })

  it('已有恢复在途时先共用其结果，不在历史同步完成前发 prompt', async () => {
    const f = sendingFixture()
    const gate = deferred<Awaited<ReturnType<typeof f.api.getAcpTranscript>>>()
    f.api.getAcpTranscript.mockImplementation(() => gate.promise)
    const restoring = f.store.getState().reloadConversation(f.id)
    await vi.waitFor(() => expect(f.api.getAcpTranscript).toHaveBeenCalledTimes(1))
    const sending = f.send()
    try {
      expect(f.stream).not.toHaveBeenCalled()
      gate.resolve({ messages: HISTORY.slice(0, 2), run: null })
      await restoring
      await vi.waitFor(() => expect(f.stream).toHaveBeenCalledTimes(1))
      expect(f.api.getAcpTranscript).toHaveBeenCalledTimes(1)
    } finally {
      gate.resolve({ messages: HISTORY.slice(0, 2), run: null })
      f.connection.resolve()
      await Promise.all([restoring, sending])
    }
  })

  it('检测在途时才发起的重载也必须等完，不能拿旧的存活快照提前发送', async () => {
    const f = sendingFixture()
    const check = deferred<Awaited<ReturnType<typeof f.api.listAcpProcesses>>>()
    const transcript = deferred<Awaited<ReturnType<typeof f.api.getAcpTranscript>>>()
    const alive = await f.api.listAcpProcesses()
    f.api.listAcpProcesses.mockImplementation(() => check.promise)
    f.api.getAcpTranscript.mockImplementation(() => transcript.promise)
    const sending = f.send()
    const restoring = f.store.getState().reloadConversation(f.id)
    try {
      await vi.waitFor(() => expect(f.api.getAcpTranscript).toHaveBeenCalledTimes(1))
      check.resolve(alive)
      await Promise.resolve()
      await Promise.resolve()
      expect(f.stream).not.toHaveBeenCalled()
      expect(f.read().preparingSend).toBe(true)
      transcript.resolve({ messages: HISTORY.slice(0, 2), run: null })
      await restoring
      await vi.waitFor(() => expect(f.stream).toHaveBeenCalledTimes(1))
    } finally {
      check.resolve(alive)
      transcript.resolve({ messages: HISTORY.slice(0, 2), run: null })
      f.connection.resolve()
      await Promise.all([restoring, sending])
    }
  })

  it('恢复发现另一端正在生成时只续接该轮，保留本次草稿而不另发一轮', async () => {
    const f = sendingFixture()
    f.api.listAcpProcesses.mockResolvedValue({ sessions: [] })
    f.api.getAcpTranscript.mockResolvedValue({ messages: HISTORY, run: f.run })
    try {
      expect(await f.send()).toBe(false)
      expect(f.api.attachRun).toHaveBeenCalledTimes(1)
      expect(f.stream).not.toHaveBeenCalled()
      expect(f.started).not.toHaveBeenCalled()
      expect(f.read().preparingSend).toBe(false)
      expect(f.read().streaming).toBe(true)
    } finally {
      await f.finish()
    }
  })

  it('检测期间切换焦点和淘汰旧标签不会丢失本会话的准备锁', async () => {
    const f = sendingFixture()
    const check = deferred<Awaited<ReturnType<typeof f.api.listAcpProcesses>>>()
    f.api.listAcpProcesses.mockImplementation(() => check.promise)
    const sending = f.send()
    try {
      f.store.setState({ activeConversationId: 'another-conversation' })
      f.store.getState().writeSlice(f.id, (s) => ({ ...s, touchedAt: 0 }))
      for (let i = 0; i < 10; i++) {
        f.store.getState().writeSlice(`other-${i}`, (s) => ({ ...s, touchedAt: i + 1 }))
      }
      f.store.getState().pruneSlices('other-9')
      expect(f.store.getState().slices[f.id]?.preparingSend).toBe(true)
      check.resolve({ sessions: [] })
      await vi.waitFor(() => expect(f.stream).toHaveBeenCalledTimes(1))
      expect(f.stream.mock.calls[0][0].conversationId).toBe(f.id)
      expect(f.store.getState().activeConversationId).toBe('another-conversation')
    } finally {
      check.resolve({ sessions: [] })
      f.connection.resolve()
      await sending
    }
  })

  it('准备期间删除会话后，迟到的检测结果不能复活现场或发送消息', async () => {
    const f = sendingFixture()
    const check = deferred<Awaited<ReturnType<typeof f.api.listAcpProcesses>>>()
    f.api.listAcpProcesses.mockImplementation(() => check.promise)
    const sending = f.send()
    f.store.getState().dropSlice(f.id)
    check.resolve({ sessions: [] })
    f.connection.resolve()
    expect(await sending).toBe(false)
    expect(f.stream).not.toHaveBeenCalled()
    expect(f.store.getState().slices[f.id]).toBeUndefined()
  })

  it('客户端只委托服务端派发，队列项由服务端结果决定是否出队', async () => {
    const f = sendingFixture()
    f.connection.resolve()
    const queued = { id: 'q-preserve', text: '排队的提问', createdAt: 2 }
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, queuedMessages: [queued] }))
    f.store.getState().pump(f.id)
    await vi.waitFor(() => expect(f.api.pumpConversationQueue).toHaveBeenCalledWith(f.id, { force: undefined }))
    expect(f.read().queuedMessages).toEqual([queued])
    expect(f.stream).not.toHaveBeenCalled()
  })
})

describe('接流的唯一所有者', () => {
  it('本端 POST 断开后显式移交订阅，原占位复用且回放正文不重复', async () => {
    const f = fixture('acp')
    f.store.setState({ acpAgents: [{ id: 'cfg', name: 'test agent', command: 'mock-agent', args: [] }] })
    Object.assign(f.api, {
      setConversationTarget: vi.fn(async () => [f.conversation]),
      streamChat: vi.fn(async (_input: ChatRequest, emit: (frame: ChatStreamFrame) => void) => {
        emit({ type: 'start', requestId: f.run.requestId })
        emit({ type: 'event', requestId: f.run.requestId, event: { type: 'text-delta', delta: '已经生成' } })
        throw new Error('connection interrupted')
      })
    })
    const pending = f.store.getState().runRound('新的提问', undefined, undefined, f.id)
    try {
      await vi.waitFor(() => expect(f.api.attachRun).toHaveBeenCalledTimes(1))
      await vi.waitFor(() => {
        const assistant = f.read().messages.find((m) => m.id === f.read().request?.assistantId)
        expect(assistant?.parts).toEqual([{ type: 'text', text: '已经生成' }])
      })
      expect(f.read().messages.filter((m) => m.role === 'assistant')).toHaveLength(1)
    } finally {
      await f.finish()
      await pending
    }
  })

  it('探测在途时本端先开跑，返回后不能再挂第二条流', async () => {
    const f = fixture('acp')
    const gate = deferred<{ run: ChatRunSummary | null }>()
    f.api.activeRun.mockImplementation(() => gate.promise)
    const pending = f.store.getState().attachRun(f.id)
    f.store.getState().writeSlice(f.id, (s) => ({
      ...s, streaming: true, messages: [message('a-own', 'assistant', '本端直播')],
      request: { id: 'r-own', assistantId: 'a-own', controller: new AbortController() }
    }))
    gate.resolve({ run: f.run })
    try {
      await vi.waitFor(() => expect(f.api.activeRun).toHaveBeenCalledTimes(1))
      await Promise.resolve()
      expect(f.api.attachRun).not.toHaveBeenCalled()
      expect(f.read().messages).toEqual([message('a-own', 'assistant', '本端直播')])
    } finally {
      f.connection.resolve()
      await pending
    }
  })

  it('旧订阅的迟到帧和收场不能清掉已经接管的新一轮', async () => {
    const f = fixture('acp')
    const pending = f.store.getState().attachRun(f.id)
    await vi.waitFor(() => expect(f.text()).toEqual([{ type: 'text', text: '已经生成' }]))
    f.store.getState().writeSlice(f.id, (s) => ({
      ...s, messages: [message('a-new', 'assistant', '新一轮')],
      request: { id: 'r-new', assistantId: 'a-new', controller: new AbortController() }
    }))
    f.emit({ type: 'start', requestId: f.run.requestId })
    f.connection.resolve()
    await pending
    expect(f.read().request?.id).toBe('r-new')
    expect(f.read().streaming).toBe(true)
    expect(f.read().messages).toEqual([message('a-new', 'assistant', '新一轮')])
  })

  it('探测尚未返回时，带已知 requestId 的恢复也不能绕过去重闸门', async () => {
    const f = fixture('acp')
    const gate = deferred<{ run: ChatRunSummary | null }>()
    f.api.activeRun.mockImplementation(() => gate.promise)
    const first = f.store.getState().attachRun(f.id)
    const attach = f.store.getState().attachRun as (id: string, opts: { requestId: string; assistantId: string }) => Promise<boolean>
    const second = attach(f.id, { requestId: f.run.requestId, assistantId: 'a-live' })
    gate.resolve({ run: f.run })
    try {
      await vi.waitFor(() => expect(f.api.attachRun).toHaveBeenCalledTimes(1))
      await vi.waitFor(() => expect(f.text()).toEqual([{ type: 'text', text: '已经生成' }]))
      expect(f.read().messages.filter((m) => m.id === 'a-live')).toHaveLength(1)
    } finally {
      await f.finish()
      await Promise.all([first, second])
    }
  })
})

describe('历史响应的并发保护', () => {
  it('请求期间现场被删除时，晚到的历史不能把它重新建出来', async () => {
    const f = fixture('builtin')
    const gate = deferred<AgentConversation>()
    f.api.getConversation.mockImplementation(() => gate.promise)
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY }))
    const pending = f.store.getState().loadMessages(f.id)
    f.store.getState().dropSlice(f.id)
    gate.resolve(f.conversation)
    await pending
    expect(f.store.getState().slices[f.id]).toBeUndefined()
  })

  it('相同代次但直播已经开始时，晚到的历史仍不能覆盖本轮消息', async () => {
    const f = fixture('builtin')
    const attaching = f.store.getState().attachRun(f.id)
    await vi.waitFor(() => expect(f.text()).toEqual([{ type: 'text', text: '已经生成' }]))
    try {
      await f.store.getState().loadMessages(f.id)
      expect(f.read().messages.map((m) => m.id)).toEqual(['u-old', 'a-old', 'u-now', 'a-live'])
      expect(f.text()).toEqual([{ type: 'text', text: '已经生成' }])
    } finally {
      await f.finish()
      await attaching
    }
  })

  it('已完成回复的同 id 旧快照不能把直播正文倒退', async () => {
    const f = fixture('builtin')
    f.api.getConversation.mockResolvedValue({ ...f.conversation, messages: [...HISTORY, message('a-live', 'assistant', '过期正文')] })
    const attaching = f.store.getState().attachRun(f.id)
    await vi.waitFor(() => expect(f.text()).toEqual([{ type: 'text', text: '已经生成' }]))
    try {
      await f.store.getState().loadMessages(f.id)
      expect(f.text()).toEqual([{ type: 'text', text: '已经生成' }])
    } finally {
      await f.finish()
      await attaching
    }
  })

  it('较早发出的历史请求晚返回时不能覆盖较新的响应', async () => {
    const f = fixture('builtin')
    const old = deferred<AgentConversation>()
    f.api.getConversation.mockImplementationOnce(() => old.promise)
    const first = f.store.getState().loadMessages(f.id)
    await f.store.getState().loadMessages(f.id)
    old.resolve({ ...f.conversation, messages: [] })
    await first
    expect(f.read().messages).toEqual(HISTORY)
  })

  it('ACP 元信息接口的空 messages 不能清空已有 transcript', async () => {
    const f = fixture('acp')
    f.store.getState().writeSlice(f.id, (s) => ({ ...s, messages: HISTORY }))
    await f.store.getState().loadMessages(f.id)
    expect(f.read().messages).toEqual(HISTORY)
  })
})

/**
 * 回归：发送撞上服务端 409（这个会话已经有一条 run 在跑）时，用户写的内容不能被吃掉。
 *
 * 409 意味着这一轮**根本没有落盘**（`startTurn` 在抢会话启动位那一步就返回了）。以前的
 * 处置只看「服务端还有没有活跃 run」——有就当成断线交接：`attachRun` 接的是**别人那一轮**，
 * 本地那两条乐观消息在收尾拉权威历史时整条消失，用户看到的是「发出去了、又没了」。
 */
describe('发送撞上服务端 409', () => {
  function builtinFixture() {
    const f = fixture('builtin')
    // 让这条会话的模型目标「活着」（guardTarget 不允许拿悬空目标开跑）
    f.conversation.modelId = 'model-a'
    f.store.setState({
      models: [
        {
          id: 'cfg',
          name: 'Cfg',
          kind: 'openai',
          model: 'model-a',
          models: [{ id: 'model-a', name: 'A' }],
          hasApiKey: false,
          createdAt: 1,
          updatedAt: 1
        }
      ]
    })
    const stream = vi.fn(async () => {
      throw new ApiError('这个会话正在启动或回复中，请等待当前轮结束', 409)
    })
    Object.assign(f.api, {
      streamChat: stream,
      setConversationTarget: vi.fn(async () => ({ ok: true }))
    })
    const started = vi.fn()
    return { ...f, stream, started }
  }

  it('撤回乐观消息并转入待发送队列，界面跟着服务端复位', async () => {
    const f = builtinFixture()
    expect(await f.store.getState().send('撞上的一轮', undefined, f.started, f.id)).toBe(true)
    // 已经「发出去了」：草稿可以清（内容已经落在队列里，看得见）
    expect(f.started).toHaveBeenCalledOnce()
    // 乐观消息撤干净，列表回到发送前
    expect(f.read().messages.map((m) => m.id)).toEqual(HISTORY.map((m) => m.id))
    // 内容进了队列，而不是留在本地等刷新时消失
    expect(f.read().queuedMessages.map((m) => m.text)).toEqual(['撞上的一轮'])
    expect(f.read().streaming).toBe(false)
    expect(f.read().request).toBeNull()
    expect(f.store.getState().runningConversations[f.id]).toBeUndefined()
    // 队列要同步到服务端：这样那一轮自然收尾时服务端才会自动泵上去
    await vi.waitFor(() => expect(f.api.mutateConversationQueue).toHaveBeenCalled())
  })

  /**
   * 同一会话只能有一条本地直播：分屏下两个面板同帧提交时，第二份以前会先落一对乐观
   * 消息、再被服务端 409 拒掉。现在在写消息之前就让路 —— 直接入队，不发第二次 POST。
   */
  it('本地已经在直播这一轮时直接入队，不再发第二次请求', async () => {
    const f = builtinFixture()
    f.store.getState().writeSlice(f.id, (s) => ({
      ...s,
      streaming: true,
      request: { id: 'r-live', assistantId: 'a-live', controller: new AbortController() }
    }))

    expect(await f.store.getState().send('分屏里的第二份', undefined, f.started, f.id)).toBe(true)

    expect(f.stream).not.toHaveBeenCalled()
    expect(f.read().queuedMessages.map((m) => m.text)).toEqual(['分屏里的第二份'])
    expect(f.started).toHaveBeenCalledOnce()
  })
})
