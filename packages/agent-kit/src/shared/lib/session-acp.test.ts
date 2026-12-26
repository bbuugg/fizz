/** 防回归：同一个 ACP 配置入口在首发前后保持身份，运行中的下一轮选择不能污染当前进程。 */
import { describe, expect, it, vi } from 'vitest'
import type { SessionAcpSource as AgentApp } from './session-acp'
import { sessionAcp } from './session-acp'

function fixture() {
  const modes = { configId: 'mode', current: 'read', available: [{ id: 'read' }, { id: 'write' }] }
  const bound = { id: 'id', backend: 'acp', configId: 'a', modelId: 'm', acpModes: modes }
  const app = {
    sessionId: 'id', activeConversationId: null, conversations: [],
    chatTarget: { backend: 'acp', configId: 'a', modelId: 'm' },
    draftAcp: { agentId: 'a', modelId: 'm', modes, mode: 'write', optionValues: { flag: false } },
    setDraftAcpMode: vi.fn(), setDraftAcpThought: vi.fn(), setDraftAcpOption: vi.fn(),
    setAcpAgentMode: vi.fn(async () => ({ ok: true })), setAcpConfigOption: vi.fn(async () => ({ ok: true })),
    setAcpPermissionMode: vi.fn(), setDraftAcpPermissionMode: vi.fn(), probeDraftAcp: vi.fn(),
  }
  return { app: app as unknown as AgentApp, bound }
}

describe('sessionAcp', () => {
  it('同样的动作在绑定前记录选择，绑定后使用原 UUID 提交', async () => {
    const { app, bound } = fixture()
    const before = sessionAcp(app, 'a')
    expect(before.modeValue).toBe('write')
    await before.setMode('read')
    expect(app.setDraftAcpMode).toHaveBeenCalledWith('read')
    expect(app.setAcpAgentMode).not.toHaveBeenCalled()
    Object.assign(app, { activeConversationId: 'id', conversations: [bound], draftAcp: null })
    const after = sessionAcp(app, 'a')
    expect(after.key).toEqual(before.key)
    await after.setMode('write')
    expect(app.setAcpAgentMode).toHaveBeenCalledWith('a', 'id', 'write')
  })

  it('运行中选项只改下一轮，当前模式和权限仍能即时生效', async () => {
    const { app, bound } = fixture()
    Object.assign(app, { activeConversationId: 'id', conversations: [bound], streaming: true })
    const next = sessionAcp(app, 'a')
    await next.setOption('flag', false)
    expect(app.setDraftAcpOption).toHaveBeenCalledWith('flag', false)
    expect(app.setAcpConfigOption).not.toHaveBeenCalled()
    const live = sessionAcp(app)
    await live.setMode('write')
    live.setPermission('allow')
    expect(app.setAcpAgentMode).toHaveBeenCalledWith('a', 'id', 'write')
    expect(app.setAcpPermissionMode).toHaveBeenCalledWith('allow')
  })

  it('后台仍在运行时，即使没有流式增量，选择器也不能写入当前进程', async () => {
    const { app, bound } = fixture()
    Object.assign(app, { activeConversationId: 'id', conversations: [bound], runningConversations: { id: true }, draftAcp: null })
    const next = sessionAcp(app, 'a')
    expect(next.needsProbe).toBe(true)
    await next.probe?.()
    expect(app.probeDraftAcp).toHaveBeenCalledWith('a', 'm')
    expect(await next.setMode('write')).toEqual({ ok: false })
    expect(app.setAcpAgentMode).not.toHaveBeenCalled()
  })

  it('不匹配的模型不能读取或修改之前的选项', async () => {
    const { app } = fixture()
    app.chatTarget = { backend: 'acp', configId: 'a', modelId: 'other' }
    const state = sessionAcp(app, 'a')
    expect(state.values).toBeUndefined()
    expect(await state.setOption('flag', true)).toEqual({ ok: false })
    expect(app.setDraftAcpOption).not.toHaveBeenCalled()
  })

  it('绑定信息尚未到达时不当作新对话，不能继承权限或触发探测', () => {
    const { app } = fixture()
    Object.assign(app, { activeConversationId: 'id', draftAcp: null })
    const state = sessionAcp(app)
    expect(state.permission).toBeNull()
    expect(state.needsProbe).toBe(false)
    state.setPermission('allow')
    expect(app.setDraftAcpPermissionMode).not.toHaveBeenCalled()
  })
})
