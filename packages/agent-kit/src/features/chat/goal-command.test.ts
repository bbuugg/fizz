/** 防回归：Goal 不静默提权，不在授权失败时吞草稿，已有会话按自身作用域启动。 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { SlashCommandContext } from '@fizz/agent-kit/shared/lib/slash-commands'
import { runGoalCommand } from './goal-command'

const tabs = vi.hoisted(() => ({ bind: vi.fn(), active: 'chat:other' }))
vi.mock('./conversation-tabs', () => ({ bindConversationTab: tabs.bind }))
vi.mock('@fizz/agent-kit/shared/lib/panel-store', () => ({ activeTabKey: () => tabs.active }))

function fixture() {
  const pluginRpc = vi.fn(async () => ({ ok: true }))
  const confirm = vi.fn(async () => true)
  const setError = vi.fn()
  const app = { api: { pluginRpc }, activeWorkspace: { id: 'w' }, activeConversationId: 'c', permissionMode: 'full', setError,
    openConversation: vi.fn(), newConversation: vi.fn() } as unknown as AgentApp
  const ctx: SlashCommandContext = { app, running: false, confirm }
  return { app, ctx, pluginRpc, confirm, setError }
}

describe('/goal entry', () => {
  it('requires full access without silently changing the permission mode', async () => {
    const f = fixture()
    f.app.permissionMode = 'confirm'
    expect(await runGoalCommand(f.ctx, 'goal')).toBe(false)
    expect(f.confirm).not.toHaveBeenCalled()
    expect(f.pluginRpc).not.toHaveBeenCalled()
    expect(f.setError).toHaveBeenCalledOnce()
  })
  it('keeps the draft on canceled authorization and RPC failure', async () => {
    const f = fixture()
    f.confirm.mockResolvedValueOnce(false)
    expect(await runGoalCommand(f.ctx, 'goal')).toBe(false)
    expect(f.pluginRpc).not.toHaveBeenCalled()
    f.pluginRpc.mockRejectedValueOnce(new Error('disabled'))
    expect(await runGoalCommand(f.ctx, 'goal')).toBe(false)
    expect(f.setError).toHaveBeenCalledWith('disabled')
  })
  it('starts in the view conversation and never refocuses an existing conversation', async () => {
    const f = fixture()
    expect(await runGoalCommand(f.ctx, 'goal')).toBe(true)
    expect(f.pluginRpc).toHaveBeenCalledWith(expect.objectContaining({ pluginId: 'goal', workspaceId: 'w',
      payload: expect.objectContaining({ conversationId: 'c', goal: 'goal', authorized: true }) }))
    expect(f.app.openConversation).not.toHaveBeenCalled()
    expect(f.app.newConversation).not.toHaveBeenCalled()
  })
  it('binds a successful draft to its original tab without stealing the new focus', async () => {
    const f = fixture()
    tabs.bind.mockClear()
    f.app.activeConversationId = null
    f.app.chatTarget = { backend: 'builtin', configId: 'm', modelId: 'model' }
    f.ctx.panelKey = 'chat:draft'
    vi.mocked(f.app.newConversation).mockResolvedValueOnce('new-c')
    expect(await runGoalCommand(f.ctx, 'goal')).toBe(true)
    expect(f.app.newConversation).toHaveBeenCalledWith('w', 'goal', f.app.chatTarget, undefined, 'chat:draft', { activate: false })
    expect(tabs.bind).toHaveBeenCalledWith('new-c', 'chat:draft')
    expect(f.app.openConversation).not.toHaveBeenCalled()
  })
  it('never binds a draft whose task failed to start', async () => {
    const f = fixture()
    tabs.bind.mockClear()
    f.app.activeConversationId = null
    f.app.chatTarget = { backend: 'builtin', configId: 'm', modelId: 'model' }
    f.ctx.panelKey = 'chat:draft'
    vi.mocked(f.app.newConversation).mockResolvedValueOnce('new-c')
    f.pluginRpc.mockRejectedValueOnce(new Error('disabled'))
    expect(await runGoalCommand(f.ctx, 'goal')).toBe(false)
    expect(tabs.bind).not.toHaveBeenCalled()
    expect(f.app.openConversation).not.toHaveBeenCalled()
  })
})
