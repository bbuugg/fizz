/**
 * 会话标题的**服务端调度**：什么时候生成、写回前怎么防覆盖、失败吞不吞。
 *
 * 防的回归：
 * 0. 设置里没选「标题生成模型」时**一次请求都不发**（它是开关，不是「可选覆盖」）；
 * 1. 后台命名把用户刚手改的名字覆盖掉（写入前必须再比对一次占位标题）；
 * 2. 润色把 `updatedAt` 刷新了 —— 会话莫名跳到侧栏最上面；
 * 3. 标题请求失败把整轮对话带挂 / 在界面上弹红（这里只记日志，永不抛）。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentConversation, AiModelConfig } from '@fizz/contracts/types'

const { generateConversationTitle, resolveModel } = vi.hoisted(() => ({
  generateConversationTitle: vi.fn(),
  resolveModel: vi.fn(() => ({ id: 'fake-model' }))
}))

vi.mock('@fizz/agent', () => ({ generateConversationTitle, resolveModel }))

const { domain } = vi.hoisted(() => ({
  domain: {
    getConversation: vi.fn(),
    renameConversation: vi.fn(),
    getConversationTitleModel: vi.fn(),
    resolveModelConfig: vi.fn()
  }
}))

vi.mock('./state', () => ({ domain }))

const { scheduleConversationTitle } = await import('./conversation-title')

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
  // 默认「设置里选好了一档便宜的标题模型」
  domain.getConversationTitleModel.mockReturnValue({ configId: 'cfg-1', modelId: 'gpt-test' })
  domain.resolveModelConfig.mockReturnValue(modelConfig)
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

  it('设置指向的配置已被删：静默跳过，不拿会话模型顶上', async () => {
    domain.getConversation.mockReturnValue(conversation())
    domain.resolveModelConfig.mockImplementation(() => {
      throw new Error('模型配置不存在')
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)

    scheduleConversationTitle({
      conversationId: 'c1',
      placeholder: '截断标题',
      userText: '你好'
    })
    await flush()

    expect(generateConversationTitle).not.toHaveBeenCalled()
    expect(domain.renameConversation).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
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

  it('生成失败只记日志：不抛、不写库', async () => {
    domain.getConversation.mockReturnValue(conversation())
    generateConversationTitle.mockRejectedValue(new Error('502 bad gateway'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)

    scheduleConversationTitle({
      conversationId: 'c1',
      placeholder: '截断标题',
      userText: '你好'
    })
    await flush()

    expect(domain.renameConversation).not.toHaveBeenCalled()
    expect(error).toHaveBeenCalled()
    error.mockRestore()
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
    expect(resolveModel).toHaveBeenCalledWith(expect.objectContaining({ id: 'small-cfg' }))
  })
})
