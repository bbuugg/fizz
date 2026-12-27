/** 回归：ACP 工具条不隐藏 MCP；发送准备要说明启动 / 恢复，不能只转圈或把恢复说成创建。 */
import { describe, expect, it } from 'vitest'
import type { AgentApp } from '../../shared/hooks/useAgentApp'
import { attachmentsSupported, composerSendingState, composerToolbarState, turnIsAcp } from './session-backend'

it('图片附件按新预选的 Agent 判断，运行中的插话仍依据当前绑定', () => {
  const app = {
    activeConversationId: 'c', conversations: [{ id: 'c', backend: 'builtin' }],
    chatTarget: { backend: 'acp', configId: 'text' }, acpAgents: [{ id: 'text', imageInput: false }],
  } as AgentApp
  expect(attachmentsSupported(app)).toBe(false)
  expect(turnIsAcp(app)).toBe(false)
})

describe('composerSendingState', () => {
  const draft: Parameters<typeof composerSendingState>[0] = {
    activeConversationId: null,
    conversations: [],
    chatTarget: { backend: 'acp' },
    preparingSend: false,
    canSendAfterSwitch: false,
    creatingConversation: false
  }

  it('只探测 ACP 能力时不冒充已提交消息', () => {
    expect(composerSendingState(draft)).toEqual({ sending: false })
  })

  it.each(['preparingSend', 'creatingConversation'] as const)('新 ACP 会话在 %s 期间说明正在启动并应用配置', (flag) => {
    expect(composerSendingState({ ...draft, [flag]: true })).toEqual({
      sending: true,
      sendingHint: '正在启动 ACP 会话并应用配置…'
    })
  })

  it('只在切换 Agent 时允许首次提交，提交后继续拦截重复点击', () => {
    const app = { ...draft, activeConversationId: 'c', preparingSend: true, canSendAfterSwitch: true }
    expect(composerSendingState(app).sending).toBe(false)
    expect(composerSendingState({ ...app, canSendAfterSwitch: false }).sending).toBe(true)
  })

  it('编辑重发会先删除历史，绑定未确认时仍禁止提交', () => {
    const app = { ...draft, activeConversationId: 'c', preparingSend: true, canSendAfterSwitch: true }
    expect(composerSendingState(app, true).sending).toBe(true)
  })

  it('已有 ACP 会话发送前检查 / 恢复不再显示创建会话', () => {
    expect(composerSendingState({
      ...draft,
      activeConversationId: 'acp-conv',
      conversations: [{ id: 'acp-conv', backend: 'acp' }],
      preparingSend: true
    } as AgentApp)).toEqual({ sending: true, sendingHint: '正在检查或恢复 ACP 会话…' })
  })

  it('其他草稿的创建状态不影响已有会话', () => {
    expect(composerSendingState({
      ...draft,
      activeConversationId: 'acp-conv',
      creatingConversation: true
    })).toEqual({ sending: false })
  })

  it('已有内置会话的提示不受草稿 ACP 目标影响', () => {
    expect(composerSendingState({
      ...draft,
      activeConversationId: 'builtin-conv',
      conversations: [{ id: 'builtin-conv', backend: 'builtin' }],
      preparingSend: true
    } as AgentApp)).toEqual({ sending: true, sendingHint: '正在准备发送…' })
  })

  it('新内置会话保留创建会话提示', () => {
    expect(composerSendingState({
      ...draft,
      chatTarget: { backend: 'builtin' },
      creatingConversation: true
    })).toEqual({ sending: true, sendingHint: '正在创建会话…' })
  })
})

describe('composerToolbarState', () => {
  it.each([null, 'conv-acp'])('ACP 会话也显示浏览器、协作与 MCP 开关（会话 %s）', (id) => {
    const app = {
      activeConversationId: id,
      conversations: [{ id: 'conv-acp', backend: 'acp' }],
      chatTarget: { backend: 'acp' },
      browserInstalled: true,
      mcpServers: [{ id: 'mcp-files' }],
      activeWorkspace: { id: 'ws', path: '/workspace' }
    } as AgentApp

    expect(composerToolbarState(app)).toEqual({
      browser: true,
      mcp: true,
      collaboration: true
    })
  })

  it('已有内置会话不受草稿 ACP 目标影响', () => {
    const app = {
      activeConversationId: 'conv-builtin',
      conversations: [{ id: 'conv-builtin', backend: 'builtin' }],
      chatTarget: { backend: 'acp' },
      browserInstalled: true,
      mcpServers: [{ id: 'mcp-files' }],
      activeWorkspace: { id: 'ws', path: '/workspace' }
    } as AgentApp

    expect(composerToolbarState(app)).toEqual({
      browser: true,
      mcp: true,
      collaboration: true
    })
  })

  it.each(['builtin', 'acp'] as const)('没装浏览器、没配 MCP 且非本地工作区时不占工具条高度（%s）', (backend) => {
    const app: Partial<AgentApp> = {
      activeConversationId: null,
      conversations: [],
      chatTarget: { backend },
      browserInstalled: false,
      mcpServers: []
    }

    expect(composerToolbarState(app as AgentApp)).toEqual({
      browser: false,
      mcp: false,
      collaboration: false
    })
  })
})
