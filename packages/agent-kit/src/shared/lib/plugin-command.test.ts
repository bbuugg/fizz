/** 防回归：插件首发不能拿创建前的 app 快照再次建会话；RPC 失败也不能删除已有现场。 */
import { describe, expect, it, vi } from 'vitest'
import type { SlashCommandContext } from './slash-commands'
import { runPluginCommand } from './plugin-command'

const command = { pluginId: 'tools', pluginName: 'Tools', name: 'ask', title: 'Ask', description: '', rpc: 'ask' }

function fixture() {
  const reveal = vi.fn(() => true)
  const app = {
    activeConversationId: null, activeWorkspace: { id: 'ws' }, chatTarget: { backend: 'builtin' },
    api: { pluginRpc: vi.fn(async () => ({ ok: true, data: { sendText: '继续' } })) },
    ensurePersisted: vi.fn(async () => ({ id: 'session-a', reveal })),
    newConversation: vi.fn(async () => 'session-a'), send: vi.fn(async () => false),
    sendToConversation: vi.fn(async () => true), deleteConversation: vi.fn(), setError: vi.fn(),
  }
  const ctx = { app, panelKey: 'chat:1', running: false } as unknown as SlashCommandContext
  return { ctx, app, reveal }
}

describe('插件命令使用已持久化的会话', () => {
  it('RPC 及后续消息都指向原会话，不使用创建前的发送回调', async () => {
    const { app, ctx, reveal } = fixture()
    expect(await runPluginCommand(ctx, '问题', command)).toBe(true)
    expect(app.ensurePersisted).toHaveBeenCalledOnce()
    expect(app.api.pluginRpc).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ conversationId: 'session-a' }) }))
    expect(reveal).toHaveBeenCalledOnce()
    expect(app.sendToConversation).toHaveBeenCalledWith('session-a', '继续')
    expect(app.send).not.toHaveBeenCalled()
  })

  it('RPC 失败时仍绑定已创建会话，不删除用户数据', async () => {
    const { app, ctx, reveal } = fixture()
    app.api.pluginRpc.mockRejectedValueOnce(new Error('offline'))
    expect(await runPluginCommand(ctx, '问题', command)).toBe(false)
    expect(reveal).toHaveBeenCalledOnce()
    expect(app.deleteConversation).not.toHaveBeenCalled()
    expect(app.setError).toHaveBeenCalledWith('offline')
  })

  it('等待 RPC 期间标签已关闭，不再代发', async () => {
    const { app, ctx, reveal } = fixture()
    reveal.mockReturnValue(false)
    expect(await runPluginCommand(ctx, '问题', command)).toBe(false)
    expect(app.sendToConversation).not.toHaveBeenCalled()
  })
})
