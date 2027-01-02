/**
 * 会话标题的**服务端调度**：什么时候生成、写回前怎么防覆盖、失败吞不吞。
 *
 * 防的回归：
 * 0. 设置里没选「标题生成模型」时**一次请求都不发**（它是开关，不是「可选覆盖」）；
 * 1. 后台命名把用户刚手改的名字覆盖掉（写入前必须再比对一次占位标题）；
 * 2. 润色把 `updatedAt` 刷新了 —— 会话莫名跳到侧栏最上面；
 * 3. 标题失败不能影响对话，但必须在后台任务与应用日志里可见（含空回复、配置失效）。
 * 4. ACP 本地历史恒为空，后续轮不能再被当作首轮，也不能广播错误的标题。
 * 5. 粘贴围栏复用共享协议：完整围栏剥掉，未闭合的普通文本不能被标题单独吞掉。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentConversation } from '@fizz/workspace/conversation-types'
import type { AiModelConfig } from '@fizz/workspace/model-settings'

const { generateConversationTitle } = vi.hoisted(() => ({
  generateConversationTitle: vi.fn()
}))

vi.mock('@fizz/agent', () => ({
  generateConversationTitle,
  buildConversationTitlePrompt: (s: { userText?: string }) => ({ system: 'SYS', prompt: s.userText ? `PROMPT:${s.userText}` : '' }),
  sanitizeConversationTitle: (raw: string) => raw.trim().split(/\r?\n/)[0] || undefined
}))

const { runAcpAgent, abortAcpTurn } = vi.hoisted(() => ({ runAcpAgent: vi.fn(), abortAcpTurn: vi.fn() }))
vi.mock('@fizz/acp', () => ({ runAcpAgent, abortAcpTurn }))

const { domain } = vi.hoisted(() => ({
  domain: {
    getConversation: vi.fn(),
    renameConversation: vi.fn(),
    getConversationTitleModel: vi.fn(),
    resolveModelConfig: vi.fn(),
    getWorkspace: vi.fn(),
    listWorkspaces: vi.fn(() => []),
    resolveAcpAgent: vi.fn()
  }
}))

vi.mock('./state', () => ({ domain }))

const { appLog } = vi.hoisted(() => ({ appLog: { warn: vi.fn(), error: vi.fn() } }))
vi.mock('@fizz/workspace', () => ({ appLog }))
vi.mock('@fizz/tools', () => ({ cleanLogLine: (text: string) => text }))

const { scheduleConversationTitle, initialConversationTitle } = await import('./conversation-title')
const { clearFinishedBackgroundTasks, listBackgroundTasks, getBackgroundTaskDetail, getBackgroundTask } =
  await import('./background-tasks')

const modelConfig = {
  id: 'cfg-1',
  name: '测试网关',
  kind: 'openai-compatible',
  models: [{ id: 'gpt-test' }],
  model: 'gpt-test'
} as unknown as AiModelConfig

function conversation(overrides: Partial<AgentConversation> = {}): AgentConversation {
  return {
    id: 'c1',
    workspaceId: 'w1',
    title: '截断标题',
    messages: [{ id: 'u1', role: 'user', parts: [{ type: 'text', text: '帮我修登录跳转' }], createdAt: 1 }],
    createdAt: 1,
    updatedAt: 1,
    ...overrides
  } as AgentConversation
}

/** 让 fire-and-forget 的自动命名跑完（微任务队列排空） */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  vi.clearAllMocks()
  clearFinishedBackgroundTasks()
  // 默认「设置里选好了一档便宜的标题模型」
  domain.getConversationTitleModel.mockReturnValue({ configId: 'cfg-1', modelId: 'gpt-test' })
  domain.resolveModelConfig.mockReturnValue(modelConfig)
  domain.getWorkspace.mockReturnValue({ id: 'w1', name: 'w1', path: '/w1', createdAt: 1, updatedAt: 1 })
  domain.resolveAcpAgent.mockReturnValue({ id: 'acp-title', name: 'Title ACP' })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('scheduleConversationTitle', () => {
  it('占位标题仍是当前标题时写入模型标题，且不 bump updatedAt', async () => {
    const current = conversation()
    domain.getConversation.mockReturnValue(current)
    generateConversationTitle.mockResolvedValue('修复登录跳转')

    scheduleConversationTitle({
      conversationId: 'c1',
      placeholder: '截断标题',
      userText: '帮我修登录跳转'
    })
    await flush()

    expect(generateConversationTitle).toHaveBeenCalledTimes(1)
    expect(domain.renameConversation).toHaveBeenCalledWith('c1', '修复登录跳转', { touch: false })
  })

  it('设置里没选标题生成模型：一次请求都不发（不回落会话自己的模型）', async () => {
    domain.getConversation.mockReturnValue(conversation())
    domain.getConversationTitleModel.mockReturnValue(null)

    scheduleConversationTitle({
      conversationId: 'c1',
      placeholder: '截断标题',
      userText: '你好'
    })
    await flush()

    expect(domain.resolveModelConfig).not.toHaveBeenCalled()
    expect(generateConversationTitle).not.toHaveBeenCalled()
    expect(domain.renameConversation).not.toHaveBeenCalled()
  })

  it('设置指向的配置已被删：任务失败可见，不拿会话模型顶上', async () => {
    domain.getConversation.mockReturnValue(conversation())
    domain.resolveModelConfig.mockImplementation(() => {
      throw new Error('模型配置不存在')
    })

    scheduleConversationTitle({
      conversationId: 'c1',
      placeholder: '截断标题',
      userText: '你好'
    })
    await flush()

    expect(generateConversationTitle).not.toHaveBeenCalled()
    expect(domain.renameConversation).not.toHaveBeenCalled()
    expect(appLog.warn).toHaveBeenCalled()
    expect(listBackgroundTasks()).toEqual([
      expect.objectContaining({ status: 'failed', error: expect.stringContaining('模型配置不存在') })
    ])
  })

  it('发请求前已被改名：一次请求都不发', async () => {
    domain.getConversation.mockReturnValue(conversation({ title: '用户自己起的' }))

    scheduleConversationTitle({
      conversationId: 'c1',
      placeholder: '截断标题',
      userText: '你好'
    })
    await flush()

    expect(generateConversationTitle).not.toHaveBeenCalled()
    expect(domain.renameConversation).not.toHaveBeenCalled()
  })

  it('生成期间被改名：结果丢弃（不覆盖用户的手改名）', async () => {
    domain.getConversation
      .mockReturnValueOnce(conversation())
      .mockReturnValueOnce(conversation({ title: '用户自己起的' }))
    generateConversationTitle.mockResolvedValue('模型起的名字')

    scheduleConversationTitle({
      conversationId: 'c1',
      placeholder: '截断标题',
      userText: '你好'
    })
    await flush()

    expect(domain.renameConversation).not.toHaveBeenCalled()
  })

  it('生成失败不抛、不改标题，但后台任务与应用日志都能看到原因', async () => {
    domain.getConversation.mockReturnValue(conversation())
    generateConversationTitle.mockRejectedValue(new Error('502 bad gateway'))

    scheduleConversationTitle({
      conversationId: 'c1',
      placeholder: '截断标题',
      userText: '你好'
    })
    await flush()

    expect(domain.renameConversation).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalled()
    expect(listBackgroundTasks()).toEqual([
      expect.objectContaining({ kind: 'conversation-title', status: 'failed', error: '502 bad gateway' })
    ])
    expect(appLog.warn).toHaveBeenCalled()
  })

  it('空标题不能被当作任务成功，日志包含模型和会话定位信息', async () => {
    domain.getConversation.mockReturnValue(conversation({ backend: 'acp' }))
    generateConversationTitle.mockResolvedValue(undefined)
    scheduleConversationTitle({ conversationId: 'c1', placeholder: '截断标题', userText: '你好' })
    await flush()
    const [task] = listBackgroundTasks()
    expect(task.status).toBe('failed')
    const logs = getBackgroundTaskDetail(task.id)?.logs.map((line) => line.text).join('\n')
    expect(logs).toContain('gpt-test')
    expect(logs).toContain('c1')
    expect(logs).toContain('acp')
  })

  it('取消标题任务会传递中止信号，迟到结果不能改标题', async () => {
    domain.getConversation.mockReturnValue(conversation())
    let resolve!: (title: string) => void
    generateConversationTitle.mockImplementation(() => new Promise<string>((done) => { resolve = done }))
    scheduleConversationTitle({ conversationId: 'c1', placeholder: '截断标题', userText: '你好' })
    const [task] = listBackgroundTasks()
    const canceled = getBackgroundTask(task.id)!.cancel()
    expect(generateConversationTitle.mock.calls[0][0].abortSignal.aborted).toBe(true)
    resolve('迟到标题')
    await canceled
    expect(domain.renameConversation).not.toHaveBeenCalled()
    expect(listBackgroundTasks()[0].status).toBe('canceled')
  })

  it('整项任务超时后失败可见，迟到结果不能改标题，且允许再次调度', async () => {
    const timeout = new AbortController()
    const timeoutSignal = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
    domain.getConversation.mockReturnValue(conversation())
    let resolve!: (title: string) => void
    generateConversationTitle.mockImplementation(() => new Promise<string>((done) => { resolve = done }))
    const input = { conversationId: 'c1', placeholder: '截断标题', userText: '你好' }
    scheduleConversationTitle(input)
    expect(timeoutSignal).toHaveBeenCalledWith(60_000)
    timeout.abort(new DOMException('timeout', 'TimeoutError'))
    resolve('迟到标题')
    await flush()
    expect(domain.renameConversation).not.toHaveBeenCalled()
    expect(listBackgroundTasks()[0]).toMatchObject({ status: 'failed', error: expect.stringContaining('超时') })

    timeoutSignal.mockReturnValue(new AbortController().signal)
    generateConversationTitle.mockResolvedValue('重试成功')
    scheduleConversationTitle(input)
    await flush()
    expect(domain.renameConversation).toHaveBeenCalledWith('c1', '重试成功', { touch: false })
  })

  it('错误包含密钥时，任务、应用日志和控制台都只记录脱敏消息', async () => {
    domain.getConversation.mockReturnValue(conversation())
    domain.resolveModelConfig.mockReturnValue({ ...modelConfig, apiKey: 'fake-secret-key' })
    generateConversationTitle.mockRejectedValue(new Error('invalid credential fake-secret-key'))
    scheduleConversationTitle({ conversationId: 'c1', placeholder: '截断标题', userText: '你好' })
    await flush()
    const [task] = listBackgroundTasks()
    expect(task.error).toBe('invalid credential [redacted]')
    expect(JSON.stringify(getBackgroundTaskDetail(task.id))).not.toContain('fake-secret-key')
    expect(JSON.stringify(appLog.warn.mock.calls)).not.toContain('fake-secret-key')
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('fake-secret-key')
  })

  it('同一会话正在生成时重复调度，只登记一条任务、只请求一次', async () => {
    domain.getConversation.mockReturnValue(conversation())
    let resolve!: (title: string) => void
    generateConversationTitle.mockImplementation(() => new Promise<string>((done) => { resolve = done }))
    const input = { conversationId: 'c1', placeholder: '截断标题', userText: '你好' }
    scheduleConversationTitle(input)
    scheduleConversationTitle(input)
    expect(generateConversationTitle).toHaveBeenCalledTimes(1)
    expect(listBackgroundTasks()).toHaveLength(1)
    resolve('标题')
    await flush()
  })

  it('模型给回同一个名字：不写库（省一次无意义的快照推送）', async () => {
    domain.getConversation.mockReturnValue(conversation())
    generateConversationTitle.mockResolvedValue('截断标题')

    scheduleConversationTitle({
      conversationId: 'c1',
      placeholder: '截断标题',
      userText: '你好'
    })
    await flush()

    expect(domain.renameConversation).not.toHaveBeenCalled()
  })

  it('只用设置里那一档模型（与这一轮会话用的模型无关）', async () => {
    const smallConfig = { ...modelConfig, id: 'small-cfg' } as AiModelConfig
    domain.getConversation.mockReturnValue(conversation())
    domain.getConversationTitleModel.mockReturnValue({ configId: 'small-cfg', modelId: 'mini' })
    domain.resolveModelConfig.mockReturnValue(smallConfig)
    generateConversationTitle.mockResolvedValue('模型标题')

    scheduleConversationTitle({
      conversationId: 'c1',
      placeholder: '截断标题',
      userText: '你好'
    })
    await flush()

    expect(domain.resolveModelConfig).toHaveBeenCalledWith('small-cfg', 'mini')
    expect(generateConversationTitle).toHaveBeenCalledWith(expect.objectContaining({ model: expect.objectContaining({ id: 'small-cfg' }) }))
  })
})

describe('initialConversationTitle：ACP 不能按空历史反复触发首轮命名', () => {
  it('内置会话仍按首轮本地历史判定，截断不劈开 emoji', () => {
    expect(initialConversationTitle(conversation({ messages: [] }), '😀'.repeat(31))).toBe('😀'.repeat(30))
    expect(initialConversationTitle(conversation(), '后续输入')).toBeUndefined()
  })

  it('新建 ACP 首条文本与纯附件均产生占位标题', () => {
    const fresh = conversation({ backend: 'acp', messages: [], title: '新会话' })
    expect(initialConversationTitle(fresh, '帮我修登录跳转')).toBe('帮我修登录跳转')
    expect(initialConversationTitle(fresh, undefined, ['截图.png'])).toBe('截图.png')
  })

  it.each(['首轮截断名', '模型生成名', '用户手动名'])('ACP 已有标题「%s」：不重排命名、不伪造本轮标题', (title) => {
    expect(initialConversationTitle(conversation({ backend: 'acp', messages: [], title }), '第二轮输入')).toBeUndefined()
  })

  it('首条消息带粘贴块时，标题取围栏内的原文而不是围栏标记', () => {
    const fresh = conversation({ messages: [] })
    expect(
      initialConversationTitle(fresh, '```pasted-text\n这是 PHP 编码规范的…\n```')
    ).toBe('这是 PHP 编码规范的…')
    // 用户自己的提示词排在块前面时优先它（第一行就是人写的那句）
    expect(
      initialConversationTitle(fresh, '看下这段：\n```pasted-text\n一大段原文\n```')
    ).toBe('看下这段： 一大段原文')
  })

  it('粘贴协议只剥完整围栏，未闭合围栏与原文中的内层代码围栏照留', () => {
    const fresh = conversation({ messages: [] })
    expect(initialConversationTitle(fresh, '```pasted-text\n未闭合')).toBe('```pasted-text 未闭合')
    expect(initialConversationTitle(fresh, '````pasted-text\n```ts\nx\n```\n````')).toBe('```ts x ```')
  })

  it('标题生成模型设为 ACP agent 时走一次性外部会话生成并回收进程', async () => {
    const current = conversation()
    domain.getConversation.mockReturnValue(current)
    domain.getConversationTitleModel.mockReturnValue({ acpAgentId: 'acp-title' })
    runAcpAgent.mockImplementation(async (opts: { onEvent?: (e: unknown) => void }) => {
      opts.onEvent?.({ type: 'text-delta', delta: '修复登录跳转\n解释第二行' })
      return { finishReason: 'done' }
    })

    scheduleConversationTitle({ conversationId: 'c1', placeholder: '截断标题', userText: '帮我修登录跳转' })
    await flush()

    expect(runAcpAgent).toHaveBeenCalledTimes(1)
    const opts = runAcpAgent.mock.calls[0]![0]
    expect(opts.conversationId.startsWith('probe::title-')).toBe(true)
    expect(opts.requestPermission).toBeUndefined()
    expect(generateConversationTitle).not.toHaveBeenCalled()
    expect(domain.resolveModelConfig).not.toHaveBeenCalled()
    expect(domain.renameConversation).toHaveBeenCalledWith('c1', '修复登录跳转', { touch: false })
    expect(abortAcpTurn).toHaveBeenCalledWith('acp-title', opts.conversationId)
  })
})
