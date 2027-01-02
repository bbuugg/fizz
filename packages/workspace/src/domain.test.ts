/**
 * 远端工作区的登记 / 重命名规则。
 *
 * ## 防的是什么
 *
 * `addWorkspace` 是**逐字段重建整条记录**，而重命名（PATCH）只传 `id + path + name`：
 * 漏带 `remote` 会把远端工作区静默降级成本地工作区（之后工具开始操作本机同名路径）；
 * 去重只按 `path` 时，同名的本机目录与远端目录会互相顶掉记录。
 *
 * 这里的用例钉住三件事：远端标记存活、`(hostId, path)` 去重、以及远端与
 * worktree / 容器的互斥。
 */
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JsonStore } from './store'
import { AgentDomain, normalizeModelEntries, sameWorkspacePath } from './domain'
import { NATIVE_HISTORY, type NativeHistory } from './native-history'
import { acpAgentKey } from '@fizz/acp/identity'
import * as conversationHistory from './conversation-store'

let dataDir: string
let store: JsonStore
let domain: AgentDomain

/** 防回归：分阶段正文搜索不重复标题，取消时停止后续历史读取。 */
describe('可取消的会话正文搜索', () => {
  it('正文阶段跳过标题匹配的会话，只返回正文命中', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const title = domain.saveConversation({ workspaceId: workspace.id, title: 'needle title' })
    const body = domain.saveConversation({ workspaceId: workspace.id, title: 'other' })
    domain.appendMessages(body.id, [{ id: 'm', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'needle body' }] }])
    const reader = vi.spyOn(conversationHistory, 'messagesForScanAsync')
    try {
      const hits = await domain.searchConversations('needle', 20, { scope: 'messages' })
      expect(hits).toEqual([expect.objectContaining({ conversationId: body.id, where: 'message' })])
      expect(reader.mock.calls.some(([conversation]) => conversation.id === title.id)).toBe(false)
    } finally { reader.mockRestore() }
  })
  it('已经取消的查询不读任何历史', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    domain.saveConversation({ workspaceId: workspace.id, title: 'other' })
    const reader = vi.spyOn(conversationHistory, 'messagesForScanAsync')
    const controller = new AbortController()
    controller.abort()
    try {
      await expect(domain.searchConversations('needle', 20, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
      expect(reader).not.toHaveBeenCalled()
    } finally { reader.mockRestore() }
  })
  it('热缓存大历史扫描也让出事件循环，取消后不继续遍历', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    domain.saveConversation({ workspaceId: workspace.id, title: 'cached' })
    const messages = Array.from({ length: 10_000 }, (_, i) => ({ id: `m${i}`, role: 'user' as const, createdAt: i, parts: [] }))
    const reader = vi.spyOn(conversationHistory, 'messagesForScanAsync').mockResolvedValue(messages)
    const controller = new AbortController()
    try {
      const pending = domain.searchConversations('needle', 20, { signal: controller.signal })
      setImmediate(() => controller.abort())
      await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
      expect(reader).toHaveBeenCalledTimes(1)
    } finally { reader.mockRestore() }
  })
  it('读取期间取消后不扫描结果、不再打开下一份历史', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    domain.saveConversation({ workspaceId: workspace.id, title: 'one' })
    domain.saveConversation({ workspaceId: workspace.id, title: 'two' })
    const controller = new AbortController()
    const reader = vi.spyOn(conversationHistory, 'messagesForScanAsync').mockImplementation(async (_conversation, signal) => {
      expect(signal).toBe(controller.signal)
      controller.abort()
      return [{ id: 'm', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'needle' }] }]
    })
    try {
      await expect(domain.searchConversations('needle', 20, { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' })
      expect(reader).toHaveBeenCalledTimes(1)
    } finally { reader.mockRestore() }
  })
})

/** 防回归：全库检索与统计异步读历史，不阻塞事件循环，也不永久装载全部消息。 */
it('搜索与用量在重启后仍正确，统计复用会话版本缓存', async () => {
  const workspace = await domain.addWorkspace({ path: dataDir })
  const conversation = domain.saveConversation({ workspaceId: workspace.id, title: 'history' })
  domain.appendMessages(conversation.id, [{ id: 'm', role: 'assistant', createdAt: Date.now(),
    parts: [{ type: 'text', text: 'search needle' }],
    usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5, durationMs: 1, tps: 3 } }])
  await store.flush()
  const reopened = new AgentDomain(await JsonStore.open(dataDir))
  expect((await reopened.searchConversations('needle'))[0]).toMatchObject({ where: 'message', messageId: 'm' })
  expect((await reopened.aggregateUsage()).total.totalTokens).toBe(5)
  expect((await reopened.readConversation(conversation.id))?.messages[0]?.id).toBe('m')
  expect((await reopened.aggregateUsage()).total.totalTokens).toBe(5)
  expect(Object.getOwnPropertyDescriptor(reopened.getConversation(conversation.id)!, 'messages')?.get).toBeTypeOf('function')
})

/** 防回归：后台子智能体活过所属轮次，收场时直接回写已落盘消息里的派活卡，且不推动会话排序。 */
it('后台子智能体收场回写派活卡，不改 updatedAt', async () => {
  const workspace = await domain.addWorkspace({ path: dataDir })
  const conversation = domain.saveConversation({ workspaceId: workspace.id, title: 'bg' })
  domain.appendMessages(conversation.id, [{
    id: 'm', role: 'assistant', createdAt: Date.now(),
    parts: [{
      type: 'tool-call', toolCallId: 'call-1', toolName: 'agent-explorer', input: {},
      delegation: { subagentId: 'explorer', task: 't', status: 'background', backgroundTaskId: 'call-1', startedAt: 10, endedAt: 20, parts: [] }
    }]
  }])
  const before = domain.getConversation(conversation.id)!.updatedAt
  expect(domain.settleSubagentDelegation(conversation.id, 'call-1', {
    status: 'done', result: '后台结论', taskId: 'call-1', endedAt: 999
  })).toBe(true)
  const conv = domain.getConversation(conversation.id)!
  const part = conv.messages[0]!.parts[0]
  if (part.type !== 'tool-call' || !part.delegation) throw new Error('派活卡丢失')
  expect(part.delegation).toMatchObject({ status: 'done', result: '后台结论', backgroundTaskId: 'call-1', endedAt: 999 })
  expect(conv.updatedAt).toBe(before)
  // 找不到对应派活卡时不改任何消息
  expect(domain.settleSubagentDelegation(conversation.id, 'call-404', { status: 'failed' })).toBe(false)
})

/** 防回归：后台子智能体在轮次落盘后继续产出的过程事件要折进已落盘派活卡（刷新后仍可见）。 */
it('后台子智能体过程事件批量折进已落盘派活卡，不改 updatedAt', async () => {
  const workspace = await domain.addWorkspace({ path: dataDir })
  const conversation = domain.saveConversation({ workspaceId: workspace.id, title: 'bg-progress' })
  domain.appendMessages(conversation.id, [{
    id: 'm', role: 'assistant', createdAt: Date.now(),
    parts: [{
      type: 'tool-call', toolCallId: 'call-1', toolName: 'agent-explorer', input: {},
      delegation: { subagentId: 'explorer', task: 't', status: 'background', backgroundTaskId: 'call-1', startedAt: 10, parts: [] }
    }]
  }])
  const before = domain.getConversation(conversation.id)!.updatedAt
  expect(domain.applySubagentEvents(conversation.id, [
    { toolCallId: 'call-1', event: { type: 'reasoning-delta', delta: '想一想' } },
    { toolCallId: 'call-1', event: { type: 'tool-call', toolCallId: 't1', toolName: 'read', input: { path: 'a.ts' } } },
    { toolCallId: 'call-1', event: { type: 'tool-output-delta', toolCallId: 't1', stream: 'stdout', delta: 'x' } },
    { toolCallId: 'call-1', event: { type: 'tool-result', toolCallId: 't1', toolName: 'read', output: 'ok' } },
    { toolCallId: 'call-1', event: { type: 'text-delta', delta: '结论' } }
  ])).toBe(true)
  const conv = domain.getConversation(conversation.id)!
  const part = conv.messages[0]!.parts[0]
  if (part.type !== 'tool-call' || !part.delegation) throw new Error('派活卡丢失')
  expect(part.delegation.parts).toEqual([
    { type: 'reasoning', text: '想一想' },
    { type: 'tool-call', toolCallId: 't1', toolName: 'read', input: { path: 'a.ts' }, output: 'ok' },
    { type: 'text', text: '结论' }
  ])
  expect(conv.updatedAt).toBe(before)
  expect(domain.applySubagentEvents(conversation.id, [
    { toolCallId: 'call-404', event: { type: 'text-delta', delta: 'x' } }
  ])).toBe(false)
})

/** 防回归：后台子智能体的 request-start 与 retry 可能落在不同攒批里，检查点不能丢。 */
it('后台子智能体跨批重试仍回滚失败输出（含 resume 回退）', async () => {
  const workspace = await domain.addWorkspace({ path: dataDir })
  const conversation = domain.saveConversation({ workspaceId: workspace.id, title: 'bg-retry' })
  domain.appendMessages(conversation.id, [{
    id: 'm', role: 'assistant', createdAt: Date.now(),
    parts: [{
      type: 'tool-call', toolCallId: 'call-1', toolName: 'agent-explorer', input: {},
      delegation: { subagentId: 'explorer', task: 't', status: 'running', startedAt: 10, parts: [] }
    }]
  }])
  const emit = (event: Parameters<typeof domain.applySubagentEvents>[1][number]['event']) =>
    domain.applySubagentEvents(conversation.id, [{ toolCallId: 'call-1', event }])
  const delegationParts = () => {
    const part = domain.getConversation(conversation.id)!.messages[0]!.parts[0]
    if (part.type !== 'tool-call' || !part.delegation) throw new Error('派活卡丢失')
    return part.delegation.parts
  }

  emit({ type: 'request-start' })
  emit({ type: 'text-delta', delta: '失败尝试' })
  expect(delegationParts()).toEqual([{ type: 'text', text: '失败尝试' }])
  // 下一批才收到 retry：必须靠搬过去的检查点回滚到 request-start 之前
  emit({ type: 'retry', attempt: 1, maxRetries: 2, message: '503' })
  expect(delegationParts()).toEqual([])

  // 无检查点的旧会话 / ACP 链路：resume 只回滚到最后一个已落定工具结果
  const legacy = domain.saveConversation({ workspaceId: workspace.id, title: 'bg-resume' })
  domain.appendMessages(legacy.id, [{
    id: 'm', role: 'assistant', createdAt: Date.now(),
    parts: [{
      type: 'tool-call', toolCallId: 'call-1', toolName: 'agent-explorer', input: {},
      delegation: { subagentId: 'explorer', task: 't', status: 'running', startedAt: 10, parts: [] }
    }]
  }])
  const emitLegacy = (event: Parameters<typeof domain.applySubagentEvents>[1][number]['event']) =>
    domain.applySubagentEvents(legacy.id, [{ toolCallId: 'call-1', event }])
  emitLegacy({ type: 'tool-call', toolCallId: 't1', toolName: 'read', input: { path: 'a.ts' } })
  emitLegacy({ type: 'tool-result', toolCallId: 't1', toolName: 'read', output: 'ok' })
  emitLegacy({ type: 'text-delta', delta: '半截' })
  emitLegacy({ type: 'retry', attempt: 1, maxRetries: 2, message: '503', resume: true })
  const legacyPart = domain.getConversation(legacy.id)!.messages[0]!.parts[0]
  if (legacyPart.type !== 'tool-call' || !legacyPart.delegation) throw new Error('派活卡丢失')
  expect(legacyPart.delegation.parts).toEqual([
    { type: 'tool-call', toolCallId: 't1', toolName: 'read', input: { path: 'a.ts' }, output: 'ok' }
  ])
})

/** 防回归：同一应用时间线切换 Agent 后保留各自原生绑定，重启也不能丢历史。 */
describe('会话 Agent 切换', () => {
  it('通用配置按 Agent 保存，经过内置与重启后仍恢复各自的选择', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const a = domain.saveAcpAgent({ name: 'A', command: 'mock-a' })
    const b = domain.saveAcpAgent({ name: 'B', command: 'mock-b' })
    const conversation = domain.saveConversation({ workspaceId: workspace.id, backend: 'acp', configId: a.id })
    const options = (current: boolean) => ({ options: [
      { configId: 'multitask', name: 'Multitask', kind: 'boolean' as const, current, options: [] },
    ] })
    domain.setAcpSessionState(conversation.id, { acpOptions: options(true) })
    expect(domain.setConversationTarget(conversation.id, { backend: 'acp', configId: b.id }).acpOptions).toBeUndefined()
    domain.setAcpSessionState(conversation.id, { acpOptions: options(false) })
    domain.setConversationTarget(conversation.id, { backend: 'builtin', configId: null })
    await store.flush()
    const reopenedStore = await JsonStore.open(dataDir)
    const reopened = new AgentDomain(reopenedStore)
    expect(reopened.setConversationTarget(conversation.id, { backend: 'acp', configId: a.id }).acpOptions).toEqual(options(true))
    expect(reopened.setConversationTarget(conversation.id, { backend: 'acp', configId: b.id }).acpOptions).toEqual(options(false))
    await reopenedStore.flush()
  })

  it('A → B → 内置 → A 恢复 A 的 session 和档位，不覆盖统一历史', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const a = domain.saveAcpAgent({ name: 'A', command: 'mock-a' })
    const b = domain.saveAcpAgent({ name: 'B', command: 'mock-b' })
    const conversation = domain.saveConversation({ workspaceId: workspace.id, backend: 'acp', configId: a.id })
    domain.bindAcpSession(conversation.id, 'session-a')
    const messages = [{ id: 'u1', role: 'user' as const, parts: [{ type: 'text' as const, text: 'hello' }], createdAt: 0 }]
    domain.appendMessages(conversation.id, messages)
    const switched = domain.setConversationTarget(conversation.id, { backend: 'acp', configId: b.id, modelId: null })
    expect(switched.acpSessionId).toBeUndefined()
    expect(switched.acpModes).toBeUndefined()
    domain.bindAcpSession(conversation.id, 'session-b')
    domain.setConversationTarget(conversation.id, { backend: 'builtin', configId: null })
    const returned = domain.setConversationTarget(conversation.id, { backend: 'acp', configId: a.id })
    expect(returned.acpSessionId).toBe('session-a')
    expect(returned.messages).toEqual(messages)
    await store.flush()
    const loaded = new AgentDomain(await JsonStore.open(dataDir)).getConversation(conversation.id)!
    expect(loaded.messages).toEqual(messages)
    expect(loaded.acpBindings?.map((binding) => binding.sessionId)).toEqual(['session-a', 'session-b'])
    expect(loaded.unifiedTimeline).toBe(true)
  })
  it('远端工作区不能通过切换绕过 ACP 限制', async () => {
    const host = domain.saveSshHost({ name: 'remote', host: 'example.com', username: 'user' })
    const workspace = await domain.addWorkspace({ path: '/remote', remote: { hostId: host.id } })
    const conversation = domain.saveConversation({ workspaceId: workspace.id, backend: 'builtin' })
    expect(() => domain.setConversationTarget(conversation.id, { backend: 'acp', configId: 'agent' })).toThrow()
    expect(domain.getConversation(conversation.id)?.backend).toBe('builtin')
  })
  it.each(['clear', 'delete', 'truncate', 'replace'] as const)('内置侧 %s 历史后不能恢复包含已删内容的原生会话', async (operation) => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const agent = domain.saveAcpAgent({ name: 'A', command: 'mock-a' })
    const conversation = domain.saveConversation({ workspaceId: workspace.id, backend: 'acp', configId: agent.id })
    domain.bindAcpSession(conversation.id, 'old-session')
    domain.appendMessages(conversation.id, [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'deleted secret' }], createdAt: 0 }])
    domain.setConversationTarget(conversation.id, { backend: 'builtin', configId: null })
    if (operation === 'clear') domain.clearConversation(conversation.id)
    if (operation === 'delete') domain.deleteMessage(conversation.id, 'u1')
    if (operation === 'truncate') domain.deleteMessagesFrom(conversation.id, 'u1')
    if (operation === 'replace') domain.saveConversation({ id: conversation.id, workspaceId: workspace.id, messages: [] })
    const next = domain.setConversationTarget(conversation.id, { backend: 'acp', configId: agent.id })
    expect(next.acpSessionId).toBeUndefined()
    expect(next.acpBindings).toEqual([])
    expect(next.messages).toEqual([])
  })
  it('切回内置后清除原生会话 id，重复导入仍被拒绝', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const agent = domain.saveAcpAgent({ name: 'A', command: 'mock-a' })
    const conversation = domain.saveConversation({ workspaceId: workspace.id, backend: 'acp', configId: agent.id, acpSessionId: 'native' })
    const switched = domain.setConversationTarget(conversation.id, { backend: 'builtin', configId: null })
    expect(switched.backend).toBe('builtin')
    expect(switched.acpSessionId).toBeUndefined()
    expect(() => domain.saveConversation({ workspaceId: workspace.id, backend: 'acp', configId: agent.id, acpSessionId: 'native' })).toThrow('已导入')
  })
})

/** 防回归：会话用过的外部 ACP agent 要按会话持久化（供侧栏层叠显示），不能靠扫消息历史。 */
describe('会话用过的外部 Agent 记录', () => {
  it('按首次使用顺序记一条、重复使用不重复写，落盘重启后还在且不推动排序', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const a = domain.saveAcpAgent({ name: 'A', command: 'mock-a' })
    const b = domain.saveAcpAgent({ name: 'B', command: 'mock-b' })
    const conversation = domain.saveConversation({ workspaceId: workspace.id, backend: 'acp', configId: a.id })
    domain.appendMessages(conversation.id, [{
      id: 'm', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'hi' }]
    }])
    const before = domain.getConversation(conversation.id)!.updatedAt
    expect(domain.recordAcpAgentUsed(conversation.id, a.id)?.acpAgentsUsed).toEqual([a.id])
    const same = domain.recordAcpAgentUsed(conversation.id, a.id)
    expect(same?.acpAgentsUsed).toEqual([a.id])
    expect(domain.recordAcpAgentUsed(conversation.id, b.id)?.acpAgentsUsed).toEqual([a.id, b.id])
    expect(domain.getConversation(conversation.id)?.updatedAt).toBe(before)
    await store.flush()
    const reloaded = new AgentDomain(await JsonStore.open(dataDir))
    expect(reloaded.getConversation(conversation.id)?.acpAgentsUsed).toEqual([a.id, b.id])
    // 分支继承已用过的清单
    const branch = reloaded.forkConversation(conversation.id)
    expect(branch.acpAgentsUsed).toEqual([a.id, b.id])
  })
})

/** 防回归：展示名必须经归一化和读写保留，但请求解析仍用 id；老条目可以没有 name。 */
describe('模型展示名', () => {
  it('归一化保留有效名称，空白 / 坏值回到未命名，兼容已有条目', () => {
    expect(normalizeModelEntries([
      { id: 'a', name: ' 主力模型 ' },
      { id: 'b', name: '  ' },
      { id: 'c', name: 42 },
      { id: 'd' }
    ])).toEqual([{ id: 'a', name: '主力模型' }, { id: 'b' }, { id: 'c' }, { id: 'd' }])
  })

  it('保存、读盘与请求解析保留名称，名称相同也不影响按 id 区分模型', async () => {
    const saved = domain.saveModel({
      name: '网关', kind: 'openai-compatible',
      models: [{ id: 'upstream-a', name: '主力' }, { id: 'upstream-b', name: '主力' }]
    })
    expect(saved.models[0].name).toBe('主力')
    expect(domain.resolveModelConfig(saved.id, 'upstream-b').model).toBe('upstream-b')
    expect(() => domain.resolveModelConfig(saved.id, '主力')).toThrow('没有')
    await store.flush()
    const reloaded = new AgentDomain(await JsonStore.open(dataDir))
    expect(reloaded.listModels().find((model) => model.id === saved.id)?.models).toEqual(saved.models)
  })
})

/** 防回归：结束后重新点亮现有红点，离线 / 重启不丢，查看只清标记而不重排会话。 */
describe('会话未查看标记', () => {
  it('已读只确认用户看到的那一轮，迟到请求不能清掉下一轮的红点', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const conversation = domain.saveConversation({ workspaceId: workspace.id, backend: 'acp' })
    domain.markConversationUnseen(conversation.id, 'run-1')
    const next = domain.markConversationUnseen(conversation.id, 'run-2')
    expect(next.unseenRunId).toBe('run-2')
    expect(domain.markConversationSeen(conversation.id, 'run-1')).toBe(next)
    expect(domain.markConversationSeen(conversation.id, null)).toBe(next)
    await store.flush()
    const reopened = new AgentDomain(await JsonStore.open(dataDir))
    expect(reopened.getConversation(conversation.id)?.unseenRunId).toBe('run-2')
    expect(domain.markConversationSeen(conversation.id, 'run-2').unseen).toBeUndefined()
    expect(domain.getConversation(conversation.id)?.unseenRunId).toBeUndefined()
  })

  it('每轮结束可重新标成未查看，并持久化；已读 / 未读操作幂等且不改更新时间', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const conversation = domain.saveConversation({ workspaceId: workspace.id, backend: 'builtin' })
    expect(conversation.unseen).toBeUndefined()

    const unseen = domain.markConversationUnseen(conversation.id)
    expect(unseen.unseen).toBe(true)
    expect(unseen.updatedAt).toBe(conversation.updatedAt)
    expect(domain.markConversationUnseen(conversation.id)).toBe(unseen)
    await store.flush()
    const reopened = new AgentDomain(await JsonStore.open(dataDir))
    expect(reopened.getConversation(conversation.id)?.unseen).toBe(true)

    const seen = domain.markConversationSeen(conversation.id, null)
    expect(seen.unseen).toBeUndefined()
    expect(seen.updatedAt).toBe(conversation.updatedAt)
    expect(domain.markConversationSeen(conversation.id, null)).toBe(seen)
    expect(domain.markConversationUnseen(conversation.id).unseen).toBe(true)
    domain.markConversationSeen(conversation.id, null)
    await store.flush()
    const reread = new AgentDomain(await JsonStore.open(dataDir))
    expect(reread.getConversation(conversation.id)?.unseen).toBeUndefined()
  })
})

describe('会话上下文窗口', () => {
  it('独立保存覆盖值，清空后恢复跟随模型上限', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const conversation = domain.saveConversation({
      workspaceId: workspace.id,
      backend: 'builtin',
      configId: 'model-config',
      modelId: 'model-a',
    })

    const narrowed = domain.setConversationTarget(conversation.id, { contextWindow: 48_000 })
    expect(narrowed.contextWindow).toBe(48_000)
    await store.flush()

    const reloaded = new AgentDomain(await JsonStore.open(dataDir))
    expect(reloaded.getConversation(conversation.id)?.contextWindow).toBe(48_000)
    expect(reloaded.setConversationTarget(conversation.id, { contextWindow: null }).contextWindow).toBeUndefined()
  })
})

/** 防回归：统一签出保留截断历史与目标设置，但绝不复制任何 Agent 的原生续接点。 */
describe('统一会话签出', () => {
  it.each(['acp', 'builtin'] as const)('%s 签出保留历史，清空原生上下文及队列，重启后仍独立', async (backend) => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const created = domain.saveConversation({ workspaceId: workspace.id, backend, configId: 'agent-a', modelId: 'model-a', acpPermissionMode: 'allow' })
    domain.appendMessages(created.id, [
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: '第一问' }], createdAt: 1 },
      { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '第一答' }], createdAt: 2 },
      { id: 'u2', role: 'user', parts: [{ type: 'text', text: '第二问' }], createdAt: 3 },
    ])
    domain.updateAcpBinding(created.id, 'agent-a', { sessionId: 'native-original', coveredThrough: 'u2', pending: true })
    domain.mutateConversationQueue(created.id, [{ type: 'enqueue', item: { id: 'queued', text: '待发', createdAt: 4 } }])
    const before = structuredClone(domain.getConversation(created.id))
    const branch = domain.forkConversation(created.id, 'a1')
    expect(branch).toMatchObject({ backend, configId: 'agent-a', modelId: 'model-a', unifiedTimeline: true, forkedFrom: { conversationId: created.id, upToMessageId: 'a1' } })
    expect(branch.messages.map((m) => m.id)).toEqual(['u1', 'a1'])
    expect(branch.acpSessionId).toBeUndefined()
    expect(branch.acpBindings).toBeUndefined()
    expect(branch.queuedMessages).toBeUndefined()
    if (backend === 'acp') expect(branch.acpPermissionMode).toBe('allow')
    expect(branch.messages[0]).not.toBe(before?.messages[0])
    expect(domain.getConversation(created.id)).toEqual(before)
    await store.flush()
    const reloaded = new AgentDomain(await JsonStore.open(dataDir)).getConversation(branch.id)!
    expect(reloaded.messages).toEqual(branch.messages)
    expect(reloaded.acpBindings).toBeUndefined()
  })

  it('未知终点不能按位置猜测', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const legacy = domain.saveConversation({ workspaceId: workspace.id, backend: 'acp', acpSessionId: 'legacy', configId: 'agent-a' })
    domain.adoptAcpTimeline(legacy.id, [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: '旧历史' }], createdAt: 1 }])
    expect(() => domain.forkConversation(legacy.id, 'missing')).toThrow('消息不存在')
  })

  it('侧栏完整签出可落到其他工作区，继承模型设置但不复制归档和运行态', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    await mkdir(join(dataDir, 'worktree'))
    const target = await domain.addWorkspace({ path: join(dataDir, 'worktree') })
    const created = domain.saveConversation({ workspaceId: workspace.id, backend: 'builtin', configId: 'model', modelId: 'upstream', contextWindow: 48_000, reasoningEffort: 'high', browserSettings: { enabled: true, channel: 'bundled' } })
    domain.appendMessages(created.id, [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: '历史' }], createdAt: 1 }])
    domain.setConversationArchived(created.id, true)
    const branch = domain.forkConversation(created.id, undefined, target.id)
    expect(branch).toMatchObject({ workspaceId: target.id, contextWindow: 48_000, reasoningEffort: 'high', browserSettings: { enabled: true, channel: 'bundled' }, forkedFrom: { upToMessageId: 'u1' } })
    expect(branch.archivedAt).toBeUndefined()
    expect(branch.messages.map((m) => m.id)).toEqual(['u1'])
  })
})

describe('服务端待发送队列', () => {
  it('服务端重启时只暂停有待发送项的队列，保留消息和既有暂停原因', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const pending = domain.saveConversation({ workspaceId: workspace.id, backend: 'builtin' })
    const empty = domain.saveConversation({ workspaceId: workspace.id, backend: 'builtin' })
    const alreadyPaused = domain.saveConversation({ workspaceId: workspace.id, backend: 'builtin' })
    const item = { id: 'q-restart', text: '重启后不应自动发送', createdAt: 1 }
    domain.mutateConversationQueue(pending.id, [{ type: 'enqueue', item }])
    domain.mutateConversationQueue(alreadyPaused.id, [
      { type: 'enqueue', item: { ...item, id: 'q-paused' } },
      { type: 'pause', paused: true },
    ])
    domain.setConversationQueueFailure(alreadyPaused.id)

    domain.pausePendingConversationQueues()

    expect(domain.getConversationQueueState(pending.id)).toEqual({ items: [item], paused: true, pausedReason: null })
    expect(domain.getConversationQueueState(empty.id)).toEqual({ items: [], paused: false, pausedReason: null })
    expect(domain.getConversationQueueState(alreadyPaused.id)).toMatchObject({ paused: true, pausedReason: 'failed' })
  })

  it('原子应用并持久化队列操作、暂停状态与已派发标记', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const conversation = domain.saveConversation({ workspaceId: workspace.id, backend: 'builtin' })
    const first = {
      id: 'q-first', text: '先发', createdAt: 1,
      files: [{ name: 'note.txt', mediaType: 'text/plain', url: '/api/uploads/note.txt' }]
    }
    const second = { id: 'q-second', text: '后发', createdAt: 2 }

    domain.mutateConversationQueue(conversation.id, [
      { type: 'enqueue', item: first },
      { type: 'enqueue', item: second },
      { type: 'reorder', ids: ['q-second', 'q-first'] },
      { type: 'pause', paused: true }
    ])

    expect(domain.getConversationQueueState(conversation.id)).toEqual({
      items: [second, first], paused: true, pausedReason: null
    })

    domain.markConversationQueueItemDispatched(conversation.id, 'q-second')
    // 迟到的 enqueue 操作也不能把服务端已启动的消息重新塞回队列。
    domain.mutateConversationQueue(conversation.id, [{ type: 'enqueue', item: second }])
    // 重排是按 id 取现存队列，重复 id 不能复制一条队列消息。
    domain.mutateConversationQueue(conversation.id, [{ type: 'reorder', ids: ['q-first', 'q-first'] }])
    await store.flush()

    const reloaded = new AgentDomain(await JsonStore.open(dataDir))
    expect(reloaded.getConversationQueueState(conversation.id)).toEqual({
      items: [first], paused: true, pausedReason: null
    })
    expect(reloaded.getConversation(conversation.id)?.queueDispatchedIds).toContain('q-second')
    expect(reloaded.getConversationQueue(conversation.id)[0]?.files).toEqual(first.files)
  })

  it('显式恢复会清除失败停链，并保留未涉及的队列项', async () => {
    const workspace = await domain.addWorkspace({ path: dataDir })
    const created = domain.saveConversation({ workspaceId: workspace.id, backend: 'builtin' })
    domain.mutateConversationQueue(created.id, [
      { type: 'enqueue', item: { id: 'q-a', text: 'A', createdAt: 1 } },
      { type: 'enqueue', item: { id: 'q-b', text: 'B', createdAt: 2 } }
    ])
    domain.setConversationQueueFailure(created.id)
    expect(domain.getConversationQueueState(created.id).pausedReason).toBe('failed')
    domain.mutateConversationQueue(created.id, [{ type: 'pause', paused: false }])
    expect(domain.getConversationQueueState(created.id)).toEqual({
      items: [
        { id: 'q-a', text: 'A', createdAt: 1 },
        { id: 'q-b', text: 'B', createdAt: 2 }
      ],
      paused: false,
      pausedReason: null
    })
  })
})

/** 防回归：工作区目录被删后，留在索引里的懒加载会话会在归档 / 打开时 ENOENT，需自动移除。 */
describe('缺失工作区的会话自动清理', () => {
  it('工作区目录被删后，归档前可检测并移除历史文件缺失的会话，其余会话保留', async () => {
    const wsDir = join(dataDir, 'worktree-cli')
    await mkdir(wsDir, { recursive: true })
    const workspace = await domain.addWorkspace({ path: wsDir })
    const orphan = domain.saveConversation({ workspaceId: workspace.id, title: 'orphan' })
    domain.appendMessages(orphan.id, [
      { id: 'm', role: 'user', createdAt: Date.now(), parts: [{ type: 'text', text: 'hi' }] }
    ])
    const keepDir = join(dataDir, 'keep')
    await mkdir(keepDir, { recursive: true })
    const keepWorkspace = await domain.addWorkspace({ path: keepDir })
    const keep = domain.saveConversation({ workspaceId: keepWorkspace.id, title: 'keep' })
    domain.appendMessages(keep.id, [
      { id: 'k', role: 'user', createdAt: Date.now(), parts: [{ type: 'text', text: 'ok' }] }
    ])
    await store.flush()

    const reopenedStore = await JsonStore.open(dataDir)
    const reopened = new AgentDomain(reopenedStore)
    expect(Object.getOwnPropertyDescriptor(reopened.getConversation(orphan.id)!, 'messages')?.get).toBeTypeOf('function')

    await rm(wsDir, { recursive: true, force: true })
    // 复现线上报错：懒加载读不到 messages.json，直接归档抛 ENOENT
    expect(() => reopened.setConversationArchived(orphan.id, true)).toThrow(/ENOENT/)

    expect(await reopened.pruneMissingConversation(orphan.id)).toBe(true)
    expect(reopened.getConversation(orphan.id)).toBeUndefined()
    expect(reopened.listConversations().map((item) => item.id)).toEqual([keep.id])
    // 历史文件还在的会话不能被误删
    expect(await reopened.pruneMissingConversation(keep.id)).toBe(false)
    expect(reopened.getConversation(keep.id)).toBeDefined()
    await reopenedStore.flush()
  })

  it('打开失效会话自动返回不存在，按工作区批量清理只删历史文件缺失的条目', async () => {
    const wsDir = join(dataDir, 'worktree-two')
    await mkdir(wsDir, { recursive: true })
    const workspace = await domain.addWorkspace({ path: wsDir })
    const opened = domain.saveConversation({ workspaceId: workspace.id, title: 'opened' })
    domain.appendMessages(opened.id, [
      { id: 'm1', role: 'user', createdAt: Date.now(), parts: [{ type: 'text', text: 'a' }] }
    ])
    const batched = domain.saveConversation({ workspaceId: workspace.id, title: 'batched' })
    domain.appendMessages(batched.id, [
      { id: 'm2', role: 'user', createdAt: Date.now(), parts: [{ type: 'text', text: 'b' }] }
    ])
    await store.flush()

    const reopenedStore = await JsonStore.open(dataDir)
    const reopened = new AgentDomain(reopenedStore)
    await rm(wsDir, { recursive: true, force: true })

    expect(await reopened.readConversation(opened.id)).toBeUndefined()
    expect(reopened.getConversation(opened.id)).toBeUndefined()
    expect(await reopened.pruneMissingConversations(workspace.id)).toEqual([batched.id])
    expect(reopened.listConversations()).toEqual([])
    await reopenedStore.flush()
  })
})

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'fizz-domain-'))
  store = await JsonStore.open(dataDir)
  domain = new AgentDomain(store)
})

afterEach(async () => {
  await store.flush()
  // Windows 上用例里 fire-and-forget 的写盘可能晚于 flush 完成，rm 会撞 ENOTEMPTY：重试几次
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await rm(dataDir, { recursive: true, force: true })
      return
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  }
  await rm(dataDir, { recursive: true, force: true })
})

/** 建一台 SSH 主机（默认不需要凭据就能落库，只有真建连时才用得到） */
function sshHost(name = '测试主机'): string {
  return domain.saveSshHost({ name, host: 'example.com', username: 'root' }).id
}

describe('远端工作区登记', () => {
  it('有效 SSH 主机 + POSIX 绝对路径：登记成功且不做本机 stat', async () => {
    const hostId = sshHost()
    // `/srv/app` 在本机（Windows）必然不存在 —— 能登记成功就说明没走本地 stat
    const ws = await domain.addWorkspace({ path: '/srv//app/', remote: { hostId } })

    expect(ws.remote).toEqual({ hostId })
    expect(ws.path).toBe('/srv/app')
    expect(ws.name).toBe('app')
    expect(domain.getWorkspace(ws.id)?.remote?.hostId).toBe(hostId)
  })

  it('路径必须是以 / 开头的绝对路径', async () => {
    const hostId = sshHost()
    await expect(domain.addWorkspace({ path: 'srv/app', remote: { hostId } })).rejects.toThrow(
      '绝对路径'
    )
    await expect(
      domain.addWorkspace({ path: '/srv/app/../etc', remote: { hostId } })
    ).rejects.toThrow('..')
  })

  it('主机不存在 / 本机终端配置不能当远端主机', async () => {
    await expect(
      domain.addWorkspace({ path: '/srv/app', remote: { hostId: 'missing' } })
    ).rejects.toThrow('SSH 主机不存在')

    const local = domain.saveSshHost({ kind: 'local', name: '本机' }).id
    await expect(
      domain.addWorkspace({ path: '/srv/app', remote: { hostId: local } })
    ).rejects.toThrow('本机终端')
  })

  it('重命名（只传 id + 原路径 + name）保留 remote', async () => {
    const hostId = sshHost()
    const ws = await domain.addWorkspace({ path: '/srv/app', remote: { hostId } })

    const renamed = await domain.addWorkspace({ id: ws.id, path: ws.path, name: '生产环境' })

    expect(renamed.id).toBe(ws.id)
    expect(renamed.name).toBe('生产环境')
    expect(renamed.remote).toEqual({ hostId })
    expect(domain.getWorkspace(ws.id)?.remote).toEqual({ hostId })
  })

  it('去重键是 (hostId, path)：同路径换主机是另一条记录', async () => {
    const a = sshHost('A')
    const b = sshHost('B')
    const first = await domain.addWorkspace({ path: '/srv/app', remote: { hostId: a } })
    const again = await domain.addWorkspace({ path: '/srv/app', remote: { hostId: a } })
    const otherHost = await domain.addWorkspace({ path: '/srv/app', remote: { hostId: b } })

    expect(again.id).toBe(first.id)
    expect(otherHost.id).not.toBe(first.id)
    expect(domain.listWorkspaces()).toHaveLength(2)
  })

  it('远端与 worktree / 容器互斥', async () => {
    const hostId = sshHost()
    await expect(
      domain.addWorkspace({ path: '/srv/app', remote: { hostId }, isWorktree: true })
    ).rejects.toThrow('worktree')
    await expect(
      domain.addWorkspace({
        path: '/srv/app',
        remote: { hostId },
        parentWorkspaceId: 'parent'
      })
    ).rejects.toThrow('其他项目')
    await expect(
      domain.addWorkspace({
        path: '/srv/app',
        remote: { hostId },
        container: { slug: 'x' } as never
      })
    ).rejects.toThrow('容器')
  })

  it('已登记的本机工作区不能原地改成远端', async () => {
    const localDir = await mkdtemp(join(tmpdir(), 'fizz-local-'))
    try {
      const local = await domain.addWorkspace({ path: localDir })
      const hostId = sshHost()
      await expect(
        domain.addWorkspace({ id: local.id, path: '/srv/app', remote: { hostId } })
      ).rejects.toThrow('不能直接改成远端')
    } finally {
      await rm(localDir, { recursive: true, force: true })
    }
  })
})

/**
 * 主机 / 终端的「复制」。
 *
 * ## 防的是什么
 *
 * 复制最容易写成「客户端把条目读出来再 `saveSshHost` 一遍」—— 客户端手里只有
 * `hasPassword` 这类脱敏标记，那一遍会把密码 / 私钥 / passphrase 当成「没传」
 * （`sealOrKeep` 的语义）落成空：复制出来的主机看得见、连不上，而且没有任何报错。
 * 所以克隆必须在领域层拷**密文**。这里钉住：凭据能解回原文、跳板 / 分组跟着走、
 * 名字去重、原条目不受影响。
 */
describe('复制主机条目', () => {
  it('SSH 主机：凭据 / 跳板 / 分组一起克隆，名字加「副本」后缀', () => {
    const groups = domain.saveHostGroup({ name: '内网' })
    const groupId = groups.find((g) => g.name === '内网')!.id
    const jump = domain.saveSshHost({ name: '跳板', host: 'jump.example.com', username: 'root' })
    const source = domain.saveSshHost({
      name: '生产',
      host: 'prod.example.com',
      port: 2222,
      username: 'root',
      password: 'secret-pw',
      jumpHostId: jump.id,
      groupId
    })

    domain.duplicateSshHost(source.id)

    const copy = domain.listSshHosts().find((h) => h.id !== source.id && h.name === '生产 副本')
    expect(copy).toBeTruthy()
    expect(copy).toMatchObject({ groupId, hasPassword: true })
    expect(domain.resolveSshHost(copy!.id)).toMatchObject({
      host: 'prod.example.com',
      port: 2222,
      username: 'root',
      password: 'secret-pw',
      jumpHostId: jump.id
    })
    // 原条目一个字都没动
    expect(domain.resolveSshHost(source.id).password).toBe('secret-pw')
  })

  it('连续复制：名字依次加序号，不撞名', () => {
    const source = domain.saveSshHost({ name: '生产', host: 'example.com', username: 'root' })

    domain.duplicateSshHost(source.id)
    domain.duplicateSshHost(source.id)

    const names = domain.listSshHosts().map((h) => h.name)
    expect(names).toContain('生产 副本')
    expect(names).toContain('生产 副本 2')
  })

  it('本机终端也能复制（无凭据，字段原样带走）', () => {
    const source = domain.saveSshHost({
      kind: 'local',
      name: '本机 zsh',
      shellId: 'zsh',
      shellName: 'zsh',
      args: ['-l'],
      cwd: '/tmp',
      autoCommand: 'll'
    })

    domain.duplicateSshHost(source.id)

    const copy = domain.listSshHosts().find((h) => h.id !== source.id)
    expect(copy).toMatchObject({
      kind: 'local',
      name: '本机 zsh 副本',
      shellId: 'zsh',
      args: ['-l'],
      cwd: '/tmp',
      autoCommand: 'll'
    })
  })

  it('条目不存在时报错', () => {
    expect(() => domain.duplicateSshHost('missing')).toThrow('主机条目不存在')
  })
})

/**
 * 路径去重口径：防的是「同一个目录被登记成两行」。
 *
 * 拖拽进侧栏时系统给的是**真实大小写**，而历史登记可能来自手输；Windows / macOS 的
 * 文件系统本身不区分大小写，字符串严格比较会在侧栏长出两个一模一样的项目。
 * Linux 上则必须区分 —— 那两个是真目录。
 */
describe('工作区路径去重口径', () => {
  /** 换平台口径跑：`sameWorkspacePath` 每次现读 `process.platform`，不在加载时固化 */
  function asPlatform<T>(platform: NodeJS.Platform, run: () => T): T {
    const original = process.platform
    Object.defineProperty(process, 'platform', { value: platform, configurable: true })
    try {
      return run()
    } finally {
      Object.defineProperty(process, 'platform', { value: original, configurable: true })
    }
  }

  it('Windows / macOS 上大小写不同的同一路径算一个目录', () => {
    expect(asPlatform('win32', () => sameWorkspacePath('D:\\Work\\Foo', 'd:\\work\\foo'))).toBe(
      true
    )
    expect(asPlatform('darwin', () => sameWorkspacePath('/Users/Me/App', '/users/me/app'))).toBe(
      true
    )
  })

  it('Linux 上大小写不同就是两个目录，原样相等仍算一个', () => {
    expect(asPlatform('linux', () => sameWorkspacePath('/srv/App', '/srv/app'))).toBe(false)
    expect(asPlatform('linux', () => sameWorkspacePath('/srv/app', '/srv/app'))).toBe(true)
  })

  // 真实目录上的端到端确认（大小写不敏感的文件系统才跑得通，其它平台跳过：
  // 在 Linux 上 `dir.toUpperCase()` 压根 stat 不到，测的就不是本意了）
  it.skipIf(process.platform !== 'win32')('同一目录换个大小写登记不新增工作区', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-case-'))
    try {
      const first = await domain.addWorkspace({ path: dir })
      const again = await domain.addWorkspace({ path: dir.toUpperCase() })

      expect(again.id).toBe(first.id)
      expect(domain.listWorkspaces()).toHaveLength(1)
    } finally {
      // 会话目录是 store 异步落盘的，删到一半可能还在写 —— 重试几次再放弃
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })

  // 重复登记不该把既有记录「改写成另一种大小写」：拖拽给的是文件系统真实大小写，
  // 直接落盘会让侧栏的项目名从 `MyProject` 变成 `myproject`，看着像被改坏了
  it.skipIf(process.platform !== 'win32')('重复登记同一目录时保留既有的路径写法与项目名', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-name-'))
    try {
      const first = await domain.addWorkspace({ path: dir })
      const again = await domain.addWorkspace({ path: dir.toUpperCase() })

      expect(again.path).toBe(first.path)
      expect(again.name).toBe(first.name)
    } finally {
      // 会话目录是 store 异步落盘的，删到一半可能还在写 —— 重试几次再放弃
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })
})

/**
 * 「移除项目」只把它移出列表，不该连会话一起删。
 *
 * ## 防的是什么
 *
 * 会话文件写在 `<项目>/.fizz/conversation/<会话 id>/`，而工作区记录是启动扫盘的入口。
 * 以前 `deleteWorkspace` 连记录带目录一起删 —— 用户「移除项目，过两天再加回来」等于把
 * 聊天记录全丢了。现在移除是打 `removedAt` 标记，重新登记同一目录要能原样接上。
 */
describe('移除工作区与恢复', () => {
  it('移除后会话还在；同一目录重新登记会复用记录、会话原样接上', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-remove-'))
    try {
      const ws = await domain.addWorkspace({ path: dir })
      const conv = domain.saveConversation({ workspaceId: ws.id, title: '旧对话' })

      domain.deleteWorkspace(ws.id)

      // 列表里没了，但记录还在（软删）—— 会话文件仍挂在它名下
      expect(domain.listWorkspaces().some((w) => w.id === ws.id)).toBe(false)
      expect(domain.getWorkspace(ws.id)?.removedAt).toBeTypeOf('number')
      expect(domain.listConversations().some((c) => c.id === conv.id)).toBe(true)

      // 「移除」也收回了访问权：文件工具不该还能在它下面读写
      expect(domain.findWorkspaceContaining(join(dir, 'a.txt'))).toBeUndefined()

      const again = await domain.addWorkspace({ path: dir })
      expect(again.id).toBe(ws.id)
      expect(again.removedAt).toBeUndefined()
      expect(domain.listWorkspaces().some((w) => w.id === ws.id)).toBe(true)
      expect(domain.findWorkspaceContaining(join(dir, 'a.txt'))?.id).toBe(ws.id)
      expect(
        domain.listConversations().filter((c) => c.workspaceId === again.id)
      ).toHaveLength(1)
    } finally {
      // 会话目录是 store 异步落盘的，删到一半可能还在写 —— 重试几次再放弃
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })

  it('移除时保留用户改过的项目名，不拿目录名覆盖', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-rename-'))
    try {
      const ws = await domain.addWorkspace({ path: dir, name: '我的项目' })
      domain.saveConversation({ workspaceId: ws.id, title: '对话' })
      domain.deleteWorkspace(ws.id)

      const again = await domain.addWorkspace({ path: dir })
      expect(again.name).toBe('我的项目')
    } finally {
      // 会话目录是 store 异步落盘的，删到一半可能还在写 —— 重试几次再放弃
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })

  it('按 id 重命名一个已移除的项目，不会把它放回列表', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-hidden-'))
    try {
      const ws = await domain.addWorkspace({ path: dir })
      domain.saveConversation({ workspaceId: ws.id, title: '对话' })
      domain.deleteWorkspace(ws.id)

      const renamed = await domain.addWorkspace({ id: ws.id, path: ws.path, name: '改个名' })

      expect(renamed.name).toBe('改个名')
      expect(renamed.removedAt).toBeTypeOf('number')
      expect(domain.listWorkspaces().some((w) => w.id === ws.id)).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })

  it('没有任何会话的项目移除时直接真删，不留永远回不来的空壳', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-empty-'))
    try {
      const ws = await domain.addWorkspace({ path: dir })
      domain.deleteWorkspace(ws.id)
      expect(domain.getWorkspace(ws.id)).toBeUndefined()
    } finally {
      // 会话目录是 store 异步落盘的，删到一半可能还在写 —— 重试几次再放弃
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })

  it('purgeWorkspace 仍然连会话一起删（勾了删磁盘走这条路）', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'fizz-purge-'))
    try {
      const ws = await domain.addWorkspace({ path: dir })
      const conv = domain.saveConversation({ workspaceId: ws.id, title: '对话' })

      domain.purgeWorkspace(ws.id)

      expect(domain.getWorkspace(ws.id)).toBeUndefined()
      expect(domain.listConversations().some((c) => c.id === conv.id)).toBe(false)
    } finally {
      // 会话目录是 store 异步落盘的，删到一半可能还在写 —— 重试几次再放弃
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    }
  })
})

describe('MCP server 保存', () => {
  // 回归：切到 http 再切回 stdio，原来那组字段不能被「当前方式」的输入清掉
  it('切换传输方式后另一组字段仍在', () => {
    const stdio = domain.saveMcpServer({
      name: '本地工具',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', 'some-mcp'],
      env: { TOKEN: 'x' }
    })
    const http = domain.saveMcpServer({
      id: stdio.id,
      name: '本地工具',
      transport: 'http',
      url: 'http://127.0.0.1:3000/mcp'
    })
    expect(http.url).toBe('http://127.0.0.1:3000/mcp')
    expect(http.command).toBe('npx')
    expect(http.args).toEqual(['-y', 'some-mcp'])
    expect(http.env).toEqual({ TOKEN: 'x' })

    const back = domain.saveMcpServer({
      id: stdio.id,
      name: '本地工具',
      transport: 'stdio',
      command: 'npx'
    })
    expect(back.command).toBe('npx')
    expect(back.url).toBe('http://127.0.0.1:3000/mcp')
  })

  it('当前方式那一组以输入为准：清空 env 能生效', () => {
    const created = domain.saveMcpServer({
      name: '本地工具',
      transport: 'stdio',
      command: 'npx',
      env: { TOKEN: 'x' }
    })
    const cleared = domain.saveMcpServer({
      id: created.id,
      name: '本地工具',
      transport: 'stdio',
      command: 'npx'
    })
    expect(cleared.env).toBeUndefined()
  })
})
/**
 * 打开会话不该让它在侧栏里换位置（回归测试）。
 *
 * ## 防的是什么
 *
 * 用 ACP 会话时，点开侧栏里的某一条（一条消息都没发）它就跳到列表最上面。
 *
 * 链路：打开 ACP 会话会走 `session/load` 回放，回放后的 `refreshAcpSessionState`
 * 把 agent 广告的 Session Modes / 思考档合并回会话配置 —— `setAcpSessionState` 里
 * 顺手写了 `updatedAt: Date.now()`，而侧栏按 `updatedAt` 倒序排。于是「看一眼」
 * 等于「活跃了一次」。
 *
 * 这里钉住：同步运行态不改 `updatedAt`，且值没变时连落盘都不做。
 */
describe('ACP 运行态同步 · 不动 updatedAt', () => {
  const modes = (current: string) => ({
    configId: 'mode',
    available: [
      { id: 'build', name: 'Build' },
      { id: 'plan', name: 'Plan' }
    ],
    current
  })

  async function acpConversation(): Promise<string> {
    const ws = await domain.addWorkspace({ path: dataDir })
    const conv = domain.saveConversation({
      workspaceId: ws.id,
      title: 'acp 会话',
      backend: 'acp',
      configId: 'cfg-1',
      acpSessionId: 'sess-1'
    })
    return conv.id
  }

  it('写入新的档位：acpModes 生效，但 updatedAt 原样不动', async () => {
    const id = await acpConversation()
    const before = domain.getConversation(id)!

    const next = domain.setAcpSessionState(id, { acpModes: modes('plan') })

    expect(next.acpModes?.current).toBe('plan')
    expect(next.updatedAt).toBe(before.updatedAt)
  })

  it('值没变：直接返回原对象（不落盘、不标脏）', async () => {
    const id = await acpConversation()
    domain.setAcpSessionState(id, { acpModes: modes('plan') })
    const before = domain.getConversation(id)!

    const next = domain.setAcpSessionState(id, { acpModes: modes('plan') })

    expect(next).toBe(before)
  })

  // 防回归：完整配置移除档位必须真正清掉旧值，且不能把会话顶到侧栏最前。
  it('null 清除旧思考档，undefined 保留；重复清除不落盘', async () => {
    const id = await acpConversation()
    const thought = { configId: 'effort', current: 'high', options: [{ value: 'high', name: 'High' }] }
    domain.setAcpSessionState(id, { acpThoughtLevel: thought, acpModes: modes('plan') })
    const before = domain.getConversation(id)!
    expect(domain.setAcpSessionState(id, { acpThoughtLevel: undefined })).toBe(before)
    const next = domain.setAcpSessionState(id, { acpThoughtLevel: null })
    expect(next.acpThoughtLevel).toBeUndefined()
    expect(next.acpModes).toEqual(modes('plan'))
    expect(next.updatedAt).toBe(before.updatedAt)
    expect(domain.setAcpSessionState(id, { acpThoughtLevel: null })).toBe(next)
  })
})

/**
 * 会话的「更新时间」只该由**真正发生对话**来推进（侧栏按它倒序排）。
 *
 * 切模型 / 改思考强度 / 改上下文窗口这类配置操作走 `setConversationTarget`，
 * 它们不是一次对话；早期顺手写 `updatedAt: Date.now()`，于是用户只是换了下模型，
 * 那条会话就跳到列表最上面。这里钉住：配置操作不动 `updatedAt`，
 * 而发新消息 / 消息结束（`appendMessages`）照常推进。
 */
describe('会话 updatedAt · 只由消息事件推进', () => {
  async function seeded() {
    const ws = await domain.addWorkspace({ path: dataDir })
    const model = domain.saveModel({
      name: 'cfg',
      kind: 'openai',
      models: [{ id: 'm-old', name: 'old' }, { id: 'm-new', name: 'new' }]
    })
    const conv = domain.saveConversation({ workspaceId: ws.id, title: '会话' })
    return { conv, model }
  }

  it('切换模型 / 思考强度 / 上下文窗口都不动 updatedAt', async () => {
    const { conv, model } = await seeded()
    domain.setConversationTarget(conv.id, {
      backend: 'builtin', configId: model.id, modelId: 'm-old'
    })
    const before = domain.getConversation(conv.id)!

    // 把时间推到未来：若配置操作误刷 updatedAt，它会被写成 future 而暴露
    const future = before.updatedAt + 3_600_000
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(future)
    try {
      const next = domain.setConversationTarget(conv.id, {
        backend: 'builtin', configId: model.id, modelId: 'm-new',
        reasoningEffort: 'high', contextWindow: 8000
      })

      expect(next.modelId).toBe('m-new')
      expect(next.reasoningEffort).toBe('high')
      expect(next.updatedAt).toBe(before.updatedAt)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('发新消息（appendMessages）照常推进 updatedAt', async () => {
    const { conv } = await seeded()
    const before = domain.getConversation(conv.id)!
    const future = before.updatedAt + 3_600_000
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(future)
    try {
      const next = domain.appendMessages(conv.id, [
        { id: 'u', role: 'user', createdAt: future, parts: [{ type: 'text', text: 'hi' }] }
      ])
      expect(next.updatedAt).toBe(future)
      expect(next.updatedAt).toBeGreaterThan(before.updatedAt)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('队列入队 / 暂停 / 出队也不动 updatedAt（都不是对话事件）', async () => {
    const { conv } = await seeded()
    domain.mutateConversationQueue(conv.id, [
      { type: 'enqueue', item: { id: 'q1', text: '排队中', createdAt: 1 } }
    ])
    const before = domain.getConversation(conv.id)!
    const future = before.updatedAt + 3_600_000
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(future)
    try {
      const enqueued = domain.mutateConversationQueue(conv.id, [
        { type: 'enqueue', item: { id: 'q2', text: '再来一条', createdAt: 2 } }
      ])
      expect(enqueued.updatedAt).toBe(before.updatedAt)

      const paused = domain.mutateConversationQueue(conv.id, [
        { type: 'pause', paused: true }
      ])
      expect(paused.updatedAt).toBe(before.updatedAt)

      const dispatched = domain.markConversationQueueItemDispatched(conv.id, 'q1')
      expect(dispatched.updatedAt).toBe(before.updatedAt)

      const failed = domain.setConversationQueueFailure(conv.id)
      expect(failed.updatedAt).toBe(before.updatedAt)
    } finally {
      nowSpy.mockRestore()
    }
  })
})

/**
 * 防的回归：检测结果（health）落错地方。
 *
 * - 写进配置后，刷新 / 换客户端要能读到；
 * - 命令没变时保存配置（比如只改名字）不能把检测结论冲掉；
 * - 命令一变，旧结论必须清空；
 * - 检测是异步的，跑完时命令已经变了就不能再写旧结果。
 */
describe('ACP agent 检测状态', () => {
  function addAgent(): ReturnType<AgentDomain['saveAcpAgent']> {
    return domain.saveAcpAgent({ name: 'Codex', command: 'codex-acp', args: [] })
  }

  it('health 与模型清单一次写入，并能从列表读回', () => {
    const agent = addAgent()

    const next = domain.recordAcpAgentCheck(agent.id, {
      expectedKey: acpAgentKey(agent),
      health: { status: 'ok', checkedAt: 123 },
      models: [{ value: 'gpt-5', name: 'GPT-5' }]
    })

    expect(next.health).toEqual({ status: 'ok', checkedAt: 123 })
    expect(next.models).toEqual([{ value: 'gpt-5', name: 'GPT-5' }])
    const stored = domain.listAcpAgents().find((item) => item.id === agent.id)
    expect(stored?.health).toEqual({ status: 'ok', checkedAt: 123 })
  })

  it('命令没变时保存配置保留 health；改了命令就清空', () => {
    const agent = addAgent()
    domain.recordAcpAgentCheck(agent.id, {
      expectedKey: acpAgentKey(agent),
      health: { status: 'ok', checkedAt: 123 }
    })

    const renamed = domain.saveAcpAgent({
      id: agent.id,
      name: 'Codex 改名',
      command: agent.command,
      args: agent.args
    })
    expect(renamed.health?.status).toBe('ok')

    const changed = domain.saveAcpAgent({
      id: agent.id,
      name: 'Codex',
      command: 'gemini',
      args: ['--acp']
    })
    expect(changed.health).toBeUndefined()
  })

  it('检测期间命令被改掉：拒绝写入旧结果', () => {
    const agent = addAgent()
    const oldKey = acpAgentKey(agent)
    domain.saveAcpAgent({
      id: agent.id,
      name: 'Codex',
      command: 'gemini',
      args: ['--acp']
    })

    expect(() =>
      domain.recordAcpAgentCheck(agent.id, {
        expectedKey: oldKey,
        health: { status: 'error', checkedAt: 456, error: '旧命令的结果' }
      })
    ).toThrow('已被修改')
    expect(domain.listAcpAgents().find((item) => item.id === agent.id)?.health).toBeUndefined()
  })
})

/**
 * 防的回归：配置里的启动环境变量被**编辑一下名字就丢掉**，或者改完变量还挂着旧的
 * 「检测正常」。
 *
 * - 不传 `env` 必须沿用旧值（设置页 / 工具都是「只传要改的字段」）；
 * - 传空对象才是清空，且不落空对象；
 * - env 一变，上次检测结论就过期（它描述的是另一套启动配置）。
 */
describe('ACP 启动环境变量', () => {
  it('落盘后能读回；不传沿用旧值，空对象清空且不落空字段', () => {
    const agent = domain.saveAcpAgent({
      name: 'Pi',
      command: 'pi-acp',
      env: { PI_ACP_PI_COMMAND: '/opt/node/bin/pi' }
    })
    expect(agent.env).toEqual({ PI_ACP_PI_COMMAND: '/opt/node/bin/pi' })

    const renamed = domain.saveAcpAgent({ id: agent.id, name: 'Pi 改名', command: 'pi-acp' })
    expect(renamed.env).toEqual({ PI_ACP_PI_COMMAND: '/opt/node/bin/pi' })

    const cleared = domain.saveAcpAgent({ id: agent.id, name: 'Pi', command: 'pi-acp', env: {} })
    expect(cleared.env).toBeUndefined()
    expect(domain.listAcpAgents().find((item) => item.id === agent.id)).not.toHaveProperty('env')
  })

  it('键去空白、空键丢弃', () => {
    const agent = domain.saveAcpAgent({
      name: 'Pi',
      command: 'pi-acp',
      env: { '  PATH  ': '/custom/bin', '  ': 'x' }
    })
    expect(agent.env).toEqual({ PATH: '/custom/bin' })
  })

  it('env 变了清空检测结论；只改名字时保留', () => {
    const agent = domain.saveAcpAgent({
      name: 'Pi',
      command: 'pi-acp',
      env: { PI_ACP_PI_COMMAND: '/opt/node/bin/pi' }
    })
    domain.recordAcpAgentCheck(agent.id, {
      expectedKey: acpAgentKey(agent),
      expectedEnv: agent.env,
      health: { status: 'ok', checkedAt: 123 }
    })

    const renamed = domain.saveAcpAgent({
      id: agent.id,
      name: 'Pi 改名',
      command: 'pi-acp',
      env: { PI_ACP_PI_COMMAND: '/opt/node/bin/pi' }
    })
    expect(renamed.health?.status).toBe('ok')

    const changed = domain.saveAcpAgent({
      id: agent.id,
      name: 'Pi',
      command: 'pi-acp',
      env: { PI_ACP_PI_COMMAND: '/other/pi' }
    })
    expect(changed.health).toBeUndefined()

    // 检测跑完时环境变量已经被改掉：旧结论不能再写回去（与「命令被改」同一条理由）
    expect(() =>
      domain.recordAcpAgentCheck(agent.id, {
        expectedKey: acpAgentKey(agent),
        expectedEnv: { PI_ACP_PI_COMMAND: '/opt/node/bin/pi' },
        health: { status: 'ok', checkedAt: 456 }
      })
    ).toThrow('已被修改')
  })
})

/** 防回归：图标走 addWorkspace 逐字段重建，改名不能把它抹掉（同 container 那个坑）。 */
describe('项目图标', () => {
  it('设图标后改名仍保留；显式传 null 清除', async () => {
    const icon = 'data:image/png;base64,iVBORw0KGgo='
    const created = await domain.addWorkspace({ path: dataDir, iconData: icon })
    expect(created.iconData).toBe(icon)

    const renamed = await domain.addWorkspace({ id: created.id, path: created.path, name: '新名字' })
    expect(renamed.iconData).toBe(icon)
    expect(domain.getWorkspace(created.id)?.iconData).toBe(icon)

    const cleared = await domain.addWorkspace({ id: created.id, path: created.path, iconData: null })
    expect(cleared.iconData).toBeUndefined()
    expect(domain.getWorkspace(created.id)?.iconData).toBeUndefined()
  })
})

/** 防回归：TOFU 信任按 host:port 存、默认端口归一，重启后仍在；撤销生效。 */
describe('已信任主机密钥', () => {
  it('upsert 按 host:port 归一；重启后仍在；撤销生效', async () => {
    expect(domain.listTrustedHostKeys()).toEqual([])
    domain.trustHostKey({
      host: 'Example.COM', port: 22, fingerprint: 'SHA256:aaa', algorithm: 'ssh-ed25519'
    })
    // 默认端口归一：传 22 与不传是同一条
    domain.trustHostKey({
      host: 'example.com', fingerprint: 'SHA256:bbb', algorithm: 'ssh-ed25519'
    })
    expect(domain.listTrustedHostKeys()).toHaveLength(1)
    expect(domain.findTrustedHostKey('example.com', 22)?.fingerprint).toBe('SHA256:bbb')

    await store.flush()
    const reopened = new AgentDomain(await JsonStore.open(dataDir))
    expect(reopened.findTrustedHostKey('example.com', 22)?.fingerprint).toBe('SHA256:bbb')

    expect(reopened.removeTrustedHostKey('example.com', 22)).toEqual([])
    expect(reopened.findTrustedHostKey('example.com', 22)).toBeUndefined()
  })

  it('缺字段 / 坏条目在读盘时丢弃，不让整份配置起不来', async () => {
    await store.mutate((d) => {
      ;(d as unknown as { trustedHostKeys: unknown[] }).trustedHostKeys = [
        { host: 'ok', port: 2222, fingerprint: 'SHA256:x', algorithm: 'ssh-ed25519', createdAt: 1, updatedAt: 2 },
        { host: '', port: 22, fingerprint: 'SHA256:y', algorithm: 'ssh-ed25519' },
        { host: 'no-fp', port: 22, algorithm: 'ssh-ed25519' },
        null
      ]
    })
    await store.flush()
    const reopened = new AgentDomain(await JsonStore.open(dataDir))
    expect(reopened.listTrustedHostKeys()).toHaveLength(1)
    expect(reopened.listTrustedHostKeys()[0].host).toBe('ok')
  })
})


/** 防回归：原生消息按永久 ID 绑定，重复正文不串记录；签出与清空不能遗失或复活原生内容。 */
it('原生记录按 ID 绑定已保存的输入，签出隔离复制，清空后重启也不复活', async () => {
  const workspace = await domain.addWorkspace({ path: dataDir })
  const conversation = domain.saveConversation({ workspaceId: workspace.id })
  const native: NativeHistory = { session: 'native-session', custom: [], messages: [
    { id: 'entry-u', message: { role: 'user', content: 'actual input', timestamp: 1 } }
  ] }
  domain.appendMessages(conversation.id, [{ id: 'u', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'same' }] }])
  domain.appendMessages(conversation.id, [{ id: 'a', role: 'assistant', createdAt: 2, parts: [{ type: 'text', text: 'same' }] }], undefined, undefined,
    { u: native, removed: native })
  const saved = domain.getConversation(conversation.id)!
  expect(saved.messages[0]![NATIVE_HISTORY]).toEqual(native)
  expect(saved.messages[1]![NATIVE_HISTORY]).toBeUndefined()
  const fork = domain.forkConversation(conversation.id, 'u')
  expect(fork.messages).toHaveLength(1)
  expect(fork.messages[0]![NATIVE_HISTORY]).toEqual(native)
  expect(fork.messages[0]![NATIVE_HISTORY]).not.toBe(saved.messages[0]![NATIVE_HISTORY])
  domain.clearConversation(conversation.id)
  await store.flush()
  const reopened = new AgentDomain(await JsonStore.open(dataDir))
  expect(reopened.getConversation(conversation.id)!.messages).toEqual([])
  expect(reopened.getConversation(fork.id)!.messages[0]![NATIVE_HISTORY]).toEqual(native)
  expect(JSON.stringify(reopened.getConversation(fork.id))).not.toContain('actual input')
})

/** 防回归：流式副本不是正文真源，刷新前后的历史接口必须都读取同一原生投影。 */
it('助手历史热缓存与重启后的正文都来自原生消息而非流式副本', async () => {
  const workspace = await domain.addWorkspace({ path: dataDir })
  const conversation = domain.saveConversation({ workspaceId: workspace.id })
  const native: NativeHistory = { session: 's', custom: [], messages: [{ id: 'entry', message: {
    role: 'assistant', timestamp: 1, api: 'api', provider: 'provider', model: 'model', usage: {}, stopReason: 'stop',
    content: [{ type: 'text', text: 'native final body', textSignature: 'private-signature' }]
  } }] }
  domain.appendMessages(conversation.id, [{ id: 'a', role: 'assistant', createdAt: 1,
    parts: [{ type: 'text', text: 'stale streamed text' }] }], undefined, undefined, { a: native })
  expect(domain.getConversation(conversation.id)!.messages[0]!.parts).toEqual([{ type: 'text', text: 'native final body' }])
  await store.flush()
  const reopened = new AgentDomain(await JsonStore.open(dataDir))
  expect(reopened.getConversation(conversation.id)!.messages[0]!.parts).toEqual([{ type: 'text', text: 'native final body' }])
  expect(JSON.stringify(reopened.getConversation(conversation.id))).not.toContain('private-signature')
})
