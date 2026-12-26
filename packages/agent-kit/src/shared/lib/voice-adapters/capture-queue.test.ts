/** 防回归：关麦不等于结束，连续说话不丢首句，取消后不接受迟到结果。 */
import { describe, expect, it, vi } from 'vitest'
import { createCaptureQueue, idleCapture } from './capture-queue'
import type { VoiceSessionCallbacks } from './types'

function setup() {
  const output = { onTranscript: vi.fn(), onError: vi.fn() }
  let state = idleCapture
  const queue = createCaptureQueue(next => { state = next }, output)
  const open = () => {
    let events!: VoiceSessionCallbacks
    const session = { stop: vi.fn(), cancel: vi.fn() }
    expect(queue.start(callbacks => {
      events = callbacks
      return session
    })).toBe(true)
    return { events, session }
  }
  return { queue, open, output, state: () => state }
}

describe('语音会话队列', () => {
  it('停止收音后保留半句，直到最终结果到达并结束', () => {
    const { queue, open, state, output } = setup()
    const { events, session } = open()
    expect(state().phase).toBe('starting')
    events.onListening?.()
    expect(state().phase).toBe('listening')
    expect(queue.start(vi.fn())).toBe(false)
    events.onInterim('半句')
    queue.stop()
    queue.stop()
    events.onListening?.()
    expect(session.stop).toHaveBeenCalledOnce()
    expect(state()).toMatchObject({ phase: 'processing', interim: '半句', pendingCount: 1 })
    expect(queue.busy()).toBe(true)
    events.onTranscript('完整句子')
    events.onEnd()
    expect(output.onTranscript).toHaveBeenCalledWith('完整句子')
    expect(state()).toMatchObject({ phase: 'success', interim: '' })
    expect(queue.busy()).toBe(false)
  })

  it('自动停麦后可继续，后一句先返回也按说话顺序插入', () => {
    const { open, output, state } = setup()
    const first = open()
    first.events.onProcessing?.()
    const second = open()
    second.events.onProcessing?.()
    second.events.onTranscript('乙')
    second.events.onEnd()
    expect(state().pendingCount).toBe(2)
    expect(first.session.cancel).not.toHaveBeenCalled()
    expect(output.onTranscript).not.toHaveBeenCalled()
    first.events.onTranscript('甲')
    first.events.onEnd()
    expect(output.onTranscript.mock.calls).toEqual([['甲'], ['乙']])
  })

  it('取消时丢弃所有未交付文本、错误和同步结束回调，不污染新一轮', () => {
    const { queue, open, output, state } = setup()
    const { events, session } = open()
    session.cancel.mockImplementation(events.onEnd)
    queue.stop()
    const second = open()
    second.events.onTranscript('不应写入')
    queue.cancel()
    expect(state()).toEqual(idleCapture)
    expect(second.session.cancel).toHaveBeenCalledOnce()
    open()
    events.onTranscript('迟到')
    events.onError('迟到')
    events.onEnd()
    expect(output.onTranscript).not.toHaveBeenCalled()
    expect(output.onError).not.toHaveBeenCalled()
    expect(state().phase).toBe('starting')
  })

  it('区分静音、听到声音但无结果、同步启动失败', () => {
    const { queue, open, state, output } = setup()
    open().events.onEnd()
    expect(state().phase).toBe('silent')
    const { events } = open()
    events.onSpeech?.()
    events.onEnd()
    expect(state().phase).toBe('empty')
    expect(queue.start(cb => {
      cb.onError('启动失败')
      cb.onEnd()
      return null
    })).toBe(false)
    expect(output.onError).toHaveBeenCalledOnce()
    expect(state().phase).toBe('error')
    expect(queue.busy()).toBe(false)
  })
})
