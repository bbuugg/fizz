/** 防回归：压缩流的失败提示要在历史刷新之后上报，不能随临时助手占位消息一起消失。 */
import type { ChatStreamFrame } from '@fizz/agent'
import { describe, expect, it, vi } from 'vitest'
import { createConversationManageActions } from './conversation-manage'
import type { ConvInternals } from '../internals/context'

describe('手动压缩错误提示', () => {
  it.each(['stream-error', 'request-error', 'success'] as const)('%s：失败在历史刷新后上报，成功不弹错误', async (result) => {
    const order: string[] = []
    const message = '压缩无法满足 token 预算；为避免丢失当前任务或不完整步骤，原上下文未改动。'
    let conversationSlice = { messages: [], streaming: false }
    const state = {
      runningConversations: {},
      getApi: () => ({
        streamCompact: vi.fn(async (
          _conversationId: string,
          _assistantMessageId: string | undefined,
          onFrame: (frame: ChatStreamFrame) => void
        ) => {
          if (result === 'request-error') throw new Error(message)
          if (result === 'stream-error') {
            onFrame({
              type: 'event',
              requestId: 'compact-1',
              event: { type: 'error', message }
            })
          }
        })
      }),
      reloadConversation: vi.fn(async () => {
        order.push('reload')
      }),
      setError: vi.fn(() => {
        order.push('error')
      })
    }
    const context = {
      get: () => state,
      set: vi.fn(),
      resolveConvId: () => 'conv-1',
      readSlice: () => conversationSlice,
      writeSlice: (_id: string, update: (slice: typeof conversationSlice) => typeof conversationSlice) => {
        conversationSlice = update(conversationSlice)
      }
    } as unknown as ConvInternals
    const actions = createConversationManageActions(context)

    await actions.compactConversation('conv-1')

    expect(conversationSlice.streaming).toBe(false)
    // 失败 / 中止后占位消息必须被摘掉：否则增量合并会把空占位一直留在消息列表最下面
    expect(conversationSlice.messages).toEqual([])
    if (result === 'success') {
      expect(order).toEqual(['reload'])
      expect(state.setError).not.toHaveBeenCalled()
    } else {
      expect(order).toEqual(['reload', 'error'])
      expect(state.setError).toHaveBeenCalledWith(message)
    }
  })
})

describe('手动压缩可停止', () => {
  it('压缩流拿到 AbortSignal；中止后不报错且清掉占位与 streaming', async () => {
    let conversationSlice: {
      messages: unknown[]
      streaming: boolean
      request?: { id: string; controller: AbortController; assistantId: string } | null
    } = { messages: [], streaming: false, request: null }
    let receivedSignal: AbortSignal | undefined
    const state = {
      runningConversations: {},
      getApi: () => ({
        streamCompact: vi.fn((
          _conversationId: string,
          _assistantMessageId: string | undefined,
          _onFrame: (frame: ChatStreamFrame) => void,
          signal?: AbortSignal
        ) => {
          receivedSignal = signal
          return new Promise<void>((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
          })
        })
      }),
      reloadConversation: vi.fn(async () => true),
      setError: vi.fn()
    }
    const context = {
      get: () => state,
      set: vi.fn(),
      resolveConvId: () => 'conv-1',
      readSlice: () => conversationSlice,
      writeSlice: (_id: string, update: (slice: typeof conversationSlice) => typeof conversationSlice) => {
        conversationSlice = update(conversationSlice)
      }
    } as unknown as ConvInternals
    const actions = createConversationManageActions(context)

    const pending = actions.compactConversation('conv-1')
    expect(conversationSlice.streaming).toBe(true)
    expect(conversationSlice.request?.assistantId).toBeTruthy()
    expect(receivedSignal).toBeInstanceOf(AbortSignal)
    conversationSlice.request!.controller.abort()
    await pending

    expect(conversationSlice.streaming).toBe(false)
    expect(conversationSlice.request).toBeNull()
    expect(state.reloadConversation).toHaveBeenCalledWith('conv-1')
    expect(state.setError).not.toHaveBeenCalled()
  })
})
