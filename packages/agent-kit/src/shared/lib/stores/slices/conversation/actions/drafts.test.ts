/**
 * 防回归：连续新建不能重置其他草稿的工作区 / 模型 / MCP / ACP 档位与创建状态；
 * 同项目两个草稿并发创建时，迟到的响应不能把用户从另一颗标签拉走。
 * 只用假 API 与内存 store，不起服务、不启动 ACP 进程。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { AgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { createConversationSlice } from '../index'
import type { AcpProbeResult } from '@fizz/acp'
import { activeTabKey, openTab, resetLayout } from '@fizz/agent-kit/shared/lib/panel-store'

function makeStore() {
  const api = {
    createConversation: vi.fn(async (input) => ({ id: 'created', workspaceId: 'ws-a', ...input })),
    probeAcpCapabilities: vi.fn(async (): Promise<AcpProbeResult> => ({
      modes: null, thoughtLevel: null, models: { configId: null, current: null, options: [] }, authMethods: [],
    })),
  }
  const store = createStore<AgentStore>((set, get, apiStore) => ({
    ...createConversationSlice(set, get, apiStore),
    workspaces: [{ id: 'ws-a', path: '/a' }, { id: 'ws-b', path: '/b' }],
    conversations: [], models: [], acpAgents: [],
    getApi: () => api, setError: vi.fn(),
  }) as unknown as AgentStore)
  return { store, api }
}

afterEach(() => { resetLayout([]); vi.unstubAllGlobals() })

describe('每颗新对话自己的现场', () => {
  it('非安全上下文也能新建，存档地址互不相同且不使用运行期标签编号', () => {
    vi.stubGlobal('crypto', undefined)
    const { store } = makeStore()
    store.getState().createConversationDraft('chat:1')
    store.getState().createConversationDraft('chat:2')
    const a = store.getState().conversationDrafts['chat:1'].storageScope
    const b = store.getState().conversationDrafts['chat:2'].storageScope
    expect(a).not.toBe(b)
    expect(a).toMatch(/^draft:/)
    expect(a).not.toContain('chat:1')
  })

  it('切换草稿只同步焦点镜像，不修改另一颗草稿的工作区', () => {
    const { store } = makeStore()
    store.setState({ activeWorkspaceId: 'ws-a' })
    store.getState().createConversationDraft('a')
    store.setState({ activeWorkspaceId: 'ws-b' })
    store.getState().createConversationDraft('b')
    openTab('a')
    store.getState().openConversation(null, { keepScroll: true })
    expect(store.getState().activeWorkspaceId).toBe('ws-a')
    store.getState().selectDraftWorkspace('b', null)
    expect(store.getState().activeWorkspaceId).toBe('ws-a')
    expect(store.getState().conversationDrafts.a.workspaceId).toBe('ws-a')
    openTab('b')
    store.getState().openConversation(null, { keepScroll: true })
    expect(store.getState().activeWorkspaceId).toBeNull()
    store.getState().selectDraftWorkspace('b', 'ws-b')
    expect(store.getState().activeWorkspaceId).toBe('ws-b')
  })

  it('清本地状态后仍打开的草稿保持可用，但旧连接的选择全部复位', () => {
    const { store } = makeStore()
    store.setState({ activeWorkspaceId: 'ws-a' })
    store.getState().createConversationDraft('a')
    store.getState().setMcpServerIds(['old-server'], null, 'a')
    const scope = store.getState().conversationDrafts.a.storageScope
    store.getState().clearAllLocalState()
    expect(store.getState().conversationDrafts.a.workspaceId).toBeNull()
    expect(store.getState().conversationDrafts.a.settings.mcpServerIds).toEqual([])
    expect(store.getState().conversationDrafts.a.storageScope).toBe(scope)
    store.getState().selectDraftWorkspace('a', 'ws-b')
    expect(store.getState().conversationDrafts.a.workspaceId).toBe('ws-b')
  })
  it('另一颗草稿发送早退不能撤掉旧入口正在创建的标记', async () => {
    const { store } = makeStore()
    store.getState().createConversationDraft('a')
    store.setState({ creatingConversation: true })
    await store.getState().send('hello', undefined, undefined, null, 'a')
    expect(store.getState().creatingConversation).toBe(true)
  })
  it('新建、选工作区和改模型都不改别的草稿或旧的全局默认', () => {
    const { store } = makeStore()
    store.setState({ activeWorkspaceId: 'ws-a' })
    store.getState().createConversationDraft('a')
    store.getState().setMcpServerIds(['mcp-a'], null, 'a')
    store.setState({ activeWorkspaceId: 'ws-b' })
    store.getState().createConversationDraft('b')
    store.getState().selectDraftWorkspace('b', null)
    store.getState().setChatTarget({ backend: 'builtin', configId: 'cfg-b' }, null, 'b')
    expect(store.getState().conversationDrafts.a?.workspaceId).toBe('ws-a')
    expect(store.getState().conversationDrafts.b?.workspaceId).toBeNull()
    expect(store.getState().scopedSettingsOf(null, 'a').mcpServerIds).toEqual(['mcp-a'])
    expect(store.getState().scopedSettingsOf(null, 'a').chatTarget).toBeNull()
    expect(store.getState().draftSettings.chatTarget).toBeNull()
  })

  it('异步创建按发起草稿取选择；用户切到同项目另一草稿也不抢焦点', async () => {
    const { store, api } = makeStore()
    store.setState({ activeWorkspaceId: 'ws-a' })
    store.getState().createConversationDraft('a')
    store.getState().createConversationDraft('b')
    store.getState().setMcpServerIds(['mcp-a'], null, 'a')
    store.getState().selectDraftWorkspace('a', null)
    openTab('a')
    let release!: () => void
    api.createConversation.mockImplementationOnce(async (input) => {
      await new Promise<void>((resolve) => { release = resolve })
      return { id: 'created', workspaceId: 'scratch', ...input }
    })
    Object.assign(api, { listWorkspaces: async () => [] })
    const pending = store.getState().newConversation(undefined, undefined, undefined, undefined, 'a')
    openTab('b')
    release()
    await pending
    expect(api.createConversation).toHaveBeenCalledWith({ mcpServerIds: ['mcp-a'] })
    expect(activeTabKey()).toBe('b')
    expect(store.getState().activeConversationId).toBeNull()
  })

  it('共享在途 ACP 能力探测仍分别填充草稿，档位和切工作区只改目标草稿', async () => {
    const { store, api } = makeStore()
    store.setState({ activeWorkspaceId: 'ws-a' })
    store.getState().createConversationDraft('a')
    store.getState().createConversationDraft('b')
    let release!: () => void
    const probe: AcpProbeResult = {
      modes: { current: 'ask', available: [{ id: 'ask', name: 'Ask' }, { id: 'code', name: 'Code' }] },
      thoughtLevel: null, models: { configId: null, current: null, options: [] }, authMethods: [],
    }
    api.probeAcpCapabilities.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { release = resolve })
      return probe
    })
    const target = { backend: 'acp' as const, configId: 'agent-a' }
    store.getState().setChatTarget(target, null, 'a')
    store.getState().setChatTarget(target, null, 'b')
    const ready = store.getState().probeDraftAcp('agent-a', undefined, 'b')
    release()
    await ready
    expect(api.probeAcpCapabilities).toHaveBeenCalledTimes(1)
    expect(store.getState().conversationDrafts.a.acp?.modes).toEqual(probe.modes)
    expect(store.getState().conversationDrafts.b.acp?.modes).toEqual(probe.modes)
    store.getState().setDraftAcpMode('code', 'a')
    store.getState().setDraftAcpPermissionMode('allow', 'a')
    expect(store.getState().conversationDrafts.a.acp?.mode).toBe('code')
    expect(store.getState().conversationDrafts.b.acp?.mode).toBeNull()
    expect(store.getState().conversationDrafts.b.acp?.permissionMode).toBeNull()
    store.getState().selectDraftWorkspace('a', 'ws-b')
    expect(store.getState().conversationDrafts.b.workspaceId).toBe('ws-a')
    store.getState().dropConversationDraft('a')
    expect(store.getState().conversationDrafts.a).toBeUndefined()
    expect(store.getState().conversationDrafts.b.acp?.agentId).toBe('agent-a')
  })

  it('模型清单晚到时补齐所有空草稿，即使焦点是旧会话也不漏补，不覆盖手选模型', () => {
    const { store } = makeStore()
    store.getState().createConversationDraft('a')
    store.getState().createConversationDraft('b')
    store.getState().setChatTarget({ backend: 'builtin', configId: 'manual' }, null, 'b')
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => key === 'fizz.web.lastTarget' ? JSON.stringify({ backend: 'builtin', configId: 'cfg', modelId: 'model' }) : null,
    })
    store.setState({ activeConversationId: 'existing', models: [{ id: 'cfg', name: 'cfg', models: [{ id: 'model' }] }] as AgentStore['models'] })
    store.getState().fillDraftTarget()
    expect(store.getState().conversationDrafts.a.settings.chatTarget?.configId).toBe('cfg')
    expect(store.getState().conversationDrafts.b.settings.chatTarget?.configId).toBe('manual')
  })
})
