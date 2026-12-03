/** 防回归：空 ACP 会话的自动补拉不能与首条消息的恢复 / 发送流程竞争。 */
import { describe, expect, it } from 'vitest'
import { shouldAutoReloadEmptyConversation, type EmptyConversationReloadState } from './chat-surface-state'

const idleEmptyConversation: EmptyConversationReloadState = {
  conversationId: 'conv-new',
  activityRunning: false,
  total: 0,
  loading: false,
  reloading: false,
  streaming: false,
  replaying: false,
  deleting: false,
  hasError: false,
  preparingSend: false,
  autoReloadedFor: null,
}

describe('新会话空列表的自动补拉', () => {
  it('空闲且未发送过的旧会话仍可自动补拉一次', () => {
    expect(shouldAutoReloadEmptyConversation(idleEmptyConversation)).toBe(true)
  })

  it('ACP 首条消息准备或发送期间不自动重载列表', () => {
    expect(shouldAutoReloadEmptyConversation({
      ...idleEmptyConversation,
      preparingSend: true,
    })).toBe(false)
  })
})
