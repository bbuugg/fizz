/**
 * 回归：**视图边界上，动作必须带着「本标签的会话」下去**。
 *
 * ## 防的是什么
 *
 * 用户报的现象：分屏两个标签、各用不同模型，点哪个标签两个模型 pill 就一起变成哪个。
 * 根因在 store 里的「焦点会话 == 唯一一份现场」假设 —— 详见 `agentAppFrom` 的说明。
 *
 * store 那层已经改成了按会话取（`scopedSettingsOf` + 各动作的 `scope` 参数）；这一层
 * 钉住的是**投影时真的把 id 传下去了**：漏掉任何一个，界面看着正常、分屏时就会把
 * 消息 / 停止 / 队列 / 签出作用到焦点标签上。
 *
 * 同时防止工作区读回全局焦点，导致分支 / 本地远端标识与文件操作串到其他标签。
 * 还要保证切换焦点 / 其它会话流式更新不发布新视图快照，而本标签的消息、运行态与配置照常更新。
 * 这里只测投影函数本身（纯函数，不渲染 hook），store 用 Proxy 假件：读到的每个方法
 * 都是记录调用的桩，于是「传了什么参数」一目了然。
 */
import { describe, expect, it } from 'vitest'
import type { AgentStore } from '@fizz/agent-kit/shared/lib/stores/agent-store'
import { agentAppFrom, createAgentAppViewSnapshot, createAgentShellSnapshot, sameAgentAppView } from './useAgentApp'

it('外壳订阅忽略流式切片，但连接、焦点、草稿与权限变化正常发布', () => {
  const base = { slices: {}, runningConversations: {}, activeConversationId: null, permissionMode: 'confirm',
    sessionIdsByTab: {}, localSessions: {}, connected: false } as unknown as AgentStore
  const snapshot = createAgentShellSnapshot()
  expect(snapshot(base)).toBe(base)
  expect(snapshot({ ...base, slices: {}, runningConversations: { a: true } })).toBe(base)
  for (const extra of [{ activeConversationId: 'changed' }, { permissionMode: 'full' as const },
    { localSessions: {} }, { connected: true }]) {
    const next = { ...base, ...extra }
    expect(snapshot(next)).toBe(next)
    snapshot(base)
  }
})

const VIEW = 'conv-b'

/** 这个视图那条会话的运行时现场 */
const SLICE_B = {}

/** 这个视图的现场（非焦点会话 → 按它自己那条会话派生出来的那份） */
const SCOPED = {
  chatTarget: {
    configId: 'cfg-b',
    modelId: 'model-b',
    backend: 'builtin' as const
  },
  reasoningEffort: 'high',
  mcpServerIds: ['mcp-x'],
  browserSettings: null
}

function makeStore(extra: Record<string, unknown> = {}) {
  const calls: Array<{ fn: string; args: unknown[] }> = []
  const overrides: Record<string, unknown> = {
    // 投影时会就地查表 / 迭代的几个集合：给空的真数组，别让 stub 顶上去
    slices: { [VIEW]: SLICE_B },
    conversations: [],
    workspaces: [],
    models: [],
    acpAgents: [],
    mcpServers: [],
    runningConversations: {},
    browserInstalled: false,
    getApi: () => ({}),
    scopedSettingsOf: () => SCOPED,
    ...extra
  }
  const store = new Proxy(
    {},
    {
      get(_target, key: string) {
        if (key in overrides) return overrides[key]
        // 其余一律当「记录调用」的桩：`app.send(...)` → stub('send', args)
        return (...args: unknown[]) => {
          calls.push({ fn: key, args })
        }
      }
    }
  ) as unknown as AgentStore

  const argsOf = (fn: string): unknown[] => {
    const hit = calls.find((c) => c.fn === fn)
    if (!hit) throw new Error(`没有调用 ${fn}`)
    return hit.args
  }
  return { store, argsOf, calls }
}

describe('agentAppFrom：读的是本视图那条会话的现场', () => {
  it('两个空会话按标签分别投影工作区 / 创建状态 / 存档地址，动作带上草稿身份', () => {
    const { store, argsOf } = makeStore({
      sessionIdsByTab: { a: 'unique-a', b: 'unique-b' },
      localSessions: {
        'unique-a': { workspaceId: 'ws-a', acp: null, persistence: 'creating', sessionId: 'unique-a' },
        'unique-b': { workspaceId: null, acp: { agentId: 'agent' }, persistence: 'local', sessionId: 'unique-b',
          settings: { ...SCOPED, chatTarget: { backend: 'acp', configId: 'agent' } } },
      },
    })
    const a = agentAppFrom(store, null, 'a')
    const b = agentAppFrom(store, null, 'b')
    expect(a.activeWorkspaceId).toBe('ws-a')
    expect(b.activeWorkspaceId).toBeNull()
    expect(a.creatingConversation).toBe(true)
    expect(b.creatingConversation).toBe(false)
    expect(a.sessionId).not.toBe(b.sessionId)
    b.setChatTarget(SCOPED.chatTarget)
    b.setMcpServerIds(['mcp-b'])
    b.setReasoningEffort('low')
    b.saveBrowserSettings({ enabled: true })
    b.selectWorkspace('ws-b', false)
    const acp = b.acpFor()
    void acp.setMode('code')
    void acp.setThought('high')
    void acp.setOption('sandbox', true)
    acp.setPermission('allow')
    expect(b).not.toHaveProperty('setDraftAcpMode')
    void b.send('hello')
    expect(argsOf('setChatTarget')).toEqual([SCOPED.chatTarget, null, 'b'])
    expect(argsOf('setMcpServerIds')).toEqual([['mcp-b'], null, 'b'])
    expect(argsOf('setReasoningEffort')).toEqual(['low', null, 'b'])
    expect(argsOf('setBrowserSettings')).toEqual([{ enabled: true }, null, 'b'])
    expect(argsOf('selectDraftWorkspace')).toEqual(['b', 'ws-b'])
    expect(argsOf('setDraftAcpMode')).toEqual(['code', 'b'])
    expect(argsOf('setDraftAcpThought')).toEqual(['high', 'b'])
    expect(argsOf('setDraftAcpOption')).toEqual(['sandbox', true, 'b'])
    expect(argsOf('setDraftAcpPermissionMode')).toEqual(['allow', 'b'])
    expect(acp.needsProbe).toBe(false)
    expect(argsOf('send')).toEqual(['hello', undefined, undefined, null, 'b'])
  })
  it('工作区随本视图会话走，切换焦点不会改变远端工作区', () => {
    const local = { id: 'local', path: '/local' }
    const remote = { id: 'remote', path: '/remote', remote: { hostId: 'ssh-b' } }
    const extra = {
      workspaces: [local, remote],
      conversations: [{ id: VIEW, workspaceId: remote.id }],
      activeWorkspaceId: local.id
    }
    const { store } = makeStore(extra)
    expect(agentAppFrom(store, VIEW).activeWorkspaceId).toBe(remote.id)
    expect(agentAppFrom(store, VIEW).activeWorkspace).toBe(remote)
    const { store: refocused } = makeStore({ ...extra, activeWorkspaceId: 'another-focus' })
    expect(agentAppFrom(refocused, VIEW).activeWorkspace).toBe(remote)
    expect(agentAppFrom(refocused, null).activeWorkspaceId).toBe('another-focus')
  })

  it('模型 / 思考强度 / MCP 取 scoped 那份，不是全局那份', () => {
    const { store } = makeStore()
    const app = agentAppFrom(store, VIEW)

    expect(app.chatTarget).toEqual(SCOPED.chatTarget)
    expect(app.reasoningEffort).toBe('high')
    expect(app.mcpServerIds).toEqual(['mcp-x'])
  })

  it('activeConversationId 就是本视图的会话（标签内「我是不是当前会话」的判断才不会错）', () => {
    const { store } = makeStore()
    expect(agentAppFrom(store, VIEW).activeConversationId).toBe(VIEW)
  })

  it('会话清单尚未加载时，不回落到焦点工作区', () => {
    const { store } = makeStore({
      activeWorkspaceId: 'focus-workspace',
      workspaces: [{ id: 'focus-workspace', path: '/focus' }]
    })
    expect(agentAppFrom(store, VIEW).activeWorkspaceId).toBe('')
    expect(agentAppFrom(store, VIEW).activeWorkspace).toBeNull()
    expect(agentAppFrom(store, null).activeWorkspaceId).toBe('focus-workspace')
  })
})

describe('sameAgentAppView：隐藏标签只响应自己的现场变化', () => {
  it('无关切片更新在投影前短路，不反复派生所有字段', () => {
    let projections = 0
    const { store } = makeStore({ getApi: () => null, scopedSettingsOf: () => { projections++; return SCOPED } })
    // 真 store 的根字段可枚举，模拟它的更新方式。
    const base = { localSessions: {}, sessionIdsByTab: {}, ...Object.fromEntries(['slices', 'conversations', 'workspaces', 'models', 'acpAgents',
      'mcpServers', 'runningConversations', 'getApi', 'scopedSettingsOf'].map(key => [key, store[key as keyof AgentStore]])) } as unknown as AgentStore
    const snapshot = createAgentAppViewSnapshot(VIEW)
    const first = snapshot(base)
    snapshot({ ...base, slices: { ...base.slices, other: {} as never } })
    expect(projections).toBe(1)
    expect(snapshot({ ...base, localSessions: { other: {} as never }, sessionIdsByTab: { tab: 'other' } })).toBe(first)
    expect(snapshot({ ...base, runningConversations: { other: true } })).toBe(first)
    expect(projections).toBe(1)
  })
  it('忽略别的会话切片与全局运行集合，但保留本会话现场变化', () => {
    const shared = {
      slices: { [VIEW]: SLICE_B },
      conversations: [],
      workspaces: [],
      models: [],
      acpAgents: [],
      mcpServers: [],
      getApi: () => null,
      scopedSettingsOf: () => ({
        ...SCOPED,
        chatTarget: SCOPED.chatTarget ? { ...SCOPED.chatTarget } : null,
        mcpServerIds: [...SCOPED.mcpServerIds],
      }),
    }
    const before = agentAppFrom(makeStore({
      ...shared,
      runningConversations: {},
    }).store, VIEW)
    const unrelated = agentAppFrom(makeStore({
      ...shared,
      slices: { ...shared.slices, 'conv-other': { streaming: true } },
      runningConversations: { 'conv-other': true },
    }).store, VIEW)
    const ownChange = agentAppFrom(makeStore({
      ...shared,
      slices: { [VIEW]: { streaming: true } },
      runningConversations: {},
    }).store, VIEW)

    expect(sameAgentAppView(before, unrelated)).toBe(true)
    expect(sameAgentAppView(before, ownChange)).toBe(false)
  })

  it('缓存同一快照与无关会话更新，本会话消息 / 运行态 / 模型变化仍发布', () => {
    const base = makeStore({ getApi: () => null }).store
    const snapshot = createAgentAppViewSnapshot(VIEW, 'chat:1')
    const before = snapshot(base)
    expect(snapshot(base)).toBe(before)
    const update = (extra: Record<string, unknown>) => new Proxy(base, {
      get(target, key: string) { return key in extra ? extra[key] : Reflect.get(target, key) },
    })
    const refocused = update({ activeConversationId: 'conv-other', activeWorkspaceId: 'other-workspace' })
    expect(snapshot(refocused)).toBe(before)
    expect(snapshot(update({ slices: { [VIEW]: SLICE_B, other: { streaming: true } } }))).toBe(before)
    expect(snapshot(update({ runningConversations: { other: true } }))).toBe(before)
    const running = snapshot(update({ runningConversations: { [VIEW]: true } }))
    expect(running).not.toBe(before)
    expect(running.runningConversations[VIEW]).toBe(true)
    const messages = snapshot(update({ slices: { [VIEW]: { messages: [{ id: 'new-message' }] } } }))
    expect(messages).not.toBe(before)
    expect(messages.messages[0]?.id).toBe('new-message')
    const model = snapshot(update({ scopedSettingsOf: () => ({ ...SCOPED, chatTarget: { ...SCOPED.chatTarget, configId: 'new' } }) }))
    expect(model.chatTarget?.configId).toBe('new')
  })

  it('两个相同设置的草稿仍保留各自动作身份', () => {
    const { store, calls } = makeStore({
      getApi: () => null,
      sessionIdsByTab: {}, localSessions: {},
    })
    const a = createAgentAppViewSnapshot(null, 'chat:a')(store)
    const b = createAgentAppViewSnapshot(null, 'chat:b')(store)
    a.send('a')
    b.send('b')
    expect(calls.filter((call) => call.fn === 'send').map((call) => call.args[4])).toEqual(['chat:a', 'chat:b'])
  })
})

describe('agentAppFrom：写动作带上本视图的 id', () => {
  it('改现场：setter 都带视图 id', () => {
    const { store, argsOf } = makeStore()
    const app = agentAppFrom(store, VIEW)

    app.setChatTarget(SCOPED.chatTarget)
    app.setReasoningEffort('low')
    app.setMcpServerIds(['mcp-y'])

    expect(argsOf('setChatTarget')[1]).toBe(VIEW)
    expect(argsOf('setReasoningEffort')[1]).toBe(VIEW)
    expect(argsOf('setMcpServerIds')[1]).toBe(VIEW)
  })

  it('发送 / 停止 / 插话带视图 id（否则非焦点标签发的消息插进焦点会话）', () => {
    const { store, argsOf } = makeStore()
    const app = agentAppFrom(store, VIEW)

    app.send('hi')
    app.stop()
    app.steer('插一句')

    // send(text, files, onStarted, scope)
    expect(argsOf('send')[3]).toBe(VIEW)
    // stop(scope)
    expect(argsOf('stop')[0]).toBe(VIEW)
    // steer(text, files, onStarted, scope)
    expect(argsOf('steer')[3]).toBe(VIEW)
  })

  it('显式目标工作区不改来源标签，能力探测仍绑定来源会话', () => {
    const { store, argsOf } = makeStore({
      sessionIdsByTab: { a: 'first' },
      localSessions: { first: { sessionId: 'first', persistence: 'local', acp: null,
        settings: { ...SCOPED, chatTarget: { backend: 'acp', configId: 'agent' } } } },
    })
    const app = agentAppFrom(store, null, 'a')
    app.selectWorkspace('ws-new', false, 'b')
    void app.acpFor().probe?.()
    expect(argsOf('selectDraftWorkspace')).toEqual(['b', 'ws-new'])
    expect(argsOf('probeDraftAcp')).toEqual(['agent', undefined, 'a'])
  })

  it('权限档也带视图 id', () => {
    const { store, argsOf } = makeStore({ conversations: [{ id: VIEW, backend: 'acp', configId: 'agent' }] })
    const app = agentAppFrom(store, VIEW)

    app.setPermissionMode('full')
    app.acpFor().setPermission('allow')

    expect(argsOf('setPermissionMode')[1]).toBe(VIEW)
    expect(argsOf('setAcpPermissionMode')[1]).toBe(VIEW)
  })

  it('队列 / 消息 / 签出 / 队列泵都带视图 id', () => {
    const { store, argsOf } = makeStore()
    const app = agentAppFrom(store, VIEW)

    app.pump()
    app.sendQueuedMessage('q1')
    app.deleteMessage('m1')
    app.forkConversation('m1')

    // pump(scope)
    expect(argsOf('pump')[0]).toBe(VIEW)
    // sendQueuedMessage(id, scope)
    expect(argsOf('sendQueuedMessage')[1]).toBe(VIEW)
    // deleteMessage(messageId, scope)
    expect(argsOf('deleteMessage')[1]).toBe(VIEW)
    // forkConversation(upToMessageId, opts, scope)
    expect(argsOf('forkConversation')[2]).toBe(VIEW)
  })
})

describe('agentAppFrom：新对话页', () => {
  it('id 为 null 时把 null 传下去（建新会话），不回落到焦点会话', () => {
    const { store, argsOf } = makeStore()
    const app = agentAppFrom(store, null)

    app.send('hi')
    expect(argsOf('send')[3]).toBeNull()
    expect(app.activeConversationId).toBeNull()
  })
})
