/**
 * 会话标题的模型命名（清洗 / 提示词 / 生成）。
 *
 * 防的回归：
 * 1. 模型不听话（回 JSON、包引号、带「标题：」前缀、写成两句）时把脏东西写进侧栏；
 * 2. 没有任何可用内容（空文本 + 无附件）还照样发一次计费请求；
 * 3. 清洗被截断时把 emoji / 生僻字劈成半个代理对（`slice` 按 UTF-16 元算的老坑）；
 * 4. 思考耗尽输出预算后空回复被当成成功；长度截断须扩预算重试，仍失败须给出原因。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiModelConfig } from '@fizz/workspace/model-settings'

const { completePiText } = vi.hoisted(() => ({ completePiText: vi.fn() }))

vi.mock('./pi-completion', () => ({ completePiText }))

const {
  buildConversationTitlePrompt,
  generateConversationTitle,
  sanitizeConversationTitle,
  MAX_CONVERSATION_TITLE_CHARS
} = await import('./conversation-title')

const model = {} as AiModelConfig

beforeEach(() => {
  completePiText.mockReset()
})

describe('sanitizeConversationTitle', () => {
  it('回 JSON 时取 title 字段', () => {
    expect(sanitizeConversationTitle('{"title":"修复 SSE 心跳超时"}')).toBe('修复 SSE 心跳超时')
  })

  it('整段被代码围栏包住时先拆围栏', () => {
    expect(sanitizeConversationTitle('```json\n{"title":"迁移 Postgres 连接池"}\n```')).toBe(
      '迁移 Postgres 连接池'
    )
  })

  it('去掉「标题：」前缀、包裹引号与句末标点', () => {
    expect(sanitizeConversationTitle('标题：「重构设置页」')).toBe('重构设置页')
    expect(sanitizeConversationTitle('Title: Refactor settings page.')).toBe(
      'Refactor settings page'
    )
  })

  it('只取第一行：后面跟着解释的不要', () => {
    expect(sanitizeConversationTitle('修复登录跳转\n\n因为 cookie 过期了')).toBe('修复登录跳转')
  })

  it('没有可用内容时返回 undefined', () => {
    expect(sanitizeConversationTitle('   ')).toBeUndefined()
    expect(sanitizeConversationTitle('"""')).toBeUndefined()
    expect(sanitizeConversationTitle('标题：')).toBeUndefined()
  })

  it('按码点截断，不劈开 emoji', () => {
    const raw = '🚀'.repeat(5)
    const cut = sanitizeConversationTitle(raw, 3)
    expect(cut).toBe('🚀🚀🚀')
    expect([...(cut ?? '')].every((ch) => ch === '🚀')).toBe(true)
  })

  it('默认上限生效', () => {
    const title = sanitizeConversationTitle('a'.repeat(MAX_CONVERSATION_TITLE_CHARS + 20))
    expect(title).toHaveLength(MAX_CONVERSATION_TITLE_CHARS)
  })

  /**
   * 用户报的：首条消息「帮我看看这个项目是啥」被命名成
   * 「还没有看到项目内容呢，方便把项目文件或代码贴给我看看吗」——模型把「起名」当成了
   * 「回话」，而清洗层只去掉句末标点、把问号也啃了，于是一句反问挂在了侧栏上。
   */
  it('像在回话的输出一律当没生成（保留截断标题）', () => {
    expect(
      sanitizeConversationTitle('还没有看到项目内容呢，方便把项目文件或代码贴给我看看吗？')
    ).toBeUndefined()
    expect(sanitizeConversationTitle('还没有看到项目内容呢，方便把项目文件贴给我看看吗')).toBeUndefined()
    // 回话写成两行：问号在最后一行，只看首行会漏
    expect(
      sanitizeConversationTitle('还没有看到项目内容呢，\n方便把项目文件贴给我看看吗？')
    ).toBeUndefined()
    expect(sanitizeConversationTitle('Do you want me to inspect the repository?')).toBeUndefined()
    expect(sanitizeConversationTitle('抱歉，我看不到项目里的文件')).toBeUndefined()
    // 「吧」收尾同理：标题是名词性短语
    expect(sanitizeConversationTitle('先把项目结构发我吧')).toBeUndefined()
  })

  it('正常标题不受回话判定影响（含「你」但没有问句形态的照样留）', () => {
    expect(sanitizeConversationTitle('帮你把构建脚本改成 pnpm')).toBe('帮你把构建脚本改成 pnpm')
    expect(sanitizeConversationTitle('帮我看看这个项目是啥')).toBe('帮我看看这个项目是啥')
    expect(sanitizeConversationTitle('标题栏样式调整')).toBe('标题栏样式调整')
  })

  it('模型把作答落点「【标题】」抄回来时也能剥掉', () => {
    expect(sanitizeConversationTitle('【标题】修复 SSE 心跳超时')).toBe('修复 SSE 心跳超时')
    expect(sanitizeConversationTitle('【会话标题】重构设置页')).toBe('重构设置页')
  })
})

describe('buildConversationTitlePrompt', () => {
  it('按用户 / 附件 / 助手顺序组装', () => {
    const { system, prompt } = buildConversationTitlePrompt({
      userText: '帮我把构建脚本改到 pnpm',
      fileNames: ['package.json'],
      assistantText: '已经改好了'
    })
    expect(system).toContain('conversation title generator')
    expect(prompt).toContain('User:\n帮我把构建脚本改到 pnpm')
    expect(prompt).toContain('Attachments: package.json')
    expect(prompt).toContain('Assistant:\n已经改好了')
  })

  /**
   * 防回归：光有 system 指令不够 —— prompt 是一段「用户：…」的转录时，弱模型会直接
   * 接着回话。任务句必须在 prompt 里，末尾还得有一个明确的作答落点。
   */
  it('正文外面套任务框架，末尾给「【标题】」落点', () => {
    const { prompt } = buildConversationTitlePrompt({ userText: '帮我看看这个项目是啥' })
    expect(prompt).toContain('Task:')
    expect(prompt).toContain('do not answer questions')
    expect(prompt).toContain('Conversation opening:')
    expect(prompt.trimEnd().endsWith('[Title]')).toBe(true)
    // 正文仍在落点之前
    expect(prompt.indexOf('User:')).toBeLessThan(prompt.lastIndexOf('[Title]'))
  })

  it('什么都没给时 prompt 为空（调用方据此跳过请求）', () => {
    expect(buildConversationTitlePrompt({}).prompt).toBe('')
    expect(buildConversationTitlePrompt({ fileNames: ['  '] }).prompt).toBe('')
  })
})

describe('generateConversationTitle', () => {
  it('没有内容时不发请求', async () => {
    const title = await generateConversationTitle({ model })
    expect(title).toBeUndefined()
    expect(completePiText).not.toHaveBeenCalled()
  })

  it('拿到模型输出后清洗，并把 abortSignal 透传下去', async () => {
    completePiText.mockResolvedValue({ text: '“会话标题：修复心跳”' })
    const controller = new AbortController()
    const title = await generateConversationTitle({
      model,
      userText: 'SSE 空闲会断',
      abortSignal: controller.signal
    })
    expect(title).toBe('修复心跳')
    expect(completePiText).toHaveBeenCalledTimes(1)
    const args = completePiText.mock.calls[0][0]
    expect(args.model).toBe(model)
    expect(args.prompt).toContain('SSE 空闲会断')
    expect(args.abortSignal).toBe(controller.signal)
    expect(args.maxOutputTokens).toBeGreaterThan(0)
  })

  it('模型只回了空串：给出失败原因，不能静默保留占位标题', async () => {
    completePiText.mockResolvedValue({ text: '   ' })
    await expect(generateConversationTitle({ model, userText: '随便聊聊' })).rejects.toThrow('未返回标题正文')
    expect(completePiText).toHaveBeenCalledTimes(1)
  })

  it('思考耗尽预算导致空正文：扩大预算重试一次，拿到标题', async () => {
    completePiText
      .mockResolvedValueOnce({ text: '', finishReason: 'length', usage: { outputTokens: 2048 } })
      .mockResolvedValueOnce({ text: '排查 ACP 会话命名失败', finishReason: 'stop' })
    expect(await generateConversationTitle({ model, userText: '排查 ACP 标题' })).toBe('排查 ACP 会话命名失败')
    const [first, second] = completePiText.mock.calls.map(([args]) => args)
    expect(first.maxOutputTokens).toBeGreaterThanOrEqual(2048)
    expect(second.maxOutputTokens).toBeGreaterThan(first.maxOutputTokens)
  })

  it('扩大预算仍然耗尽：报告预算不足，不把思考或半截标题写入侧栏', async () => {
    completePiText.mockResolvedValue({ text: '半截标题', finishReason: 'length' })
    await expect(generateConversationTitle({ model, userText: '排查 ACP 标题' })).rejects.toThrow('输出预算')
    expect(completePiText).toHaveBeenCalledTimes(2)
  })

  /**
   * 用户报的现场：首条「帮我看看这个项目是啥」被模型当成一轮对话回话了。这种输出
   * 必须纠正重问一次（明确点出「刚才是回话，不是标题」），而不是把反问挂到侧栏上。
   */
  it('模型回话时纠正重问一次，拿到真标题', async () => {
    completePiText
      .mockResolvedValueOnce({ text: '还没有看到项目内容呢，方便把项目文件或代码贴给我看看吗？' })
      .mockResolvedValueOnce({ text: '查看项目内容与用途' })
    const title = await generateConversationTitle({ model, userText: '帮我看看这个项目是啥' })
    expect(title).toBe('查看项目内容与用途')
    expect(completePiText).toHaveBeenCalledTimes(2)
    // 第一次用原始提示词，第二次的 system 明确点出「上一次是在回答对话内容」
    expect(completePiText.mock.calls[0][0].system).not.toContain('上一次的回复')
    expect(completePiText.mock.calls[1][0].system).toContain('Your previous response')
    // 内容（prompt）两次一致：只是把「该干什么」说得更死
    expect(completePiText.mock.calls[1][0].prompt).toBe(completePiText.mock.calls[0][0].prompt)
  })

  it('纠正后仍然回话 → 放弃（调用方保留截断标题），不再无限重问', async () => {
    completePiText.mockResolvedValue({ text: '我需要更多信息，能先告诉我项目路径吗？' })
    expect(await generateConversationTitle({ model, userText: '看下项目' })).toBeUndefined()
    expect(completePiText).toHaveBeenCalledTimes(2)
  })

  it('上游失败如实抛出（由服务端调度器兜住并记日志）', async () => {
    completePiText.mockRejectedValue(new Error('401 unauthorized'))
    await expect(
      generateConversationTitle({ model, userText: '需要鉴权' })
    ).rejects.toThrow('401 unauthorized')
  })
})
