/**
 * waitingIndicatorSlot 的判据：本轮还没有任何 part → 就是在等模型（显示状态行）；
 * 尾段自己有「正在进行」的观感（正文在流 / 思考在闪 / 工具在跑）→ 只占位撑高度。
 */
import { describe, expect, it } from 'vitest'
import type { AgentMessagePart } from '@fizz/contracts/types'
import { waitingIndicatorSlot } from './waiting-indicator'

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
