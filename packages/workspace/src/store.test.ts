/** 防回归：旧 ACP 自动记住策略必须从磁盘迁移清除，保留预设、旧类型与其他启动配置。 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JsonStore } from './store'
import { AgentDomain } from './domain'
import * as conversationFiles from './conversation-store'

let dir: string
let store: JsonStore | undefined
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'fizz-acp-migration-')); store = undefined })
afterEach(async () => { await store?.flush(); await rm(dir, { recursive: true, force: true }) })

/** 防回归：不同会话不互相堵写盘；同一会话合批不能跨确认 / 删除屏障。 */
describe('会话写盘调度', () => {
  it('一个会话写盘阻塞时另一会话仍可完成', async () => {
    store = await JsonStore.open(dir)
    const domain = new AgentDomain(store)
    const workspace = await domain.addWorkspace({ path: dir })
    const a = domain.saveConversation({ workspaceId: workspace.id, title: 'a' })
    const b = domain.saveConversation({ workspaceId: workspace.id, title: 'b' })
    await store.flush()
    let unblock!: () => void
    const blocked = new Promise<void>(resolve => { unblock = resolve })
    const finished: string[] = []
    const writer = vi.spyOn(conversationFiles, 'writeConversation').mockImplementation(async (_root, conversation) => {
      if (conversation.id === a.id) await blocked
      finished.push(conversation.id)
    })
    try {
      store.writeConversation(a)
      const confirmation = store.flushConversation(b.id)
      await vi.waitFor(() => expect(finished).toEqual([b.id]), { timeout: 100 })
      await confirmation
    } finally { unblock(); await store.flush(); writer.mockRestore() }
  })

  it('连续修改合并为最新值，确认与删除不被后来的写入穿过', async () => {
    store = await JsonStore.open(dir)
    const domain = new AgentDomain(store)
    const workspace = await domain.addWorkspace({ path: dir })
    const c = domain.saveConversation({ workspaceId: workspace.id, title: 'initial' })
    await store.flush()
    const events: string[] = []
    const writer = vi.spyOn(conversationFiles, 'writeConversation').mockImplementation(async (_root, conversation) => { events.push(conversation.title) })
    const remover = vi.spyOn(conversationFiles, 'removeConversationDir').mockImplementation(async () => { events.push('delete') })
    try {
      store.writeConversation({ ...c, title: 'one' })
      store.writeConversation({ ...c, title: 'two' })
      const confirmed = store.flushConversation(c.id)
      store.writeConversation({ ...c, title: 'three' })
      store.deleteConversationFiles(c)
      store.writeConversation({ ...c, title: 'four' })
      await confirmed
      await store.flush()
      expect(events).toEqual(['two', 'initial', 'three', 'delete', 'delete', 'four'])
    } finally { writer.mockRestore(); remover.mockRestore() }
  })
})

/** 防回归：外部历史投递前的 pending 写盘失败必须上抛，不能被普通后台写盘的日志策略吞掉。 */
describe('会话投递账本写盘确认', () => {
  it('写盘失败可见，写队列仍可继续；成功后重读能看到 pending', async () => {
    store = await JsonStore.open(dir)
    const domain = new AgentDomain(store)
    const workspace = await domain.addWorkspace({ path: dir })
    const conversation = domain.saveConversation({ workspaceId: workspace.id, backend: 'acp', configId: 'agent' })
    domain.updateAcpBinding(conversation.id, 'agent', { sessionId: 'session', pending: true })
    await store.flush()
    const writer = vi.spyOn(conversationFiles, 'writeConversation').mockRejectedValueOnce(new Error('disk full'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      await expect(store.flushConversation(conversation.id)).rejects.toThrow('disk full')
      await store.flushConversation(conversation.id)
      const loaded = new AgentDomain(await JsonStore.open(dir)).getConversation(conversation.id)!
      expect(loaded.acpBindings).toEqual([{ agentId: 'agent', sessionId: 'session', pending: true }])
    } finally {
      writer.mockRestore()
      log.mockRestore()
    }
  })
})

describe('ACP 配置兼容', () => {
  it('旧客户端传来的 allowStrategy 不能重新落盘；编辑仍保留旧 pi 类型', async () => {
    store = await JsonStore.open(dir)
    const domain = new AgentDomain(store)
    const legacyInput = { name: 'Pi', command: 'wrapper', type: 'pi' as const, allowStrategy: 'always' }
    const created = domain.saveAcpAgent(legacyInput)
    expect(created).not.toHaveProperty('allowStrategy')
    const updated = domain.saveAcpAgent({ id: created.id, name: 'Pi renamed', command: 'wrapper' })
    expect(updated.type).toBe('pi')
    expect(updated).not.toHaveProperty('allowStrategy')
    await store.flush()
    store = await JsonStore.open(dir)
    expect(store.snapshot().acpAgents[0]).not.toHaveProperty('allowStrategy')
  })
})

/**
 * 防回归：内置插件「上下文注入」的 id 从 `system-prompt` 改成 `context-injection`，
 * 而 id 是启停状态与设置项取值的主键 —— 读盘时不搬旧键的话，用户填好的提示词正文、
 * 勾掉的开关会静默消失（插件回到出厂默认，且界面上看不出「丢过东西」）。
 */
describe('插件 id 改名迁移', () => {
  const LEGACY = 'system-prompt'
  const CURRENT = 'context-injection'

  /** 直接落一份「旧代码写的」数据文件：这些键只有老版本会写 */
  async function seedLegacy(raw: Record<string, unknown>): Promise<void> {
    await writeFile(join(dir, 'agent-core.json'), JSON.stringify(raw), 'utf8')
  }

  it('旧回溯插件停用状态迁移到内置 MCP，外部读取必须另行授权', async () => {
    await seedLegacy({ version: 5, globalPluginSettings: { disabled: ['conversation-history', 'rtk'] } })
    store = await JsonStore.open(dir)
    const domain = new AgentDomain(store)
    expect(domain.getHistoryMcp()).toEqual({ builtin: false, acp: false })
    expect(domain.getGlobalPluginSettings().disabled).toEqual(['rtk'])
    domain.saveHistoryMcp({ builtin: true, acp: true })
    expect(domain.getHistoryMcp()).toEqual({ builtin: true, acp: true })
  })

  it('设置项取值、密钥、项目与全局的启停状态都搬到新 id', async () => {
    await seedLegacy({
      version: 4,
      pluginValues: { [LEGACY]: { prompt: '始终用中文回答' } },
      pluginSecrets: { [LEGACY]: { token: 'enc:v1:a:b:c' } },
      pluginSettings: { ws1: { disabled: [LEGACY, 'other'] } },
      globalPluginSettings: { disabled: [LEGACY] }
    })
    store = await JsonStore.open(dir)
    const data = store.snapshot()
    expect(data.pluginValues[CURRENT]).toEqual({ prompt: '始终用中文回答' })
    expect(data.pluginValues).not.toHaveProperty(LEGACY)
    expect(data.pluginSecrets[CURRENT]).toEqual({ token: 'enc:v1:a:b:c' })
    expect(data.pluginSecrets).not.toHaveProperty(LEGACY)
    expect(data.pluginSettings.ws1.disabled).toEqual([CURRENT, 'other'])
    expect(data.globalPluginSettings.disabled).toEqual([CURRENT])
  })

  it('新 id 已经有值时以新值为准，旧键丢掉且启停清单不重复', async () => {
    await seedLegacy({
      version: 4,
      pluginValues: { [LEGACY]: { prompt: '旧的' }, [CURRENT]: { prompt: '新的' } },
      pluginSettings: { ws1: { disabled: [LEGACY, CURRENT] } }
    })
    store = await JsonStore.open(dir)
    const data = store.snapshot()
    expect(data.pluginValues[CURRENT]).toEqual({ prompt: '新的' })
    expect(data.pluginValues).not.toHaveProperty(LEGACY)
    expect(data.pluginSettings.ws1.disabled).toEqual([CURRENT])
  })

  it('落盘再读回仍然只有新 id（迁移是幂等的，不会每次打开都改出新东西）', async () => {
    await seedLegacy({ version: 4, pluginValues: { [LEGACY]: { prompt: '始终用中文回答' } } })
    store = await JsonStore.open(dir)
    await store.flush()
    store = await JsonStore.open(dir)
    expect(store.snapshot().pluginValues).toEqual({ [CURRENT]: { prompt: '始终用中文回答' } })
  })
})

/**
 * 防回归：会话文件跟着项目目录走，但里头写的是**创建时**的 `workspaceId`。项目 id 变过
 * （换数据目录 / 重装 / 数据文件被重置）之后，不认领的话这批会话永远挂「已删除的项目」，
 * 每次启动都被扫回来占满侧栏 —— 侧栏平铺之后就成了「重开一次冒一批」。
 */
describe('装载时认领目录里旧 workspaceId 的会话', () => {
  const LIVE = 'live-workspace'
  const REMOVED = 'removed-workspace'
  const GHOST = 'ghost-workspace'
  const LEGACY_BACKEND = '{"version":1,"backend":"custom"}'

  /** 在 `<数据目录>/<项目名>/.fizz/conversation/<会话 id>/` 落一份会话文件 */
  async function seedConversation(
    projectName: string,
    conversationId: string,
    workspaceId: string
  ): Promise<string> {
    const project = join(dir, projectName)
    const conversationDir = join(project, '.fizz', 'conversation', conversationId)
    await mkdir(conversationDir, { recursive: true })
    await writeFile(
      join(conversationDir, 'conversation.json'),
      JSON.stringify({
        version: 1,
        id: conversationId,
        workspaceId,
        title: '旧会话',
        messages: [],
        createdAt: 1,
        updatedAt: 2
      }),
      'utf8'
    )
    // 配置里留一个「重写就会被抹掉」的后端取值：认领只该动 conversation.json
    await writeFile(join(conversationDir, 'config.json'), LEGACY_BACKEND, 'utf8')
    return project
  }

  async function seedWorkspaces(
    projects: { id: string; name: string; path: string; removedAt?: number }[]
  ): Promise<void> {
    await writeFile(
      join(dir, 'agent-core.json'),
      JSON.stringify({
        version: 5,
        workspaces: projects.map((project) => ({ ...project, createdAt: 1, updatedAt: 1 }))
      }),
      'utf8'
    )
  }

  it('目录里的会话归给该目录的工作区，并回写 conversation.json', async () => {
    const project = await seedConversation('demo', 'conv-1', GHOST)
    await seedWorkspaces([{ id: LIVE, name: 'demo', path: project }])

    store = await JsonStore.open(dir)
    expect(store.snapshot().conversations.find((c) => c.id === 'conv-1')?.workspaceId).toBe(LIVE)

    const onDisk = JSON.parse(
      await readFile(join(project, '.fizz', 'conversation', 'conv-1', 'conversation.json'), 'utf8')
    ) as { workspaceId: string }
    expect(onDisk.workspaceId).toBe(LIVE)
    // 模型配置原样不动（这里写成 `custom`：真重写过就会被规范化成 builtin）
    expect(
      await readFile(join(project, '.fizz', 'conversation', 'conv-1', 'config.json'), 'utf8')
    ).toBe(LEGACY_BACKEND)
  })

  it('属于软删项目的会话保持原样（同一个目录加回来还要原样接上）', async () => {
    const project = await seedConversation('gone', 'conv-2', REMOVED)
    await seedWorkspaces([{ id: REMOVED, name: 'gone', path: project, removedAt: 3 }])

    store = await JsonStore.open(dir)
    expect(store.snapshot().conversations.find((c) => c.id === 'conv-2')?.workspaceId).toBe(REMOVED)
  })

  it('认领幂等：再开一次不会重复改写，归属仍是当前工作区', async () => {
    const project = await seedConversation('demo', 'conv-3', GHOST)
    await seedWorkspaces([{ id: LIVE, name: 'demo', path: project }])

    store = await JsonStore.open(dir)
    await store.flush()
    store = await JsonStore.open(dir)
    const conversations = store.snapshot().conversations
    expect(conversations.filter((c) => c.id === 'conv-3')).toHaveLength(1)
    expect(conversations.find((c) => c.id === 'conv-3')?.workspaceId).toBe(LIVE)
  })
})
