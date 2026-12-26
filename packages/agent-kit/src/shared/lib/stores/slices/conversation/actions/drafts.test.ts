import { localSessionsByTab, sessionById } from '../session-index'
/**
 * 防回归：连续新建不能重置其他草稿的工作区 / 模型 / MCP / ACP 档位与创建状态；
 * 同项目两个草稿并发创建时，迟到的响应不能把用户从另一颗标签拉走。
 * 只用假 API 与内存 store，不起服务、不启动 ACP 进程。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import { useAgentStore, type AgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { bindConversationTab, openNewConversationTab, subscribeConversationTabTargets } from '@fizz/agent-kit/features/chat/conversation-tabs'
import { getPanelWidth, setPanelWidth } from '@fizz/agent-kit/shared/lib/panel-width'
import { getPanelMaximized, setPanelMaximized } from '@fizz/agent-kit/shared/lib/panel-maximized'
import { loadChatDraft, saveChatDraft, storedNewChatDrafts } from '@fizz/agent-kit/shared/lib/chat-draft'
import { createConversationSlice } from '../index'
import type { AcpProbeResult } from '@fizz/acp'
import { clearAcpCapabilityCache } from '@fizz/agent-kit/shared/lib/acp-capability-cache'
import { agentAppFrom } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import { activeTabKey, openTab, resetLayout } from '@fizz/agent-kit/shared/lib/panel-store'

function makeStore() {
  const api = {
    setConversationTarget: vi.fn(async () => null),
    createConversation: vi.fn(async (input) => ({ id: 'created', workspaceId: 'ws-a', ...input })),
    probeAcpCapabilities: vi.fn(async (): Promise<AcpProbeResult> => ({
      modes: null, thoughtLevel: null, models: { configId: null, current: null, options: [] }, options: [], authMethods: [],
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

beforeEach(() => { clearAcpCapabilityCache() })
afterEach(() => { resetLayout([]); vi.unstubAllGlobals() })

describe('每颗新对话自己的现场', () => {
  it('没有标签身份的配置操作不保留任何隐式设置，也不探测 ACP', async () => {
    const { store, api } = makeStore()
    const s = store.getState()
    s.setMcpServerIds(['ignored'], null)
    s.setChatTarget({ backend: 'acp', configId: 'agent' }, null)
    await s.probeDraftAcp('agent')
    expect(s.scopedSettingsOf(null)).toMatchObject({ chatTarget: null, mcpServerIds: [] })
    expect(api.probeAcpCapabilities).not.toHaveBeenCalled()
    expect(store.getState()).not.toHaveProperty('draftSettings')
    expect(store.getState()).not.toHaveProperty('draftAcp')
  })

  it('会话只按 UUID 存储，重复恢复地址不能共享配置或误回收原会话', () => {
    const { store } = makeStore()
    const id = 'a55f5422-e55b-4b74-aaee-f321809ba222'
    store.getState().createConversationDraft('first', id)
    store.getState().createConversationDraft('other', id)
    expect(store.getState().sessionIdsByTab.first).toBe(id)
    expect(store.getState().sessionIdsByTab.other).not.toBe(id)
    expect(Object.keys(store.getState().localSessions)).toHaveLength(2)
    store.getState().setMcpServerIds(['first'], null, 'first')
    store.getState().dropConversationDraft('other')
    expect(Object.keys(store.getState().localSessions)).toEqual([id])
    expect(store.getState().localSessions[id].settings.mcpServerIds).toEqual(['first'])
    expect(store.getState().sessionIdsByTab).toEqual({ first: id })
  })
  it('刷新恢复同一 UUID 的配置和正文，不导入旧地址；绑定后保留用户继续输入的下一条', () => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      get length() { return data.size }, key: (i: number) => [...data.keys()][i],
      setItem: (k: string, v: string) => data.set(k, v), getItem: (k: string) => data.get(k) ?? null,
      removeItem: (k: string) => data.delete(k),
    })
    saveChatDraft('draft:legacy', '原文')
    const { store } = makeStore()
    store.getState().createConversationDraft('a', 'draft:legacy')
    const id = localSessionsByTab(store.getState()).a.sessionId
    expect(loadChatDraft(id)).toBeNull()
    saveChatDraft(id, '原文')
    store.getState().selectDraftWorkspace('a', 'ws-b')
    store.getState().setMcpServerIds(['m'], null, 'a')
    expect(storedNewChatDrafts()).toEqual([id])
    expect(loadChatDraft(id)).toBe('原文')
    const restored = makeStore().store
    restored.getState().createConversationDraft('b', id)
    expect(localSessionsByTab(restored.getState()).b).toMatchObject({ workspaceId: 'ws-b', settings: { mcpServerIds: ['m'] } })
    saveChatDraft(id, '下一条')
    restored.getState().dropConversationDraft('b', id)
    expect(loadChatDraft(id)).toBe('下一条')
    expect(storedNewChatDrafts()).toEqual([])
  })

  it('刷新恢复 ACP 仅保存选择，首次打开选项时重探能力并校验旧值', async () => {
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', {
      setItem: (k: string, v: string) => data.set(k, v), getItem: (k: string) => data.get(k) ?? null,
      removeItem: (k: string) => data.delete(k),
    })
    const { store, api } = makeStore()
    const probe: AcpProbeResult = {
      modes: null, thoughtLevel: null, models: { configId: null, current: null, options: [] }, authMethods: [],
      options: ['keep', 'removed'].map(configId => ({ configId, name: configId, kind: 'boolean', current: true, options: [] })),
    }
    api.probeAcpCapabilities.mockResolvedValue(probe)
    const s = store.getState()
    s.createConversationDraft('a')
    s.setChatTarget({ backend: 'acp', configId: 'agent' }, null, 'a')
    await s.probeDraftAcp('agent', undefined, 'a')
    s.setDraftAcpOption('keep', false, 'a')
    s.setDraftAcpOption('removed', false, 'a')
    clearAcpCapabilityCache()
    const restored = makeStore()
    restored.api.probeAcpCapabilities.mockResolvedValue({ ...probe, options: probe.options.slice(0, 1) })
    restored.store.getState().createConversationDraft('b', store.getState().sessionIdsByTab.a)
    const panel = () => agentAppFrom(restored.store.getState(), null, 'b').acpFor('agent')
    expect(restored.api.probeAcpCapabilities).not.toHaveBeenCalled()
    expect(panel().needsProbe).toBe(true)
    await panel().probe?.()
    expect(panel().values).toEqual({ keep: false })
    expect(panel().options).toHaveLength(1)
    expect(panel().needsProbe).toBe(false)
    expect(restored.api.probeAcpCapabilities).toHaveBeenCalledOnce()
  })

  it('丢回包后重试取回空会话，以重试时的选择补齐差异，清空也要同步', async () => {
    const { store, api } = makeStore()
    const s = store.getState()
    s.createConversationDraft('a')
    const id = store.getState().sessionIdsByTab.a
    const send = () => s.newConversation('ws-a', undefined, undefined, undefined, 'a')
    s.setMcpServerIds(['old'], null, 'a')
    api.createConversation.mockRejectedValueOnce(new Error('lost response'))
    expect(await send()).toBeNull()
    s.setMcpServerIds([], null, 'a')
    s.setCollaborationEnabled(true, null, 'a')
    api.createConversation.mockResolvedValue({ id, workspaceId: 'ws-a', recoveryVersion: 'v1', mcpServerIds: ['old'] })
    api.setConversationTarget.mockRejectedValueOnce(new Error('offline'))
    expect(await send()).toBeNull()
    expect(localSessionsByTab(store.getState()).a.persistence).toBe('local')
    expect(await send()).toBe(id)
    expect(api.setConversationTarget).toHaveBeenLastCalledWith(id, { mcpServerIds: [], collaborationEnabled: true }, 'v1')
    expect(store.getState().conversations[0]).toMatchObject({ id, mcpServerIds: [], collaborationEnabled: true })
    expect(store.getState().conversations[0]).not.toHaveProperty('recoveryVersion')
  })

  it('创建在途修改配置时补同步，重复提交不再创建', async () => {
    const { store, api } = makeStore()
    store.getState().createConversationDraft('a')
    const id = localSessionsByTab(store.getState()).a.sessionId
    const send = () => store.getState().newConversation('ws-a', undefined, undefined, undefined, 'a')
    const first = send()
    expect(localSessionsByTab(store.getState()).a.persistence).toBe('creating')
    const second = send()
    store.getState().setMcpServerIds(['late'], null, 'a')
    expect(await second).toBeNull()
    expect(await first).toBe(id)
    expect(localSessionsByTab(store.getState()).a.persistence).toBe('persisted')
    expect(await send()).toBe(id)
    expect(api.createConversation).toHaveBeenCalledOnce()
    expect(api.setConversationTarget).toHaveBeenCalledWith(id, { mcpServerIds: ['late'] })
    expect(store.getState().scopedSettingsOf(id).mcpServerIds).toEqual(['late'])
    expect(sessionById(store.getState(), id)?.settings.mcpServerIds).toEqual(['late'])
    store.getState().dropConversationDraft('a', id)
    expect(store.getState().localSessions[id]).toBeUndefined()
    expect(sessionById(store.getState(), id)).toMatchObject({
      sessionId: id, persistence: 'persisted', settings: { mcpServerIds: ['late'] },
    })
    store.setState({ conversations: [] })
    expect(sessionById(store.getState(), id)).toBeUndefined()
  })

  it('首次发送失败重试、切换标签和恢复均复用打开时预分配的会话 ID', async () => {
    const { store, api } = makeStore()
    store.getState().createConversationDraft('a')
    const id = localSessionsByTab(store.getState()).a.sessionId
    expect(api.createConversation).not.toHaveBeenCalled()
    api.createConversation.mockRejectedValueOnce(new Error('network'))
    const send = () => store.getState().newConversation('ws-a', undefined, undefined, undefined, 'a')
    expect(await send()).toBeNull()
    expect(localSessionsByTab(store.getState()).a.persistence).toBe('local')
    store.getState().createConversationDraft('b')
    expect(await send()).toBe(id)
    expect(api.createConversation.mock.calls.map(([input]) => input.id)).toEqual([id, id])
    const restored = makeStore().store
    restored.getState().createConversationDraft('restored', id)
    expect(agentAppFrom(restored.getState(), null, 'restored').sessionId).toBe(id)
  })

  it('首发绑定的第一帧沿用来源草稿的 SidePanel 宽度，不读另一颗焦点标签', () => {
    const source = openNewConversationTab()
    const scope = localSessionsByTab(useAgentStore.getState())[source].sessionId
    setPanelWidth(scope, 910)
    const other = openNewConversationTab()
    const otherScope = localSessionsByTab(useAgentStore.getState())[other].sessionId
    setPanelWidth(otherScope, 460)
    setPanelMaximized(otherScope, true)
    const frames: Array<number | null> = []
    const unsubscribe = subscribeConversationTabTargets(() => frames.push(getPanelWidth(agentAppFrom(useAgentStore.getState(), scope, source).sessionId!)))
    try {
      bindConversationTab(scope, source)
      expect(frames).toEqual([910])
      expect(getPanelWidth(otherScope)).toBe(460)
      expect(getPanelMaximized(scope)).toBe(false)
    } finally {
      unsubscribe()
    }
    bindConversationTab(otherScope, other)
    expect(getPanelMaximized(otherScope)).toBe(true)
    expect(getPanelWidth(otherScope)).toBe(460)
  })

  it('上下文窗口只写本草稿，随创建请求落库且清单不依赖服务端回显', async () => {
    const { store, api } = makeStore()
    store.getState().createConversationDraft('a')
    store.getState().createConversationDraft('b')
    const target = { backend: 'builtin' as const, configId: 'cfg', modelId: 'model' }
    store.getState().setChatTarget(target, null, 'a')
    agentAppFrom(store.getState(), null, 'a').setContextWindow(48_000)
    expect(store.getState().scopedSettingsOf(null, 'a').contextWindow).toBe(48_000)
    expect(store.getState().scopedSettingsOf(null, 'b').contextWindow).toBeUndefined()
    expect(store.getState().scopedSettingsOf(null).contextWindow).toBeUndefined()
    const id = localSessionsByTab(store.getState()).a.sessionId
    api.createConversation.mockResolvedValueOnce({ id, workspaceId: 'ws-a' })
    await store.getState().newConversation('ws-a', undefined, target, undefined, 'a')
    expect(api.createConversation).toHaveBeenCalledWith(expect.objectContaining({ contextWindow: 48_000 }))
    expect(store.getState().scopedSettingsOf(id).contextWindow).toBe(48_000)
  })

  it('草稿恢复模型上限后创建不传覆盖值', async () => {
    const { store, api } = makeStore()
    store.getState().createConversationDraft('a')
    const app = agentAppFrom(store.getState(), null, 'a')
    app.setChatTarget({ backend: 'builtin', configId: 'cfg', modelId: 'model' })
    app.setContextWindow(48_000)
    expect(store.getState().scopedSettingsOf(null, 'a').contextWindow).toBe(48_000)
    app.setContextWindow(null)
    await store.getState().newConversation('ws-a', undefined, { backend: 'builtin', configId: 'cfg', modelId: 'model' }, undefined, 'a')
    expect(api.createConversation.mock.calls[0][0]).not.toHaveProperty('contextWindow')
  })

  it('草稿切小模型时收窄窗口，创建 ACP 时不携带内置窗口', async () => {
    const { store, api } = makeStore()
    store.getState().createConversationDraft('a')
    store.setState({ models: [{ id: 'cfg', models: [
      { id: 'large', contextWindow: 128_000 },
      { id: 'small', contextWindow: 32_000 },
    ] }] as AgentStore['models'] })
    const app = agentAppFrom(store.getState(), null, 'a')
    app.setChatTarget({ backend: 'builtin', configId: 'cfg', modelId: 'large' })
    app.setContextWindow(96_000)
    app.setChatTarget({ backend: 'builtin', configId: 'cfg', modelId: 'small' })
    expect(store.getState().scopedSettingsOf(null, 'a').contextWindow).toBe(32_000)
    await store.getState().newConversation('ws-a', undefined, { backend: 'acp', configId: 'agent' }, undefined, 'a')
    expect(api.createConversation.mock.calls[0][0]).not.toHaveProperty('contextWindow')
  })

  it('从标签视图修改通用配置只写本草稿，创建时向对应会话下发', async () => {
    const { store, api } = makeStore()
    api.probeAcpCapabilities.mockResolvedValue({
      modes: null, thoughtLevel: null, models: { configId: null, current: null, options: [] }, authMethods: [],
      options: [{ configId: 'multitask', name: 'Multitask', kind: 'boolean', current: false, options: [] }],
    })
    const setOption = vi.fn(async () => ({ ok: true }))
    store.setState({ setAcpConfigOption: setOption })
    const target = { backend: 'acp' as const, configId: 'agent' }
    for (const key of ['a', 'b']) {
      store.getState().createConversationDraft(key)
      store.getState().setChatTarget(target, null, key)
      await store.getState().probeDraftAcp('agent', undefined, key)
    }
    await agentAppFrom(store.getState(), null, 'a').acpFor('agent').setOption('multitask', true)
    expect(localSessionsByTab(store.getState()).a.acp?.optionValues).toEqual({ multitask: true })
    expect(localSessionsByTab(store.getState()).b.acp?.optionValues).toEqual({})
    expect(agentAppFrom(store.getState(), null).acpFor('agent').values).toBeUndefined()
    await store.getState().newConversation('ws-a', undefined, target, undefined, 'a')
    expect(setOption).toHaveBeenCalledExactlyOnceWith('agent', localSessionsByTab(store.getState()).a.sessionId, 'multitask', true)
  })

  it('首次下发 ACP 选项期间继续修改，按顺序补发最新值且不重发无关字段', async () => {
    const { store, api } = makeStore()
    api.probeAcpCapabilities.mockResolvedValue({
      modes: null, thoughtLevel: null, models: { configId: null, current: null, options: [] }, authMethods: [],
      options: [{ configId: 'multitask', name: 'Multitask', kind: 'boolean', current: false, options: [] }],
    })
    const target = { backend: 'acp' as const, configId: 'agent' }
    store.getState().createConversationDraft('a')
    store.getState().setChatTarget(target, null, 'a')
    await store.getState().probeDraftAcp('agent', undefined, 'a')
    const change = (v: boolean) => store.getState().setDraftAcpOption('multitask', v, 'a')
    change(true)
    const setOption = vi.fn(async () => ({ ok: true })).mockImplementationOnce(async () => {
      change(false)
      return { ok: true }
    })
    store.setState({ setAcpConfigOption: setOption })
    const id = await store.getState().newConversation('ws-a', undefined, target, undefined, 'a')
    expect(setOption.mock.calls).toEqual([['agent', id, 'multitask', true], ['agent', id, 'multitask', false]])
    expect(api.setConversationTarget).not.toHaveBeenCalled()
  })

  it('创建补同步期间切换连接，旧响应不能写入新连接的会话清单', async () => {
    const { store, api } = makeStore()
    store.getState().createConversationDraft('a')
    const id = localSessionsByTab(store.getState()).a.sessionId
    api.setConversationTarget.mockImplementationOnce(async () => {
      store.setState({ getApi: () => null, conversations: [{ id, mcpServerIds: ['new'] }] as AgentStore['conversations'] })
      return null
    })
    const creating = store.getState().newConversation('ws-a', undefined, undefined, undefined, 'a')
    store.getState().setMcpServerIds(['old'], null, 'a')
    expect(await creating).toBeNull()
    expect(store.getState().conversations[0].mcpServerIds).toEqual(['new'])
  })

  it('非安全上下文也能新建，存档地址互不相同且不使用运行期标签编号', () => {
    vi.stubGlobal('crypto', undefined)
    const { store } = makeStore()
    store.getState().createConversationDraft('chat:1')
    store.getState().createConversationDraft('chat:2')
    const a = localSessionsByTab(store.getState())['chat:1'].sessionId
    const b = localSessionsByTab(store.getState())['chat:2'].sessionId
    expect(a).not.toBe(b)
    expect(a).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)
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
    expect(localSessionsByTab(store.getState()).a.workspaceId).toBe('ws-a')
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
    const scope = localSessionsByTab(store.getState()).a.sessionId
    store.getState().clearAllLocalState()
    expect(localSessionsByTab(store.getState()).a.workspaceId).toBeNull()
    expect(localSessionsByTab(store.getState()).a.settings.mcpServerIds).toEqual([])
    expect(localSessionsByTab(store.getState()).a.sessionId).toBe(scope)
    store.getState().selectDraftWorkspace('a', 'ws-b')
    expect(localSessionsByTab(store.getState()).a.workspaceId).toBe('ws-b')
  })
  it('一颗标签发送早退不影响另一颗标签的创建状态', async () => {
    const { store } = makeStore()
    store.getState().createConversationDraft('a')
    store.getState().createConversationDraft('b')
    const pending = store.getState().newConversation('ws-b', undefined, undefined, undefined, 'b')
    expect(agentAppFrom(store.getState(), null, 'b').creatingConversation).toBe(true)
    expect(agentAppFrom(store.getState(), null, 'a').creatingConversation).toBe(false)
    await store.getState().send('hello', undefined, undefined, null, 'a')
    await pending
    expect(localSessionsByTab(store.getState()).b.persistence).toBe('persisted')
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
    expect(localSessionsByTab(store.getState()).a?.workspaceId).toBe('ws-a')
    expect(localSessionsByTab(store.getState()).b?.workspaceId).toBeNull()
    expect(store.getState().scopedSettingsOf(null, 'a').mcpServerIds).toEqual(['mcp-a'])
    expect(store.getState().scopedSettingsOf(null, 'a').chatTarget).toBeNull()
    expect(store.getState().scopedSettingsOf(null).chatTarget).toBeNull()
  })

  it('异步创建按发起草稿取选择；用户切到同项目另一草稿也不抢焦点', async () => {
    const { store, api } = makeStore()
    store.setState({ activeWorkspaceId: 'ws-a' })
    store.getState().createConversationDraft('a')
    store.getState().createConversationDraft('b')
    store.getState().setMcpServerIds(['mcp-a'], null, 'a')
    store.getState().selectDraftWorkspace('a', 'ws-a')
    openTab('a')
    let release!: () => void
    api.createConversation.mockImplementationOnce(async (input) => {
      await new Promise<void>((resolve) => { release = resolve })
      return { id: 'created', workspaceId: 'ws-a', ...input }
    })
    const pending = store.getState().newConversation(undefined, undefined, undefined, undefined, 'a')
    openTab('b')
    release()
    await pending
    expect(api.createConversation).toHaveBeenCalledWith({ id: localSessionsByTab(store.getState()).a.sessionId, workspaceId: 'ws-a', mcpServerIds: ['mcp-a'] })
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
      modes: { configId: 'mode', current: 'ask', available: [{ id: 'ask', name: 'Ask' }, { id: 'code', name: 'Code' }] },
      thoughtLevel: null, models: { configId: null, current: null, options: [] }, options: [], authMethods: [],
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
    expect(localSessionsByTab(store.getState()).a.acp?.modes).toEqual(probe.modes)
    expect(localSessionsByTab(store.getState()).b.acp?.modes).toEqual(probe.modes)
    store.getState().setDraftAcpMode('code', 'a')
    store.getState().setDraftAcpPermissionMode('allow', 'a')
    expect(localSessionsByTab(store.getState()).a.acp?.mode).toBe('code')
    expect(localSessionsByTab(store.getState()).b.acp?.mode).toBeNull()
    expect(localSessionsByTab(store.getState()).b.acp?.permissionMode).toBeNull()
    store.getState().selectDraftWorkspace('a', 'ws-b')
    expect(localSessionsByTab(store.getState()).b.workspaceId).toBe('ws-a')
    store.getState().dropConversationDraft('a')
    expect(localSessionsByTab(store.getState()).a).toBeUndefined()
    expect(localSessionsByTab(store.getState()).b.acp?.agentId).toBe('agent-a')
  })

  it('预选 ACP 草稿在首次探测启动前切权限，选择仍随该草稿创建会话', async () => {
    const { store, api } = makeStore()
    store.setState({ activeWorkspaceId: 'ws-a' })
    store.getState().createConversationDraft('acp-draft')
    store.getState().createConversationDraft('other-draft')

    let finishProbe!: () => void
    api.probeAcpCapabilities.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => { finishProbe = resolve })
      return {
        modes: null,
        thoughtLevel: null,
        models: { configId: null, current: null, options: [] },
        options: [],
        authMethods: [],
      }
    })

    const target = { backend: 'acp' as const, configId: 'agent-a', modelId: 'model-x' }
    // 模拟从“上次使用的目标”预选进来的 ACP：建草稿时有 target，但懒探尚未运行，acp 为 null。
    const draft = localSessionsByTab(store.getState())['acp-draft']
    store.setState({ localSessions: {
      ...store.getState().localSessions,
      [draft.sessionId]: { ...draft, settings: { ...draft.settings, chatTarget: target } },
    } })

    // 打开模型选项前就能修改权限；首次设置权限时必须主动建立探测现场。
    store.getState().setDraftAcpPermissionMode('allow', 'acp-draft')
    expect(localSessionsByTab(store.getState())['acp-draft'].acp).toMatchObject({
      agentId: 'agent-a', loading: true, permissionMode: 'allow',
    })
    expect(localSessionsByTab(store.getState())['other-draft'].acp).toBeNull()

    finishProbe()
    await vi.waitFor(() => expect(localSessionsByTab(store.getState())['acp-draft'].acp?.loading).toBe(false))
    await store.getState().newConversation('ws-a', undefined, target, undefined, 'acp-draft')

    expect(api.createConversation).toHaveBeenCalledWith(expect.objectContaining({
      backend: 'acp',
      configId: 'agent-a',
      acpPermissionMode: 'allow',
    }))
    expect(store.getState().conversations[0]).toMatchObject({
      id: localSessionsByTab(store.getState())['acp-draft'].sessionId,
      acpPermissionMode: 'allow',
    })
    expect(localSessionsByTab(store.getState())['other-draft'].acp).toBeNull()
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
    expect(localSessionsByTab(store.getState()).a.settings.chatTarget?.configId).toBe('cfg')
    expect(localSessionsByTab(store.getState()).b.settings.chatTarget?.configId).toBe('manual')
  })
})
