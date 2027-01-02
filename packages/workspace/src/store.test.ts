/** 防回归：旧 ACP 自动记住策略必须从磁盘迁移清除，保留预设、旧类型与其他启动配置。 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NATIVE_HISTORY } from './native-history'
import { JsonStore } from './store'
import { AgentDomain } from './domain'
import * as conversationFiles from './conversation-store'

let dir: string
let store: JsonStore | undefined
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'fizz-acp-migration-')); store = undefined })
afterEach(async () => { await store?.flush(); await rm(dir, { recursive: true, force: true }) })

it('Pi 原生状态随消息原子重开，不进客户端 JSON，也不接受同名 JSON 注入', async () => {
  store = await JsonStore.open(dir)
  const domain = new AgentDomain(store)
  const { id: workspaceId } = await domain.addWorkspace({ path: dir })
  const { id } = domain.saveConversation({ workspaceId, title: 'pi' })
  const base = { role: 'assistant' as const, createdAt: 1, parts: [] }
  domain.appendMessages(id, [{ ...base, id: 'trusted', [NATIVE_HISTORY]: { session: 'private', messages: [], custom: [] } },
    { ...base, id: 'untrusted', ...JSON.parse('{"_piTurn":"forged"}') }])
  await store.flush()
  store = await JsonStore.open(dir)
  const messages = new AgentDomain(store).getConversation(id)!.messages
  expect(messages[0]![NATIVE_HISTORY]).toEqual({ session: 'private', messages: [], custom: [] })
  expect(messages[1]![NATIVE_HISTORY]).toBeUndefined()
  expect(JSON.stringify(messages)).not.toContain('private')
})

it('v9 迁移丢弃引擎选择与百分比压缩偏好，保留无关设置且幂等', async () => {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'agent-core.json'), JSON.stringify({
    version: 8,
    prefs: {
      'fizz.web.builtinEngine': 'native',
      'fizz.web.compactionThreshold': '70',
      'fizz.web.compactionTarget': '40',
      'fizz.web.maxRetries': '7',
      'fizz.web.compactionMaxOutputTokens': '1024',
      'fizz.web.compactionSafetyMargin': '512'
    }
  }))
  store = await JsonStore.open(dir)
  const prefs = new AgentDomain(store).getPrefs()
  expect(prefs).toMatchObject({
    'fizz.web.maxRetries': '7',
    'fizz.web.compactionMaxOutputTokens': '1024'
  })
  expect(prefs).not.toHaveProperty('fizz.web.compactionSafetyMargin')
  expect(prefs).not.toHaveProperty('fizz.web.builtinEngine')
  expect(prefs).not.toHaveProperty('fizz.web.compactionThreshold')
  expect(prefs).not.toHaveProperty('fizz.web.compactionTarget')
  await store.flushCore()
  store = await JsonStore.open(dir)
  const reopened = new AgentDomain(store)
  expect(reopened.getPrefs()).toEqual(prefs)
  expect(JSON.parse(await readFile(join(dir, 'agent-core.json'), 'utf8')).version).toBe(10)
})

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
