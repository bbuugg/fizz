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
  it('压缩动作只调用当前标签绑定的压缩入口，不把命令作为消息发送', async () => {
    const { ctx, app } = fixture()
    const compactConversation = vi.fn(async () => {})
    Object.assign(app, {
      activeConversationId: 'session-a', compactConversation,
      api: { pluginRpc: async () => ({ ok: true, data: { action: 'compactConversation', conversationId: 'other' } }) }
    })
    expect(await runPluginCommand(ctx, '', { ...command, createConversation: false })).toBe(true)
    expect(compactConversation).toHaveBeenCalledWith()
    expect(app.send).not.toHaveBeenCalled()
    expect(app.sendToConversation).not.toHaveBeenCalled()
  })

  it('草稿压缩不创建空会话', async () => {
    const { ctx, app } = fixture()
    Object.assign(app, { api: { pluginRpc: async () => ({ ok: true, data: { action: 'compactConversation' } }) } })
    expect(await runPluginCommand(ctx, '', { ...command, createConversation: false })).toBe(false)
    expect(app.ensurePersisted).not.toHaveBeenCalled()
    expect(app.setError).toHaveBeenCalledOnce()
  })

  it('RPC 及后续消息都指向原会话，不使用创建前的发送回调', async () => {
    const { app, ctx, reveal } = fixture()
    expect(await runPluginCommand(ctx, '问题', command)).toBe(true)
    expect(app.ensurePersisted).toHaveBeenCalledOnce()
    expect(app.api.pluginRpc).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ conversationId: 'session-a' }) }))
    expect(reveal).toHaveBeenCalledOnce()
    expect(app.sendToConversation).toHaveBeenCalledWith('session-a', '继续', expect.any(Function))
    expect(app.send).not.toHaveBeenCalled()
  })

  it('发送类命令在首轮真正开跑时就返回，不等整轮跑完', async () => {
    const { app, ctx } = fixture()
    let finishRound: (ok: boolean) => void = () => {}
    Object.assign(app, {
      sendToConversation: vi.fn((_id: string, _text: string, onStarted?: () => void) => {
        onStarted?.()
        return new Promise<boolean>((resolve) => { finishRound = resolve })
      })
    })
    await expect(runPluginCommand(ctx, '问题', command)).resolves.toBe(true)
    finishRound(true)
  })

  it('发送被拦住时命令返回失败并提示', async () => {
    const { app, ctx } = fixture()
    Object.assign(app, { sendToConversation: vi.fn(async () => false) })
    expect(await runPluginCommand(ctx, '问题', command)).toBe(false)
    expect(app.setError).toHaveBeenCalledWith('命令发送被拦住（没有可用会话），稍后再试')
  })

  it('压缩命令立即交还，不等摘要流跑完', async () => {
    const { ctx, app } = fixture()
    let finishCompact: () => void = () => {}
    const compactConversation = vi.fn(() => new Promise<void>((resolve) => { finishCompact = resolve }))
    Object.assign(app, {
      activeConversationId: 'session-a', compactConversation,
      api: { pluginRpc: async () => ({ ok: true, data: { action: 'compactConversation' } }) }
    })
    await expect(runPluginCommand(ctx, '', { ...command, createConversation: false })).resolves.toBe(true)
    expect(compactConversation).toHaveBeenCalledOnce()
    finishCompact()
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
