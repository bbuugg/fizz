/** 防回归：OpenCode 上游连续失败时，不能把每次重新生成的长回答拼进同一条历史。 */
import { describe, expect, it } from 'vitest'
import { toAcpStreamEvent } from '@fizz/acp'
import type { AgentMessagePart } from '@fizz/workspace/message-types'
import { foldEventIntoParts } from './agent-parts'

const notice = (retry: unknown, extra = {}) => ({
  sessionUpdate: 'session_info_update', _meta: { 'opencode/retry': retry, ...extra },
})

describe('OpenCode ACP 重试', () => {
  it('连续十次重试只留下工具结果和最后一次输出，失败原因只取 message', () => {
    const tool = { type: 'tool-call' as const, toolCallId: 't', toolName: 'read', input: {}, output: 'ok' }
    const parts: AgentMessagePart[] = [{ type: 'text', text: '已调研' }, tool]
    for (let attempt = 2; attempt <= 11; attempt++) {
      foldEventIntoParts(parts, { type: 'reasoning-delta', delta: '思考' })
      foldEventIntoParts(parts, { type: 'text-delta', delta: '方案'.repeat(1000) })
      const events = toAcpStreamEvent(notice({ attempt, error: { message: 'Upstream request failed', response: { body: '私有内容' } } }))
      expect(events).toEqual([{ type: 'retry', attempt: attempt - 1, maxRetries: null, resume: true, message: 'Upstream request failed' }])
      for (const event of events) foldEventIntoParts(parts, event)
    }
    foldEventIntoParts(parts, { type: 'text-delta', delta: '最后一次' })
    // 错误事件只下发 SSE（前端弹 toast），不再折成 `⚠️ ` 文本 part 落盘
    foldEventIntoParts(parts, { type: 'error', message: '最终失败' })
    expect(parts).toEqual([{ type: 'text', text: '已调研' }, tool, { type: 'text', text: '最后一次' }])
  })

  it('清空通知、非法计数和子会话重试不能回滚主会话', () => {
    for (const retry of [null, {}, { attempt: 1 }, { attempt: 2.5 }, { attempt: '2' }]) {
      expect(toAcpStreamEvent(notice(retry))).toEqual([])
    }
    expect(toAcpStreamEvent(notice({ attempt: 2 }, { 'opencode/child-session': { id: 'child' } }))).toEqual([])
  })
})
