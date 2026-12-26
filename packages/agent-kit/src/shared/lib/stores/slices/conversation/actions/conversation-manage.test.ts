/**
 * 回归：**切到远端工作区之后，草稿页不能还挂着外部 Agent（ACP）**。
 *
 * ## 防的是什么
 *
 * 远端工作区的目录在 SSH 主机上，而 ACP agent 是服务端在**本机** spawn 的进程（cwd 就是
 * 工作区目录），够不着那个目录 —— 服务端建会话时明确拒掉（`POST /api/conversations`：
 * 「远端工作区首期不支持外部 Agent（ACP）」）。
 *
 * 模型下拉那一组现在会整组不可选，但**已经选好的目标还挂在 `draftSettings` 上**：
 * 切完工作区，pill 上照样显示那个 agent，一发送就被服务端打回 —— 用户看到的是
 * 「我明明没选它」。所以 `selectWorkspace` 切到远端工作区时要把 ACP 那一份清掉。
 *
 * ## 边界（本文件钉住）
 *
 * 1. 切到**远端 / 容器型**工作区 + 草稿是 ACP → 清掉目标，连同 ACP 档位槽（`draftAcp`）；
 * 2. 切到**远端 / 容器型**工作区 + 草稿是内置模型 → **原样保留**（内置模型照常能用，
 *    不能顺手把用户的选择抹掉）；
 * 3. 切到**本地**工作区 → ACP 目标原样保留（本地跑 ACP 是正常用法）。
 * 4. 新建 ACP 会话时，草稿选中的 MCP 要提交给服务端，并保留在会话清单中。
 * 5. 创建请求等待期间切到其他标签，迟到的创建结果不能抢走焦点及工作区。
 * 6. 激活新会话之前必须已有空现场，不能把新建误当首次历史恢复而闪骨架。
 * 7. 没选项目时**不建会话**：提示先选一个项目（会话必须归属某个项目）。
 * 8. WS 先推送新会话时，创建响应不能让侧栏重复显示同一条会话或覆盖较新的字段。
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@fizz/agent-kit/shared/lib/panel-store', async (original) => ({
  ...(await original<typeof import('@fizz/agent-kit/shared/lib/panel-store')>()),
  activeTabKey: () => 'tab-1',
}))
import { createConversationSlice } from '../index'

/** 本地 / 远端 / 容器型各一个：判据分别只看 `remote.hostId`、`container` 在不在 */
const LOCAL_WS = { id: 'ws-local', path: '/tmp/local', name: 'local' }
const REMOTE_WS = {
  id: 'ws-remote',
  path: '/srv/app',
  name: 'remote',
  remote: { hostId: 'host-1' }
}
const CONTAINER_WS = {
  id: 'ws-container',
  path: '/containers/1/workspace',
  name: 'container',
  container: {}
}

const ACP_TARGET = { backend: 'acp', configId: 'agent-a', modelId: 'model-x' }
const BUILTIN_TARGET = { backend: 'builtin', configId: 'cfg-a', modelId: 'model-a' }

function local(state: Record<string, unknown>) {
  return (state.localSessions as Record<string, {settings: unknown; acp: unknown}>).session
}

function makeStore(draftTarget: Record<string, unknown>) {
  const api = {
    setConversationTarget: vi.fn(async () => ({ ok: true })),
    listWorkspaces: vi.fn(async () => [LOCAL_WS, REMOTE_WS, CONTAINER_WS]),
    createConversation: vi.fn(async () => ({
      id: 'conv-acp', workspaceId: LOCAL_WS.id, backend: 'acp', configId: 'agent-a'
    }))
  }
  const boot = {
    conversations: [],
    conversationsLoaded: true,
    workspaces: [LOCAL_WS, REMOTE_WS, CONTAINER_WS],
    runningConversations: {},
    models: [{ id: 'cfg-a', name: 'A', models: [{ id: 'model-a', name: 'model-a' }] }],
    acpAgents: [{ id: 'agent-a', name: 'Agent A', models: [{ value: 'model-x', name: 'X' }] }],
    sessionIdsByTab: { 'tab-1': 'session' },
    localSessions: { session: { sessionId: 'session', workspaceId: null, persistence: 'local', settings: {
      chatTarget: draftTarget,
      reasoningEffort: null,
      mcpServerIds: [],
      browserSettings: null
    },
    // 草稿页上已经探过档位：清目标时这个槽也必须一起清，否则 ACP 的档位 pill 还亮着
    acp: {
      agentId: 'agent-a',
      loading: false,
      error: null,
      modes: [],
      thoughtLevel: null
    } } },
    slices: {},
    getApi: () => api,
    setAcpAgentMode: vi.fn(async () => ({ ok: true })),
    setAcpThoughtLevel: vi.fn(async () => ({ ok: true })),
    setBusy: () => undefined,
    setError: vi.fn()
  }
  const state: Record<string, unknown> = { ...boot, activeConversationId: null, activeWorkspaceId: null }
  const set = (partial: unknown): void => {
    const patch =
      typeof partial === 'function' ? (partial as (s: unknown) => object)(state) : partial
    Object.assign(state, patch as object)
  }
  const get = (): unknown => state
  const slice = (
    createConversationSlice as unknown as (
      set: unknown,
      get: unknown,
      api: unknown
    ) => Record<string, unknown>
  )(set, get, {})
  Object.assign(state, slice)
  // slice 初始化会按 localStorage 写回 `activeWorkspaceId` 等默认值：摆成「草稿页」的那一刻
  Object.assign(state, boot, { activeConversationId: null, activeWorkspaceId: null })

  const selectWorkspace = (id: string, _open: boolean) =>
    (slice.selectDraftWorkspace as (key: string, id: string) => void)('tab-1', id)
  const draftOf = (): Record<string, unknown> => local(state).settings as Record<string, unknown>

  const create = slice.newConversation as (
    workspaceId: string | undefined,
    title: string | undefined,
    target: typeof ACP_TARGET,
    done?: (conversationId: string | null) => void,
    draftTabKey?: string,
  ) => Promise<string | null>

  return {
    state, api, selectWorkspace, draftOf,
    newConversation: (...[ws, title, target, done, tab = 'tab-1']: Parameters<typeof create>) =>
      create(ws, title, target, done, tab),
    setAcpAgentMode: boot.setAcpAgentMode,
    setAcpThoughtLevel: boot.setAcpThoughtLevel
  }
}

describe('selectWorkspace：远端工作区清掉草稿上的 ACP 目标', () => {
  it('切到远端工作区：草稿里的 ACP 目标与档位槽一起清空', () => {
    const { state, selectWorkspace, draftOf } = makeStore(ACP_TARGET)

    selectWorkspace(REMOTE_WS.id, false)

    expect(draftOf().chatTarget).toBeNull()
    expect(local(state).acp).toBeNull()
  })

  it('切到远端工作区但草稿是内置模型：原样保留（内置模型在远端照常能用）', () => {
    const { selectWorkspace, draftOf } = makeStore(BUILTIN_TARGET)

    selectWorkspace(REMOTE_WS.id, false)

    expect(draftOf().chatTarget).toEqual(BUILTIN_TARGET)
  })

  it('切到容器型项目：草稿里的 ACP 目标与档位槽一起清空', () => {
    const { state, selectWorkspace, draftOf } = makeStore(ACP_TARGET)

    selectWorkspace(CONTAINER_WS.id, false)

    expect(draftOf().chatTarget).toBeNull()
    expect(local(state).acp).toBeNull()
  })

  it('切到容器型项目但草稿是内置模型：原样保留（内置模型在容器里照常能用）', () => {
    const { selectWorkspace, draftOf } = makeStore(BUILTIN_TARGET)

    selectWorkspace(CONTAINER_WS.id, false)

    expect(draftOf().chatTarget).toEqual(BUILTIN_TARGET)
  })

  it('切到本地工作区：ACP 目标原样保留（本地跑 ACP 是正常用法）', () => {
    const { selectWorkspace, draftOf } = makeStore(ACP_TARGET)

    selectWorkspace(LOCAL_WS.id, false)

    expect(draftOf().chatTarget).toEqual(ACP_TARGET)
  })
})

describe('newConversation：创建响应与会话清单同步', () => {
  it('WS 先到时保留同 ID 会话的位置与最新字段，并补齐草稿设置', async () => {
    const { state, api, draftOf, newConversation } = makeStore(ACP_TARGET)
    draftOf().mcpServerIds = ['mcp-files']
    const creating = newConversation(LOCAL_WS.id, undefined, ACP_TARGET)
    // 创建请求已经发出，在 await 恢复前模拟 WS 先更新清单。
    const other = { id: 'other', workspaceId: LOCAL_WS.id }
    const pushed = { ...ACP_TARGET, id: 'conv-acp', workspaceId: LOCAL_WS.id, title: '最新标题', modelId: 'model-y' }
    state.conversations = [other, pushed]

    expect(await creating).toBe('conv-acp')
    expect(api.createConversation).toHaveBeenCalledOnce()
    expect(state.conversations).toEqual([
      other,
      expect.objectContaining({ ...pushed, mcpServerIds: ['mcp-files'] })
    ])
  })
})

describe('newConversation：丢回包恢复', () => {
  // 防回归：创建已落库但响应丢失，用户换模型后仍用原 UUID，通过版本检查完成对账。
  it('首次失败后切换模型，恢复原 ID 并在绑定前同步新目标', async () => {
    const { state, api, draftOf, newConversation } = makeStore(BUILTIN_TARGET)
    api.createConversation.mockRejectedValueOnce(new Error('network'))
    expect(await newConversation(LOCAL_WS.id, undefined, BUILTIN_TARGET)).toBeNull()
    const wanted = { ...BUILTIN_TARGET, configId: 'cfg-b', modelId: 'model-b' }
    draftOf().chatTarget = wanted
    api.createConversation.mockResolvedValueOnce({
      ...BUILTIN_TARGET, id: 'session', workspaceId: LOCAL_WS.id, recoveryVersion: 'version-a',
    } as unknown as Awaited<ReturnType<typeof api.createConversation>>)
    expect(await newConversation(LOCAL_WS.id, undefined, wanted)).toBe('session')
    expect(api.createConversation.mock.calls.map(args => (args as unknown as [{ id: string }])[0].id)).toEqual(['session', 'session'])
    expect(api.setConversationTarget).toHaveBeenCalledWith('session', {
      configId: 'cfg-b', modelId: 'model-b',
    }, 'version-a')
    expect(state.conversations).toEqual([expect.objectContaining(wanted)])
  })

  it('恢复对账冲突时保留本地选择和原 UUID，下次可以继续重试', async () => {
    const { state, api, draftOf, newConversation } = makeStore(BUILTIN_TARGET)
    api.createConversation.mockResolvedValue({
      ...BUILTIN_TARGET, modelId: 'old', id: 'session', workspaceId: LOCAL_WS.id, recoveryVersion: 'version-a',
    } as unknown as Awaited<ReturnType<typeof api.createConversation>>)
    api.setConversationTarget.mockRejectedValueOnce(new Error('conflict'))
    expect(await newConversation(LOCAL_WS.id, undefined, BUILTIN_TARGET)).toBeNull()
    expect(draftOf().chatTarget).toEqual(BUILTIN_TARGET)
    expect(state.conversations).toEqual([])
    expect(await newConversation(LOCAL_WS.id, undefined, BUILTIN_TARGET)).toBe('session')
    expect(api.setConversationTarget).toHaveBeenCalledTimes(2)
  })
})

describe('newConversation：ACP 的 MCP 选择', () => {
  it('将草稿 MCP 选择提交并保留到新会话，即使服务端没有回显', async () => {
    const { state, api, draftOf, newConversation } = makeStore(ACP_TARGET)
    draftOf().mcpServerIds = ['mcp-files']

    expect(await newConversation(LOCAL_WS.id, undefined, ACP_TARGET)).toBe('conv-acp')

    expect(api.createConversation).toHaveBeenCalledWith(expect.objectContaining({
      backend: 'acp',
      configId: 'agent-a',
      mcpServerIds: ['mcp-files']
    }))
    expect(state.conversations).toEqual([
      expect.objectContaining({ id: 'conv-acp', mcpServerIds: ['mcp-files'] })
    ])
  })
})

describe('newConversation：ACP 的权限答复档', () => {
  /**
   * 防回归：新任务页选的「完全放行」必须**随创建请求**落库。
   *
   * 只建完会话再 PATCH 的话，第一轮可能在补发的请求之前就开跑，权限请求按缺省的
   * 「逐次询问」答了 —— 用户明明选了放行，却被弹卡。
   */
  it('草稿选的权限答复档随创建请求提交并保留到新会话', async () => {
    const { state, api, newConversation } = makeStore(ACP_TARGET)
    local(state).acp = {
      agentId: 'agent-a',
      loading: false,
      error: null,
      modes: null,
      thoughtLevel: null,
      mode: null,
      thought: null,
      permissionMode: 'allow'
    }

    expect(await newConversation(LOCAL_WS.id, undefined, ACP_TARGET)).toBe('conv-acp')

    expect(api.createConversation).toHaveBeenCalledWith(expect.objectContaining({
      backend: 'acp',
      configId: 'agent-a',
      acpPermissionMode: 'allow'
    }))
    expect(state.conversations).toEqual([
      expect.objectContaining({ id: 'conv-acp', acpPermissionMode: 'allow' })
    ])
  })

  it('没选过（草稿是缺省档）就不带这个字段，交给服务端缺省', async () => {
    const { api, newConversation } = makeStore(ACP_TARGET)

    await newConversation(LOCAL_WS.id, undefined, ACP_TARGET)

    expect(api.createConversation).toHaveBeenCalledWith(
      expect.not.objectContaining({ acpPermissionMode: expect.anything() })
    )
  })
})

describe('newConversation：异步创建与标签焦点隔离', () => {
  it('新会话激活时已有已就绪的空现场，标签对齐不会重新恢复历史', async () => {
    const { state, newConversation } = makeStore(ACP_TARGET)

    expect(await newConversation(LOCAL_WS.id, undefined, ACP_TARGET)).toBe('conv-acp')
    expect((state.slices as Record<string, unknown>)['conv-acp']).toEqual(expect.objectContaining({
      messages: [], loading: false, recoveryPhase: null,
    }))
    const openConversation = state.openConversation as (id: string) => void
    openConversation('conv-acp')
    expect((state.slices as Record<string, unknown>)['conv-acp']).toEqual(expect.objectContaining({
      messages: [], loading: false, recoveryPhase: null,
    }))
  })

  it('焦点未变化时正常激活新会话与工作区', async () => {
    const { state, newConversation } = makeStore(ACP_TARGET)

    expect(await newConversation(LOCAL_WS.id, undefined, ACP_TARGET)).toBe('conv-acp')
    expect(state.activeConversationId).toBe('conv-acp')
    expect(state.activeWorkspaceId).toBe(LOCAL_WS.id)
  })

  it('新 ACP 会话的档位准备完成前不切入空消息列表', async () => {
    const { state, newConversation, setAcpAgentMode } = makeStore(ACP_TARGET)
    local(state).acp = { agentId: 'agent-a', mode: 'plan', thought: 'deep' }
    let resolveMode!: (value: { ok: boolean }) => void
    setAcpAgentMode.mockImplementationOnce(() => new Promise((resolve) => {
      resolveMode = resolve
    }))

    const creating = newConversation(LOCAL_WS.id, undefined, ACP_TARGET)
    await vi.waitFor(() => expect(setAcpAgentMode).toHaveBeenCalledOnce())

    // 如果此时切入，会先显示空会话；发送准备结束并写入乐观消息后再切入。
    expect(state.activeConversationId).toBeNull()

    resolveMode({ ok: true })
    expect(await creating).toBe('conv-acp')
    expect(state.activeConversationId).toBe('conv-acp')
  })

  /**
   * 防回归：档位下发是**建会话之后**的两次 agent 往返，不能继续占着草稿标签的
   * `creating` 状态。之前 `done` 排在 `setAcpAgentMode` / `setAcpThoughtLevel` 之后，
   * 任一往返挂住 → `creating` 永远为 true → 该标签后续每次发送都被静默拦掉，
   * 用户只能刷新页面（表现为「发送没反应、也不能新建」）。
   */
  it('档位下发挂住时也要先放掉建会话的转圈', async () => {
    const { state, newConversation, setAcpAgentMode } = makeStore(ACP_TARGET)
    local(state).acp = { agentId: 'agent-a', mode: 'plan', thought: 'deep' }
    let resolveMode!: (value: { ok: boolean }) => void
    setAcpAgentMode.mockImplementationOnce(() => new Promise((resolve) => {
      resolveMode = resolve
    }))
    const done = vi.fn()

    const creating = newConversation(LOCAL_WS.id, undefined, ACP_TARGET, done, 'tab-1')
    await vi.waitFor(() => expect(setAcpAgentMode).toHaveBeenCalledOnce())

    // 会话已经落库：此时必须已经放掉 `creating`，不能等档位应答。
    expect(done).toHaveBeenCalledWith('conv-acp')

    resolveMode({ ok: true })
    expect(await creating).toBe('conv-acp')
    expect(done).toHaveBeenCalledTimes(1)
  })

  it('档位准备期间用户切走后，迟到的创建结果不抢回焦点', async () => {
    const { state, newConversation, setAcpAgentMode } = makeStore(ACP_TARGET)
    local(state).acp = { agentId: 'agent-a', mode: 'plan', thought: 'deep' }
    let resolveMode!: (value: { ok: boolean }) => void
    setAcpAgentMode.mockImplementationOnce(() => new Promise((resolve) => {
      resolveMode = resolve
    }))

    const creating = newConversation(LOCAL_WS.id, undefined, ACP_TARGET)
    await vi.waitFor(() => expect(setAcpAgentMode).toHaveBeenCalledOnce())
    state.activeConversationId = 'conv-other'
    state.activeWorkspaceId = REMOTE_WS.id

    resolveMode({ ok: true })
    expect(await creating).toBe('conv-acp')
    expect(state.activeConversationId).toBe('conv-other')
    expect(state.activeWorkspaceId).toBe(REMOTE_WS.id)
  })

  it('等待创建期间切到其他会话，响应不能把焦点和工作区切回新会话', async () => {
    const { state, api, newConversation } = makeStore(ACP_TARGET)
    let resolveCreated!: (created: Awaited<ReturnType<typeof api.createConversation>>) => void
    api.createConversation.mockImplementationOnce(() => new Promise((resolve) => {
      resolveCreated = resolve
    }))
    state.activeWorkspaceId = LOCAL_WS.id

    const creating = newConversation(LOCAL_WS.id, undefined, ACP_TARGET)
    // 用户在服务端创建会话的往返期间主动切到了远端工作区的另一个会话。
    state.activeConversationId = 'conv-other'
    state.activeWorkspaceId = REMOTE_WS.id
    resolveCreated({
      id: 'conv-acp', workspaceId: LOCAL_WS.id, backend: 'acp', configId: 'agent-a'
    })

    expect(await creating).toBe('conv-acp')
    expect(state.conversations).toEqual([
      expect.objectContaining({ id: 'conv-acp', workspaceId: LOCAL_WS.id })
    ])
    expect(state.activeConversationId).toBe('conv-other')
    expect(state.activeWorkspaceId).toBe(REMOTE_WS.id)
  })

  it('等待期间只切换工作区，也不能被创建响应切回', async () => {
    const { state, api, newConversation } = makeStore(ACP_TARGET)
    let resolveCreated!: (created: Awaited<ReturnType<typeof api.createConversation>>) => void
    api.createConversation.mockImplementationOnce(() => new Promise((resolve) => {
      resolveCreated = resolve
    }))
    state.activeWorkspaceId = LOCAL_WS.id

    const creating = newConversation(LOCAL_WS.id, undefined, ACP_TARGET)
    state.activeWorkspaceId = REMOTE_WS.id
    resolveCreated({ id: 'conv-acp', workspaceId: LOCAL_WS.id, backend: 'acp', configId: 'agent-a' })

    expect(await creating).toBe('conv-acp')
    expect(state.activeConversationId).toBeNull()
    expect(state.activeWorkspaceId).toBe(REMOTE_WS.id)
  })

  it('没选项目时不建会话，提示先选一个项目', async () => {
    const { state, api, newConversation } = makeStore(ACP_TARGET)

    const created = await newConversation(undefined, undefined, ACP_TARGET)

    expect(created).toBeNull()
    expect(api.createConversation).not.toHaveBeenCalled()
    expect(state.setError).toHaveBeenCalledWith(
      expect.stringContaining('先选择一个项目')
    )
  })

  it('创建时使用同一标签在等待期间更新的最新档位', async () => {
    const { state, api, newConversation, setAcpAgentMode, setAcpThoughtLevel } = makeStore(ACP_TARGET)
    let resolveCreated!: (created: Awaited<ReturnType<typeof api.createConversation>>) => void
    api.createConversation.mockImplementationOnce(() => new Promise((resolve) => {
      resolveCreated = resolve
    }))
    local(state).acp = { agentId: 'agent-a', mode: 'plan', thought: 'deep' }

    const creating = newConversation(LOCAL_WS.id, undefined, ACP_TARGET)
    const nextDraft = { agentId: 'agent-a', mode: 'code', thought: 'fast' }
    local(state).acp = nextDraft
    resolveCreated({ id: 'conv-acp', workspaceId: LOCAL_WS.id, backend: 'acp', configId: 'agent-a' })

    expect(await creating).toBe('conv-acp')
    expect(setAcpAgentMode).toHaveBeenCalledWith('agent-a', 'conv-acp', 'code')
    expect(setAcpThoughtLevel).toHaveBeenCalledWith('agent-a', 'conv-acp', 'fast')
    expect(local(state).acp).toBe(nextDraft)
  })
})

/**
 * 回归：**这一轮还在跑时点「编辑并重发」不能删历史**。
 *
 * `deleteMessagesFrom` 自己有「在跑就不删」的守卫，会静默早退；随后 `send` 看到会话在跑
 * 又把它塞进待发送队列 —— 结果是「历史一点没截断、消息莫名其妙排了队」，和这颗钮
 * 「从这里重新开始」的意思完全两样。按钮在跑着时本来就隐藏，这里是兜底：
 * 必须明确返回 `false`，让输入框把草稿与编辑态原样还给用户。
 */
describe('resendMessage：本轮在跑时不截断历史', () => {
  it('streaming 时直接返回 false，不删消息也不发新一轮', async () => {
    const { state } = makeStore(BUILTIN_TARGET)
    const id = 'conv-running'
    const conversation = {
      id,
      workspaceId: LOCAL_WS.id,
      backend: 'builtin',
      configId: 'cfg-a',
      modelId: 'model-a',
      title: '跑着的会话',
      createdAt: 1,
      updatedAt: 1
    }
    Object.assign(state, { conversations: [conversation], runningConversations: {} })
    const writeSlice = state.writeSlice as (
      conversationId: string,
      patch: (s: Record<string, unknown>) => Record<string, unknown>
    ) => void
    writeSlice(id, (s) => ({
      ...s,
      streaming: true,
      messages: [
        { id: 'u-1', role: 'user', parts: [{ type: 'text', text: '原来那句' }], createdAt: 1 }
      ]
    }))
    const deleteMessagesFrom = vi.fn()
    const send = vi.fn()
    Object.assign(state, { deleteMessagesFrom, send })

    const resend = state.resendMessage as (
      messageId: string,
      text: string,
      files: undefined,
      onStarted: undefined,
      scope: string
    ) => Promise<boolean>

    expect(await resend('u-1', '改过的一句', undefined, undefined, id)).toBe(false)
    expect(deleteMessagesFrom).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })
})
