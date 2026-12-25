// 防回归：ctx.sessions 只做通用只读转发与参数清洗，不在服务层做聚合或吞掉非法时间窗。
import { describe, expect, it, vi } from 'vitest'
import { createAppContext } from '../context'
import { SessionsService, type SessionsHostBridge, type SessionMessageFact } from './sessions'

function makeBridge() {
  const bridge: SessionsHostBridge = {
    listWorkspaces: vi.fn(async () => [{ id: 'w1', name: 'W', path: '/w' }]),
    listConversations: vi.fn(async () => [{ id: 'c1' }]),
    getConversation: vi.fn(async (id: string) => ({ id, messages: [] })),
    listMessageFacts: vi.fn(async () => [{ id: 'm1', role: 'assistant' }] as SessionMessageFact[])
  }
  return bridge
}

describe('SessionsService', () => {
  it('四个只读方法委托给 bridge，返回 Promise 形状一致', async () => {
    const ctx = createAppContext('sessions')
    const bridge = makeBridge()
    const sessions = new SessionsService(ctx, bridge)
    await expect(sessions.listWorkspaces()).resolves.toEqual([{ id: 'w1', name: 'W', path: '/w' }])
    await expect(sessions.listConversations({ workspaceId: '  w1  ' })).resolves.toEqual([{ id: 'c1' }])
    expect(bridge.listConversations).toHaveBeenCalledWith({ workspaceId: 'w1' })
    await expect(sessions.getConversation(' c1 ')).resolves.toEqual({ id: 'c1', messages: [] })
    await expect(sessions.listMessageFacts({ since: 10, until: 20 })).resolves.toHaveLength(1)
    expect(bridge.listMessageFacts).toHaveBeenCalledWith({ since: 10, until: 20 })
  })

  it('非法会话 id、倒序时间窗直接拒绝且不触发读盘；conversationIds 去非字符串并限 5000 条', async () => {
    const ctx = createAppContext('sessions')
    const bridge = makeBridge()
    const sessions = new SessionsService(ctx, bridge)
    await expect(sessions.getConversation('   ')).rejects.toThrow(/id/)
    await expect(sessions.listMessageFacts({ since: 50, until: 49 })).rejects.toThrow(/上界不能小于下界/)
    expect(bridge.getConversation).not.toHaveBeenCalled()
    expect(bridge.listMessageFacts).not.toHaveBeenCalled()

    const ids = Array.from({ length: 6000 }, (_, i) => `c${i}`)
    await sessions.listMessageFacts({ conversationIds: [...ids, '', 42 as unknown as string] })
    expect(bridge.listMessageFacts).toHaveBeenCalledWith({ conversationIds: ids.slice(0, 5000) })
  })
})
