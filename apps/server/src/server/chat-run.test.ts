/**
 * 帧日志压缩的等价性：相邻文本 delta 必须合并，合并后回放出的文本与合并前逐字一致。
 * 服务端队列启动的轮次必须在可回放的 start 帧里携带用户消息，不能只直播助手回复。
 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import type { ChatStreamFrame } from '@fizz/agent'
import type { ChatRun } from './chat-run'
import { subscribeTrace } from '@fizz/plugin'
import type { AgentTraceEvent } from '@fizz/plugin/agent-trace'
import { chatRuns } from './state'

vi.mock('./state', () => ({
  chatRuns: {
    runs: new Map(),
    activeByConversation: new Map(),
    startingByConversation: new Set(),
    doneResolves: new Map()
  }
}))

const { createRun, emit, attach, compactFrames, reserveConversationRunStart, releaseConversationRunStart, stopConversationRun } =
  await import('./chat-run')

function frame(event: ChatStreamFrame['event']): ChatStreamFrame {
  return { type: 'event', requestId: 'req-1', event }
}

describe('createRun · 用户消息同步', () => {
  it('首帧携带完整用户消息，后接入与重连都能在回复前回放它', () => {
    const userMessage: AgentChatMessage = {
      id: 'u-queued', role: 'user', createdAt: 123,
      parts: [
        { type: 'file', name: 'queue.png', mediaType: 'image/png', url: '/api/uploads/queue.png' },
        { type: 'text', text: '继续处理队列' },
      ],
    }
    const run = createRun({
      conversationId: 'conv-queued', workspaceId: 'ws', backend: 'builtin', userMessage,
    })
    const expected = { type: 'start', requestId: run.requestId, userMessage }
    try {
      expect(run.frames[0]).toEqual(expected)
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const subscriber = { push: vi.fn(), close: vi.fn() }
        const frames = attach(run, subscriber)
        expect(frames[0]).toEqual(expected)
        run.subscribers.delete(subscriber)
      }
    } finally {
      chatRuns.runs.delete(run.requestId)
      chatRuns.activeByConversation.delete(run.conversationId)
      chatRuns.doneResolves.delete(run.requestId)
    }
  })
})

/** 防回归：追踪不能记录隐藏推理、逐 token 输出或子智能体终端增量，也不能改变直播帧。 */
describe('chat-run trace', () => {
  it('主/子智能体只发布有界生命周期与完整工具事件，保持 SSE 内容原样', async () => {
    vi.useFakeTimers()
    const events: AgentTraceEvent[] = []
    const stop = subscribeTrace(batch => { events.push(...batch.events) }, 'detailed')
    const run = createRun({ conversationId: 'trace-conv', workspaceId: 'ws', backend: 'builtin' })
    try {
      emit(run, { ...frame({ type: 'reasoning-delta', delta: 'hidden-thought' }), requestId: run.requestId })
      emit(run, { ...frame({ type: 'subagent-event', toolCallId: 'parent', event: { type: 'tool-output-delta', toolCallId: 'child', stream: 'stdout', delta: 'streaming' } }), requestId: run.requestId })
      emit(run, { ...frame({ type: 'subagent-event', toolCallId: 'parent', event: { type: 'tool-call', toolCallId: 'child', toolName: 'read', input: { path: 'a.ts' } } }), requestId: run.requestId })
      await vi.advanceTimersByTimeAsync(100)
      expect(events.map(event => event.kind)).toEqual(['turn-start', 'subagent:tool-call'])
      expect(events[1]!.parentToolCallId).toBe('parent')
      expect(JSON.stringify(events)).not.toContain('hidden-thought')
      expect(JSON.stringify(events)).not.toContain('streaming')
      expect(run.frames).toHaveLength(4)
    } finally {
      stop(); vi.useRealTimers()
      chatRuns.runs.delete(run.requestId)
      chatRuns.activeByConversation.delete(run.conversationId)
      chatRuns.doneResolves.delete(run.requestId)
    }
  })
})

describe('compactFrames', () => {
  it('相邻文本 delta 合并，回放文本与合并前逐字一致', () => {
    const merged = compactFrames([
      frame({ type: 'text-delta', delta: '你' }),
      frame({ type: 'text-delta', delta: '好' }),
      frame({ type: 'text-delta', delta: '世界' })
    ])

    expect(merged).toEqual([frame({ type: 'text-delta', delta: '你好世界' })])
  })

  it('retains tool adapter identity while coalescing streamed tool input', () => {
    const merged = compactFrames([
      frame({
        type: 'tool-call-delta', toolCallId: 'call-1', toolName: 'read',
        toolAdapterId: 'acp:agent-1', toolAdapterProfile: 'open_code', inputTextDelta: '{"pa'
      }),
      frame({
        type: 'tool-call-delta', toolCallId: 'call-1', inputTextDelta: 'th":"a.ts"}'
      })
    ])

    expect(merged).toEqual([frame({
      type: 'tool-call-delta', toolCallId: 'call-1', toolName: 'read',
      toolAdapterId: 'acp:agent-1', toolAdapterProfile: 'open_code',
      inputTextDelta: '{"path":"a.ts"}'
    })])
  })

  it('does not coalesce tool input deltas with conflicting adapter identities', () => {
    const first = frame({
      type: 'tool-call-delta', toolCallId: 'call-1', toolAdapterId: 'builtin', inputTextDelta: '{'
    })
    const second = frame({
      type: 'tool-call-delta', toolCallId: 'call-1', toolAdapterId: 'acp:agent-1', inputTextDelta: '}'
    })
    expect(compactFrames([first, second])).toEqual([first, second])
  })
})

/**
 * 归档 / 删除会话前必须先停掉正在跑的这一轮：
 * 这条用例防的是「删完会话，agent 还在后台跑工具 / 占端口，收尾落盘又撞会话不存在」。
 */
describe('stopConversationRun', () => {
  it('abort 正在跑的 run 并等它收尾后才返回', async () => {
    const controller = new AbortController()
    let resolveDone!: () => void
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve
    })
    // 真实收尾里 chat-turn 挂的 abort 监听器会落盘并 finishRun；这里用同一条信号收尾
    controller.signal.addEventListener('abort', () => resolveDone())

    const run = {
      requestId: 'req-run',
      conversationId: 'conv-running',
      controller,
      commandStops: new Map(),
      commandDetaches: new Map(),
      frames: [],
      subscribers: new Set(),
      done
    } as unknown as ChatRun
    chatRuns.runs.set(run.requestId, run)
    chatRuns.activeByConversation.set(run.conversationId, run.requestId)

    await expect(stopConversationRun(run.conversationId)).resolves.toBe(true)
    expect(controller.signal.aborted).toBe(true)
    // 收尾不是这里负责：active 映射由 finishRun 清（这里保持原状，验证不越权）
    expect(chatRuns.activeByConversation.get(run.conversationId)).toBe(run.requestId)

    chatRuns.runs.delete(run.requestId)
    chatRuns.activeByConversation.delete(run.conversationId)
  })

  it('没有在跑的轮次时是 no-op', async () => {
    await expect(stopConversationRun('conv-idle')).resolves.toBe(false)
  })
})

describe('conversation run reservation', () => {
  it('同步拒绝重复启动，并在释放后允许下一轮', () => {
    expect(reserveConversationRunStart('conv-starting')).toBe(true)
    expect(reserveConversationRunStart('conv-starting')).toBe(false)
    releaseConversationRunStart('conv-starting')
    expect(reserveConversationRunStart('conv-starting')).toBe(true)
    releaseConversationRunStart('conv-starting')
  })

  it('已有活跃 run 时拒绝新启动', () => {
    const id = 'conv-active'
    chatRuns.activeByConversation.set(id, 'req-active')
    chatRuns.runs.set('req-active', { finishedAt: undefined } as ChatRun)

    expect(reserveConversationRunStart(id)).toBe(false)

    chatRuns.activeByConversation.delete(id)
    chatRuns.runs.delete('req-active')
  })
})
