import { localSessionsByTab } from '../session-index'
/**
 * 防回归：ACP 权限选中即记，同一 Agent 的下一条新会话（含刷新后、尚未探测的草稿）
 * 从创建请求起沿用；旧会话 / 已选择的草稿互不覆盖，也不能跨 Agent 扩大授权。
 * 只用内存存储与假 API，不启动服务或 ACP 进程。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStore } from 'zustand/vanilla'
import type { AcpProbeResult } from '@fizz/acp'
import type { AgentApi } from '@fizz/agent-client/api'
import type { AgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { clearAcpCapabilityCache } from '@fizz/agent-kit/shared/lib/acp-capability-cache'
import { createConversationSlice } from '../index'

const target = { backend: 'acp' as const, configId: 'agent-a' }

function makeStore() {
  const api = {
    createConversation: vi.fn(async (input: Parameters<AgentApi['createConversation']>[0]) => ({ id: 'created', ...input })),
    setConversationTarget: vi.fn(async () => null),
    probeAcpCapabilities: vi.fn(async (): Promise<AcpProbeResult> => ({
      models: { configId: null, current: null, options: [] }, modes: null,
      thoughtLevel: null, options: [], authMethods: [],
    })),
  }
  const store = createStore<AgentStore>((set, get, apiStore) => ({
    ...createConversationSlice(set, get, apiStore),
    workspaces: [{ id: 'ws', path: '/workspace' }],
    activeWorkspaceId: 'ws', conversations: [], models: [], acpAgents: [],
    getApi: () => api, setError: vi.fn(),
  }) as unknown as AgentStore)
  return { store, api }
}

beforeEach(() => {
  clearAcpCapabilityCache()
  const values = new Map<string, string>()
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  }
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('window', { localStorage, addEventListener: vi.fn() })
})
afterEach(() => { vi.unstubAllGlobals() })

describe('ACP 权限偏好：选中即记并用于新会话', () => {
  it('未发消息的草稿选完权限，刷新后同 Agent 的探测草稿沿用，其他 Agent 仍询问', async () => {
    const { store } = makeStore()
    store.getState().createConversationDraft('first')
    store.getState().setChatTarget(target, null, 'first')
    store.getState().setDraftAcpPermissionMode('allow', 'first')

    const next = makeStore().store
    next.getState().createConversationDraft('new')
    await next.getState().probeDraftAcp('agent-a', 'another-model', 'new')
    expect(localSessionsByTab(next.getState()).new.acp?.permissionMode).toBe('allow')
    await next.getState().probeDraftAcp('agent-b', undefined, 'new')
    expect(localSessionsByTab(next.getState()).new.acp?.permissionMode).toBeNull()
    await next.getState().probeDraftAcp('agent-a', undefined, 'new')
    expect(localSessionsByTab(next.getState()).new.acp?.permissionMode).toBe('allow')
  })

  it('已有会话切权限会记为偏好；没启动草稿探测也随创建请求下发，不改其他旧会话', async () => {
    const { store } = makeStore()
    const old = { id: 'old', ...target, workspaceId: 'ws', title: '', createdAt: 1, updatedAt: 1, messageCount: 0 }
    store.setState({ conversations: [{ ...old, id: 'current' }, old] })
    store.getState().setAcpPermissionMode('allow', 'current')
    expect(store.getState().conversations.find((c) => c.id === 'old')?.acpPermissionMode).toBeUndefined()

    const { store: next, api } = makeStore()
    next.getState().createConversationDraft('new')
    expect(localSessionsByTab(next.getState()).new.acp).toBeNull()
    await next.getState().newConversation('ws', undefined, target, undefined, 'new')
    expect(api.probeAcpCapabilities).not.toHaveBeenCalled()
    expect(api.createConversation).toHaveBeenCalledWith(expect.objectContaining({ acpPermissionMode: 'allow' }))
    expect(next.getState().conversations[0].acpPermissionMode).toBe('allow')
  })

  it('重新选择每次询问也持久化，不能被旧的自动放行偏好覆盖', async () => {
    const { store } = makeStore()
    store.getState().createConversationDraft('first')
    store.getState().setChatTarget(target, null, 'first')
    store.getState().setDraftAcpPermissionMode('allow', 'first')
    store.getState().setDraftAcpPermissionMode('confirm', 'first')

    const { store: next, api } = makeStore()
    next.getState().createConversationDraft('new')
    await next.getState().probeDraftAcp('agent-a', undefined, 'new')
    expect(localSessionsByTab(next.getState()).new.acp?.permissionMode).toBeNull()
    await next.getState().newConversation('ws', undefined, target, undefined, 'new')
    expect(api.createConversation.mock.calls[0][0]).not.toHaveProperty('acpPermissionMode')
  })

  it('偏好变化不覆盖另一颗草稿已明确选择的询问档', async () => {
    const { store, api } = makeStore()
    for (const key of ['ask', 'allow']) {
      store.getState().createConversationDraft(key)
      store.getState().setChatTarget(target, null, key)
    }
    store.getState().setDraftAcpPermissionMode('confirm', 'ask')
    store.getState().setDraftAcpPermissionMode('allow', 'allow')
    expect(localSessionsByTab(store.getState()).ask.acp?.permissionMode).toBeNull()
    await store.getState().newConversation('ws', undefined, target, undefined, 'ask')
    expect(api.createConversation.mock.calls[0][0]).not.toHaveProperty('acpPermissionMode')
  })
})
