/** 防回归：ACP 准备期间不触发历史补拉，也不让发送钮收窄导致模型选择框跳动。 */
import { describe, expect, it } from 'vitest'
import { composerActionState, shouldAutoReloadEmptyConversation, type EmptyConversationReloadState } from './chat-surface-state'

describe('发送钮布局', () => {
  const draft = { hasContent: true, canEnqueue: true, streaming: false }

  it('有草稿时切换 ACP，保留下拉宽度并禁用操作', () => {
    expect(composerActionState(draft)).toMatchObject({ showChooser: true, primaryDisabled: false })
    expect(composerActionState({ ...draft, sending: true })).toMatchObject({
      showChooser: true, primaryDisabled: true, showStop: false,
    })
  })

  it('空草稿、无队列和流式期间仍是单按钮', () => {
    expect(composerActionState({ ...draft, sending: true, hasContent: false }).showChooser).toBe(false)
    expect(composerActionState({ ...draft, sending: true, canEnqueue: false }).showChooser).toBe(false)
    expect(composerActionState({ ...draft, streaming: true }).showChooser).toBe(false)
    expect(composerActionState({ ...draft, streaming: true, hasContent: false, sendDisabled: true }))
      .toMatchObject({ showChooser: false, showStop: true, primaryDisabled: false })
  })
})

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
