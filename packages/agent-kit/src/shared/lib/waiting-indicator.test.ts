/**
 * waitingIndicatorSlot 的判据：本轮还没有任何 part → 就是在等模型（显示状态行）；
 * 尾段自己有「正在进行」的观感（正文在流 / 思考在闪 / 工具在跑）→ 只占位撑高度。
 * 防回归：工具之后的空格 / 零宽正文不渲染，不能把底部等待提示也遮掉。
 */
import { describe, expect, it } from 'vitest'
import type { AgentMessagePart } from '@fizz/contracts/types'
import { waitingIndicatorSlot } from './waiting-indicator'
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
