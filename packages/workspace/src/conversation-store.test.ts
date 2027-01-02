/**
 * 远端工作区的会话根：**固定在本机数据目录**，不写远端 `.fizz/conversation`。
 *
 * ## 防的是什么
 *
 * 如果把会话根解析到 `workspace.path`，远端工作区的每条消息都要经 SFTP 落盘，而且
 * 主机断线后历史直接不可见；启动扫描还会尝试连 SSH。这里钉住三件事：
 * 1. `conversationRootFor` 对远端返回 `conversations/remote/<工作区 id>`；
 * 2. 启动装配能扫到这份目录（主机 / 工作区记录都不参与）；
 * 3. 本地工作区缺失目录时的兜底语义**逐字不变**。
 */
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import type { AgentWorkspace } from '@fizz/contracts/types'
import {
  conversationRootFor,
  fallbackConversationRoot,
  listRemoteConversations,
  remoteConversationRoot,
  writeConversation,
  messagesForScanAsync,
  readConversationDir,
  conversationSummary
} from './conversation-store'
import { AgentDomain } from './domain'
import { JsonStore } from './store'

/** 防回归：落盘不能把调用方的不可变快照改成会随磁盘变化的访问器。 */
it('写盘不改写消息属性，旧快照与新历史相互隔离', async () => {
  const root = fallbackConversationRoot(dataDir)
  const messages = [{ id: 'm', role: 'user' as const, createdAt: 1, parts: [] }]
  const old = { id: 'snapshot', workspaceId: 'w', title: 'old', createdAt: 1, updatedAt: 2, messages }
  await writeConversation(root, old)
  expect(Object.getOwnPropertyDescriptor(old, 'messages')?.value).toBe(messages)
  const next = { ...old, messages: [...messages, { ...messages[0], id: 'new' }] }
  await writeConversation(root, next)
  expect(old.messages).toBe(messages)
  expect(old.messages).toHaveLength(1)
})

describe('历史存储扩展性', () => {
  it('拒绝旧历史且不迁移、不删除、不用空历史覆盖', async () => {
    const root = fallbackConversationRoot(dataDir)
    const dir = join(root, 'legacy')
    await mkdir(dir, { recursive: true })
    const old = JSON.stringify({ version: 2, id: 'legacy', workspaceId: 'w', title: 'old', messageCount: 1, createdAt: 1, updatedAt: 2 })
    const body = JSON.stringify([{ id: 'old', role: 'user', parts: [{ type: 'text', text: 'keep me' }], createdAt: 1 }])
    await fs.writeFile(join(dir, 'conversation.json'), old)
    await fs.writeFile(join(dir, 'messages.json'), body)
    const conversation = (await readConversationDir(dir))!
    expect(conversationSummary(conversation)).toMatchObject({ id: 'legacy', messageCount: 1 })
    expect(() => conversation.messages).toThrow('不支持')
    await expect(writeConversation(root, conversation)).rejects.toThrow('不支持')
    expect(await readFile(join(dir, 'messages.json'), 'utf8')).toBe(body)
    expect(await readFile(join(dir, 'conversation.json'), 'utf8')).toBe(old)
    await expect(fs.access(join(dir, 'history.json'))).rejects.toThrow()
  })

  it('尚未读取正文的旧快照也不能随同路径后续写盘漂移', async () => {
    const root = fallbackConversationRoot(dataDir)
    const conversation = { id: 'unread', workspaceId: 'w', title: 'old', createdAt: 1, updatedAt: 2,
      messages: [{ id: 'old', role: 'user' as const, createdAt: 1, parts: [] }] }
    await writeConversation(root, conversation)
    const loaded = (await readConversationDir(join(root, 'unread')))!
    await writeConversation(root, { ...conversation, messages: [{ ...conversation.messages[0]!, id: 'new' }] })
    expect(loaded.messages[0]?.id).toBe('old')
  })
  it('异步检索不把扫过的历史固定到索引，失败后可以重试', async () => {
    const root = fallbackConversationRoot(dataDir)
    const conversation = { id: 'scan', workspaceId: 'w', title: 'scan', createdAt: 1, updatedAt: 2,
      messages: [{ id: 'm', role: 'user' as const, createdAt: 1, parts: [] }] }
    await writeConversation(root, conversation)
    const loaded = (await readConversationDir(join(root, 'scan')))!
    const reader = vi.spyOn(fs, 'readFile').mockRejectedValueOnce(new Error('temporary read error'))
    try {
      await expect(messagesForScanAsync(loaded)).rejects.toThrow('temporary read error')
      expect(await messagesForScanAsync(loaded)).toEqual(conversation.messages)
      expect(Object.getOwnPropertyDescriptor(loaded, 'messages')?.get).toBeTypeOf('function')
    } finally { reader.mockRestore() }
  })
  /** 防回归：取消信号传到底层异步 I/O，取消后的内容不能再解析或写回缓存。 */
  it('异步读取取消后不解析响应，重试仍能读取原始历史', async () => {
    const root = fallbackConversationRoot(dataDir)
    const conversation = { id: 'cancel-scan', workspaceId: 'w', title: 'scan', createdAt: 1, updatedAt: 2,
      messages: [{ id: 'm', role: 'user' as const, createdAt: 1, parts: [] }] }
    await writeConversation(root, conversation)
    const loaded = (await readConversationDir(join(root, 'cancel-scan')))!
    const controller = new AbortController()
    const reader = vi.spyOn(fs, 'readFile').mockImplementationOnce(async () => {
      controller.abort()
      return 'not JSON: canceled reads must not be parsed'
    })
    try {
      await expect(messagesForScanAsync(loaded, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
      expect(reader).toHaveBeenCalledWith(expect.any(String), { encoding: 'utf8', signal: controller.signal })
      expect(await messagesForScanAsync(loaded)).toEqual(conversation.messages)
    } finally { reader.mockRestore() }
  })
  it('扫描与摘要不读取消息体，元数据修改不重写消息文件', async () => {
    const root = fallbackConversationRoot(dataDir)
    const conversation = { id: 'lazy', workspaceId: 'w', title: 'old', createdAt: 1, updatedAt: 2,
      messages: [{ id: 'm', role: 'user' as const, createdAt: 1, parts: [{ type: 'text' as const, text: 'history' }] }] }
    await writeConversation(root, conversation)
    expect(JSON.parse(await fs.readFile(join(root, 'lazy', 'conversation.json'), 'utf8'))).not.toHaveProperty('messages')
    const reader = vi.spyOn(fs, 'readFile')
    try {
      const store = await JsonStore.open(dataDir)
      expect(new AgentDomain(store).listConversations()[0].messageCount).toBe(1)
      expect(reader.mock.calls.some(([path]) => String(path).endsWith('/history.json'))).toBe(false)
      const loaded = new AgentDomain(store).getConversation('lazy')!
      expect(loaded.messages).toEqual(conversation.messages)
      const writer = vi.spyOn(fs, 'writeFile')
      try {
        await writeConversation(root, { ...loaded, title: 'new' })
        expect(writer.mock.calls.some(([path]) => String(path).endsWith('/history.json.tmp'))).toBe(false)
      } finally { writer.mockRestore() }
    } finally { reader.mockRestore() }
  })
})

let dataDir: string

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'fizz-conv-'))
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

function remoteWorkspace(id = 'w1'): Pick<AgentWorkspace, 'id' | 'path' | 'remote'> {
  return { id, path: '/srv/app', remote: { hostId: 'h1' } }
}

describe('conversationRootFor', () => {
  it('远端：根在数据目录下，create=true 时建出来', async () => {
    const resolved = await conversationRootFor(remoteWorkspace(), dataDir, { create: true })

    expect(resolved.root).toBe(remoteConversationRoot(dataDir, 'w1'))
    expect(resolved.root).toBe(join(fallbackConversationRoot(dataDir), 'remote', 'w1'))
    expect(resolved.remote).toBe(true)
    // 远端根不在工作区目录里，调用方据此跳过「扫项目目录」那条路
    expect(resolved.fallback).toBe(true)
  })

  it('本地目录不在时仍退回数据目录兜底（老行为不变）', async () => {
    const resolved = await conversationRootFor(
      { id: 'w2', path: join(dataDir, 'not-there') },
      dataDir
    )

    expect(resolved.remote).toBe(false)
    expect(resolved.fallback).toBe(true)
    expect(resolved.root).toBe(fallbackConversationRoot(dataDir))
  })
})

describe('远端会话的落盘与启动装配', () => {
  it('保存后落在 conversations/remote/<工作区 id>，重启扫描能读回', async () => {
    const store = await JsonStore.open(dataDir)
    const domain = new AgentDomain(store)
    const host = domain.saveSshHost({ name: '主机', host: 'example.com', username: 'root' })
    const ws = await domain.addWorkspace({ path: '/srv/app', remote: { hostId: host.id } })

    const conversation = domain.saveConversation({ workspaceId: ws.id, title: '远端会话' })
    await store.flush()

    const dataFile = join(remoteConversationRoot(dataDir, ws.id), conversation.id, 'conversation.json')
    await expect(readFile(dataFile, 'utf8')).resolves.toContain('远端会话')

    // 主机被删 / 断线都只是「这一轮跑不了」，历史照旧读得回来
    domain.deleteSshHost(host.id)
    await store.flush()
    const reopened = await JsonStore.open(dataDir)
    const reloaded = new AgentDomain(reopened)

    expect(reloaded.getConversation(conversation.id)?.title).toBe('远端会话')
    expect(reloaded.getWorkspace(ws.id)?.remote?.hostId).toBe(host.id)
    expect((await listRemoteConversations(dataDir)).map((c) => c.id)).toContain(conversation.id)
    await reopened.flush()
  })

  /**
   * 防回归：`pinnedAt` 在 `ConversationDataFile` 的**白名单**里（写盘 / 读盘各一处），
   * 漏一处就是「重启后置顶全没了」；另外置顶不能刷新 `updatedAt`（它只是排序动作），
   * 否则取消置顶的会话会掉到列表很下面。
   */
  it('置顶时间随会话落盘、重启后读回，且不动 updatedAt', async () => {
    const store = await JsonStore.open(dataDir)
    const domain = new AgentDomain(store)
    const projectDir = join(dataDir, 'pin-proj')
    await mkdir(projectDir, { recursive: true })
    const ws = await domain.addWorkspace({ path: projectDir })
    const conversation = domain.saveConversation({ workspaceId: ws.id, title: '要钉住的' })

    const pinned = domain.setConversationPinned(conversation.id, true)
    expect(typeof pinned.pinnedAt).toBe('number')
    expect(pinned.updatedAt).toBe(conversation.updatedAt)
    await store.flush()

    const reopened = await JsonStore.open(dataDir)
    const reloaded = new AgentDomain(reopened)
    expect(reloaded.getConversation(conversation.id)?.pinnedAt).toBe(pinned.pinnedAt)

    // 取消置顶 = 清字段（落盘丢弃 undefined），重启后回到「没钉过」
    reloaded.setConversationPinned(conversation.id, false)
    await reopened.flush()
    const third = await JsonStore.open(dataDir)
    expect(new AgentDomain(third).getConversation(conversation.id)?.pinnedAt).toBeUndefined()
    await third.flush()
  })

  it('writeConversation 写进远端根后，listRemoteConversations 立刻能扫到', async () => {    const { root } = await conversationRootFor(remoteWorkspace('w9'), dataDir, { create: true })
    await writeConversation(root, {
      id: 'c9',
      workspaceId: 'w9',
      title: '手写会话',
      messages: [],
      createdAt: 1,
      updatedAt: 2
    })

    const found = await listRemoteConversations(dataDir)
    expect(found.map((c) => c.id)).toEqual(['c9'])
  })
})
