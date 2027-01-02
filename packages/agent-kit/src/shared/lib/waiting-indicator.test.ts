/**
 * waitingIndicatorSlot 的判据：本轮还没有任何 part → 就是在等模型（显示状态行）；
 * 尾段自己有「正在进行」的观感（正文在流 / 思考在闪 / 工具在跑）→ 只占位撑高度。
 * 防回归：正文停更后补回等待提示，继续出字或收尾时撤销。工具后的空白仍然跳过。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AgentMessagePart } from '@fizz/workspace/message-types'
import { scheduleTextPause, waitingIndicatorSlot } from './waiting-indicator'
import { applyEvent } from './parts'

const text = (value = '你好'): AgentMessagePart => ({ type: 'text', text: value })
const reasoning = (value = '想一想'): AgentMessagePart => ({ type: 'reasoning', text: value })
const toolOnce = (output?: string): AgentMessagePart => ({
  type: 'tool-call',
  toolCallId: 'call-1',
  toolName: 'read',
  input: {},
  ...(output === undefined ? {} : { output })
})

describe('正文输出间隙', () => {
  afterEach(() => { vi.useRealTimers() })

  it('正文停更后恢复提示，新正文到达时立刻撤掉上一帧的提示', () => {
    const parts = [reasoning(), text('我会先查一下。')]
    expect(waitingIndicatorSlot(parts, parts)).toBe('status')
    const next = applyEvent(parts, { type: 'text-delta', delta: '查到了。' })
    expect(waitingIndicatorSlot(next, parts)).toBe('placeholder')
    expect(waitingIndicatorSlot(applyEvent(parts, { type: 'reasoning-delta', delta: '继续' }), parts))
      .toBe('placeholder')
  })

  it('从最后一次出字重新计时，满一秒才提示', () => {
    vi.useFakeTimers()
    const onPause = vi.fn()
    const parts = [text()]
    const cancel = scheduleTextPause(parts, onPause)
    vi.advanceTimersByTime(800)
    cancel?.()
    const next = applyEvent(parts, { type: 'text-delta', delta: '！' })
    scheduleTextPause(next, onPause)
    vi.advanceTimersByTime(999)
    expect(onPause).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(onPause).toHaveBeenCalledExactlyOnceWith(next)
  })

  it('进入工具、思考、压缩或结束时取消计时，旧提示不会重新出现', () => {
    vi.useFakeTimers()
    const onPause = vi.fn()
    const parts = [text()]
    const cancel = scheduleTextPause(parts, onPause)
    cancel?.()
    const pending: AgentMessagePart[] = [toolOnce(), reasoning(), { type: 'compaction-summary', text: '' }]
    for (const part of pending) {
      const next = [...parts, part]
      expect(waitingIndicatorSlot(next, parts)).toBe('placeholder')
      expect(scheduleTextPause(next, onPause)).toBeUndefined()
    }
    vi.advanceTimersByTime(2000)
    expect(onPause).not.toHaveBeenCalled()
  })
})

describe('waitingIndicatorSlot', () => {
  it('本轮还没有任何 part：显示状态行', () => {
    expect(waitingIndicatorSlot([])).toBe('status')
  })

  it('尾段正文：不补状态行，只占位撑高度', () => {
    expect(waitingIndicatorSlot([text()])).toBe('placeholder')
  })

  it('尾段思考：思考条自己在闪，不补状态行', () => {
    expect(waitingIndicatorSlot([reasoning()])).toBe('placeholder')
  })

  it('尾段工具还没出结果：卡片是 Running，不补状态行', () => {
    expect(waitingIndicatorSlot([toolOnce()])).toBe('placeholder')
  })

  it('尾段工具已出结果：这一步落地了，显示状态行', () => {
    expect(waitingIndicatorSlot([toolOnce('done')])).toBe('status')
  })

  it.each([' ', '\n\n', ' \u200b', '\u200b\u200c\u200d\ufeff'])(
    '工具完成后收到不可见正文 %j：仍显示状态行',
    (blank) => {
      const parts = applyEvent([toolOnce('done')], { type: 'text-delta', delta: blank })
      expect(waitingIndicatorSlot(parts)).toBe('status')
    }
  )

  it('空白正文先到、工具结果后回填：收到结果后恢复状态行', () => {
    const pending = applyEvent([toolOnce()], { type: 'text-delta', delta: ' \u200b' })
    expect(waitingIndicatorSlot(pending)).toBe('placeholder')
    const settled = applyEvent(pending, {
      type: 'tool-result',
      toolCallId: 'call-1',
      toolName: 'read',
      output: 'done'
    })
    expect(waitingIndicatorSlot(settled)).toBe('status')
  })

  it('本轮只有不可见正文：仍显示初始等待状态', () => {
    expect(waitingIndicatorSlot([text(' '), text('\u200b')])).toBe('status')
  })

  it('空白后开始输出真实正文：撤掉底部状态行', () => {
    const blank = applyEvent([toolOnce('done')], { type: 'text-delta', delta: ' \u200b' })
    const visible = applyEvent(blank, { type: 'text-delta', delta: '处理好了' })
    expect(waitingIndicatorSlot(visible)).toBe('placeholder')
  })

  it('不可见正文不改变前一段的进行中状态', () => {
    const activeParts: AgentMessagePart[] = [
      reasoning(),
      toolOnce(),
      { type: 'tool-call', toolCallId: 'ask-1', toolName: 'ask', input: {} },
      { type: 'compaction-summary', text: '', before: 100 }
    ]
    for (const part of activeParts) {
      expect(waitingIndicatorSlot([part, text(' '), text('\u200b')])).toBe('placeholder')
    }
  })

  /**
   * 防回归（用户报的「压缩上下文的时候下面的正在思考不要显示」）：摘要块自己闪着
   * 「正在压缩上下文…」，下面再转一行「正在思考…」等于同时说两件事，而且不是真的在思考。
   * 首帧是空 delta（只带 before），所以「刚立出来还没出字」也要算进行中。
   */
  it('尾段压缩摘要进行中（含刚立出空块）：不补状态行，只占位', () => {
    expect(waitingIndicatorSlot([{ type: 'compaction-summary', text: '', before: 100 }])).toBe('placeholder')
    expect(waitingIndicatorSlot([{ type: 'compaction-summary', text: '半份摘要' }])).toBe('placeholder')
  })

  it('尾段压缩摘要已收尾：这一块落地了，显示状态行', () => {
    expect(waitingIndicatorSlot([{ type: 'compaction-summary', text: '摘要', after: 10 }])).toBe('status')
  })
})
