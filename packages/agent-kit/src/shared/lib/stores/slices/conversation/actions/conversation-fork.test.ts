/**
 * 统一签出：内置与 ACP 都只调用会话分叉接口，来源由 scope 指定，不能误用焦点会话。
 */
import { describe, expect, it, vi } from 'vitest'
import type { ConversationSummary } from '@fizz/contracts/agent-api'
import type { ConvInternals } from '../internals/context'
import { createConversationForkActions } from './conversation-fork'

function setup(backend: 'builtin' | 'acp' = 'acp') {
  const source: ConversationSummary = {
    id: 'source', workspaceId: 'ws-source', backend,
    configId: backend === 'acp' ? 'agent-source' : 'model-source',
    modelId: 'model-source', title: '原会话', createdAt: 1, updatedAt: 1,
    messageCount: 3, unifiedTimeline: true,
  }
  const branch: ConversationSummary = {
    ...source, id: 'branch', title: '原会话（分支）', messageCount: 2,
  }
  const api = {
    forkConversation: vi.fn(async () => ({ conversation: branch })),
    listConversations: vi.fn(async () => [branch, source]),
    listWorkspaces: vi.fn(async () => [{ id: 'ws-source', path: '/project/source' }]),
    createWorktree: vi.fn(async () => ({ id: 'ws-worktree', path: '/project/worktree' })),
  }
  const state = {
    conversations: [source], activeConversationId: 'unrelated-focus',
    activeWorkspaceId: 'unrelated-workspace',
    runningConversations: {},
    workspaces: [{ id: 'ws-source', path: '/project/source' }],
    getApi: () => api, setError: vi.fn(), openConversation: vi.fn(), selectWorkspace: vi.fn(),
  }
  const ctx = {
    get: () => state,
    set: (patch: unknown) => Object.assign(state, typeof patch === 'function' ? patch(state) : patch),
    resolveConvId: (scope?: string | null) => scope ?? state.activeConversationId,
    readSlice: () => ({ streaming: false, pendingConfirms: [], followupRequests: {} }),
  } as unknown as ConvInternals
  return { source, branch, api, state, actions: createConversationForkActions(ctx) }
}

describe('forkConversation', () => {
  it.each(['acp', 'builtin'] as const)('%s 使用统一签出接口并保留独立导航', async (backend) => {
    const { actions, api, state, branch } = setup(backend)

    await actions.forkConversation('message-2', undefined, 'source')

    expect(api.forkConversation).toHaveBeenCalledWith('source', 'message-2', undefined)
    expect(state.conversations).toEqual([branch, expect.objectContaining({ id: 'source' })])
    expect(api.listConversations).not.toHaveBeenCalled()
    expect(state.openConversation).toHaveBeenCalledWith(branch.id)
    expect(state.activeConversationId).toBe('unrelated-focus')
  })

  it('整条会话签出时不传终点，并把 worktree 作为目标工作区', async () => {
    const { actions, api, state } = setup()
    api.forkConversation.mockResolvedValue({ conversation: { ...state.conversations[0], id: 'branch', workspaceId: 'ws-worktree' } })

    await actions.forkConversation(undefined, { worktreeIdentifier: 'fix-login' }, 'source')

    expect(api.createWorktree).toHaveBeenCalledWith('ws-source', { identifier: 'fix-login' })
    expect(api.forkConversation).toHaveBeenCalledWith('source', undefined, 'ws-worktree')
    expect(state.selectWorkspace).toHaveBeenCalledWith('ws-worktree')
  })

  it('没有来源会话时拒绝，不调用后端', async () => {
    const { actions, api, state } = setup()
    state.conversations = []

    await expect(actions.forkConversation('message-2', undefined, 'missing')).rejects.toThrow('会话不存在')
    expect(api.forkConversation).not.toHaveBeenCalled()
  })

  it('失败保留原会话并允许重试，连点不重复提交', async () => {
    const { actions, api, state } = setup()
    let reject!: (error: Error) => void
    api.forkConversation.mockImplementationOnce(() => new Promise((_, fail) => { reject = fail }))
    const first = actions.forkConversation('message-2', undefined, 'source')
    const failed = expect(first).rejects.toThrow('历史恢复失败')
    await expect(actions.forkConversation('message-2', undefined, 'source')).rejects.toThrow('签出中')
    expect(api.forkConversation).toHaveBeenCalledTimes(1)
    reject(new Error('历史恢复失败'))
    await failed
    expect(state.openConversation).not.toHaveBeenCalled()
    expect(state.conversations.map((c) => c.id)).toEqual(['source'])
    await actions.forkConversation('message-2', undefined, 'source')
    expect(state.openConversation).toHaveBeenCalledWith('branch')
  })
})
