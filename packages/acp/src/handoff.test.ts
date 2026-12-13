/** 防回归：首次全量、返回时增量、锚点失效全量；大工具输出不挤爆交接提示。 */
import { describe, expect, it } from 'vitest'
import type { AgentChatMessage } from '@fizz/contracts/agent-api'
import { canRecreateSession, historySince, renderHandoff } from './handoff'

const history: AgentChatMessage[] = ['a', 'b', 'c'].map((id) => ({
  id, role: 'user', parts: [{ type: 'text', text: id }], createdAt: 0,
}))
describe('Agent handoff', () => {
  /** 只有明确失效的会话或缺少恢复方法才可重建，不能把登录/模型错误当成历史丢失。 */
  it.each([
    'session missing', 'session not found', 'unknown session', 'session expired',
    'session/load not supported', 'session/resume is not supported', 'Method not found',
  ])('明确的恢复失效允许重建：%s', (message) => {
    expect(canRecreateSession(new Error(message))).toBe(true)
  })
  it.each([
    'authentication method not supported', 'model not supported',
    'session is busy: selected model not supported',
    'session authentication token expired', 'connection lost', 'session in use',
  ])('非历史错误不得静默重建：%s', (message) => {
    expect(canRecreateSession(new Error(message))).toBe(false)
  })
  it('识别 RPC 方法缺失与包装异常，但不让通用外层错误覆盖具体原因', () => {
    expect(canRecreateSession({ code: -32601 })).toBe(true)
    expect(canRecreateSession(new Error('resume failed', { cause: new Error('session missing') }))).toBe(true)
    expect(canRecreateSession(new Error('session missing', { cause: new Error('authentication required') }))).toBe(false)
  })
  it('首次全量，返回时只交接未读消息，失效锚点回到全量', () => {
    expect(historySince(history)).toEqual(history)
    expect(historySince(history, 'b')).toEqual([history[2]])
    expect(historySince(history, 'c')).toEqual([])
    expect(historySince(history, 'deleted')).toEqual(history)
  })
  it('有预算、保留最新消息并明确提示截断，不注入思考过程', () => {
    const large: AgentChatMessage = { ...history[0], parts: [{ type: 'text', text: 'x'.repeat(10_000) }] }
    const result = renderHandoff([large, history[2]], 120)
    expect(result).toContain('预算限制')
    expect(result).toContain('[user / previous agent / c]')
    expect(result.length).toBeLessThan(500)
    expect(renderHandoff([])).toBe('')
  })
})
