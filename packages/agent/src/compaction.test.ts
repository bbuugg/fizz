/**
 * 上下文压缩的纯逻辑与 Pi 网关降级，含切分安全边界与摘要输出上限的回归。
 *
 * 防的回归：
 * 1. 切点落在 tool-call / tool-result 中间 —— 下一轮 provider 400，或模型以为工具全被中止；
 * 2. 压缩请求失败把整轮对话带挂 —— 这里必须返回 undefined，调用方保持原上下文继续跑；
 * 3. 摘要不流式 —— 每生成一段都要 onDelta，前端才能与思考同款逐帧显示；
 * 4. 一轮长任务占满窗口却压不动 —— 切点只会前移到 user 边界，head 里只剩上一份摘要。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppContext, HooksService } from '@fizz/plugin'
import type { ModelMessage } from 'ai'
import type { AiModelConfig } from '@fizz/contracts/types'

const fetchMock = vi.hoisted(() => vi.fn<typeof fetch>())
vi.mock('./resolve-model', () => ({ debugHttpFetch: fetchMock, resolveModel: () => ({ modelId: 'custom-model' }) }))
vi.mock('./retry', async original => ({ ...await original<typeof import('./retry')>(), sleepWithSignal: async () => true }))

const {
  compactContext,
  compactionTailBudget,
  compactionThresholdTokens,
  historyToCompactContent,
  historyToCompactText,
  splitForCompaction
} = await import('./compaction')
const { piCompactionPolicy } = await import('./pi-history')
const { estimateMessagesTokens } = await import('./context')

const piModel = {
  kind: 'openai-compatible', baseURL: 'https://example.invalid/gateway/v1/', apiKey: 'test-only',
  model: 'custom-model', models: []
} as unknown as AiModelConfig

function summaryStream(chunks: string[], finish = 'stop') {
  const data = chunks.map((content, index) => ({
    id: 'chatcmpl-x', model: 'custom-model', object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: index === 0 ? { role: 'assistant', content } : { content }, finish_reason: null }]
  }))
  const final = {
    id: 'chatcmpl-x', model: 'custom-model', object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: {}, finish_reason: finish }],
    usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 }
  }
  const body = [...data, final].map(item => `data: ${JSON.stringify(item)}`).join('\n\n') + '\n\ndata: [DONE]\n\n'
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

it('压缩保留工具结果中的原生图片，transcript 不含图片编码', () => {
  const data = 'IMAGE_BASE64_PAYLOAD'.repeat(500)
  const content = historyToCompactContent([{
    role: 'tool', content: [{ type: 'tool-result', toolCallId: 'shot', toolName: 'browser_take_screenshot',
      output: { type: 'content', value: [
        { type: 'text', text: 'Screenshot evidence' },
        { type: 'file', mediaType: 'image/png', data: { type: 'data', data } }
      ] }
    }]
  }])
  expect(content).toContainEqual({ type: 'file', mediaType: 'image/png', data })
  const text = content.filter(part => part.type === 'text').map(part => part.text).join('\n')
  expect(text).toContain('Screenshot evidence')
  expect(text).not.toContain('IMAGE_BASE64_PAYLOAD')
  expect(text).toContain('shot')
})

const call = (id: string, file: string): ModelMessage => ({
  role: 'assistant',
  content: [{ type: 'tool-call', toolCallId: id, toolName: 'read', input: { path: file } }]
})
const result = (id: string, value = 'ok'): ModelMessage => ({
  role: 'tool',
  content: [{ type: 'tool-result', toolCallId: id, toolName: 'read', output: { type: 'text', value } }]
})
/** 一轮长任务：用户消息之后是三个工具步骤 */
const longTurn: ModelMessage[] = [
  { role: 'user', content: 'u2' },
  call('t1', 'a.ts'), result('t1'),
  call('t2', 'b.ts'), result('t2'),
  call('t3', 'c.ts'), result('t3')
]

describe('splitForCompaction 完全按 token 预算选择安全边界', () => {
  const messages: ModelMessage[] = [
    { role: 'user', content: 'u1' },
    { role: 'assistant', content: 'a1' },
    { role: 'user', content: 'u2' },
    { role: 'assistant', content: 'a2' }
  ]

  it('预算容得下最新完整轮次时保留整轮，切点落在真实 user 边界', () => {
    const tail = messages.slice(2)
    expect(splitForCompaction(messages, { maxTailTokens: estimateMessagesTokens(tail) })).toEqual({
      head: messages.slice(0, 2),
      tail
    })
  })

  it('不受消息条数影响；预算缩小时才把切点推进到完整工具步骤边界', () => {
    const all: ModelMessage[] = [messages[0]!, messages[1]!, ...longTurn]
    const tail = [all[2]!, ...all.slice(5)]
    expect(splitForCompaction(all, { maxTailTokens: estimateMessagesTokens(tail) })).toEqual({
      head: all.slice(0, 5), tail, compactedThrough: 't1'
    })
  })

  it('只有一轮纯文本且没有更早轮次时没有安全切点', () => {
    const noBoundary: ModelMessage[] = [
      { role: 'user', content: '当前任务' },
      { role: 'assistant', content: '很长的回答' }
    ]
    expect(splitForCompaction(noBoundary, { maxTailTokens: Number.MAX_SAFE_INTEGER })).toEqual({
      head: [], tail: noBoundary, failure: 'no-safe-boundary'
    })
  })

  it('找不到真实 user 边界时整段保留（宁可不压）', () => {
    const noUser: ModelMessage[] = [
      { role: 'assistant', content: 'a1' },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 't', toolName: 'x', output: { type: 'text', value: 'ok' } }] }
    ]
    expect(splitForCompaction(noUser, { maxTailTokens: Number.MAX_SAFE_INTEGER })).toEqual({
      head: [], tail: noUser, failure: 'no-safe-boundary'
    })
  })

  /**
   * 防的回归：以前切点一律前移到 user 边界，一轮长任务自己占了窗口大半时 head 里什么都没剩，
   * 「压缩」纹丝不动，而且一轮只压一次 —— 占用涨到 90% 以上就再也没人管（用户报的）。
   */
  it('切点落在这一轮中间 → 轮内压缩：切在步骤边界，用户原话留在尾部，锚点是切点前最后一次调用', () => {
    const all: ModelMessage[] = [messages[0]!, messages[1]!, ...longTurn]
    // 预算恰好装得下从 t2 开始的尾部
    const tail = [all[2]!, ...all.slice(5)]
    expect(splitForCompaction(all, { maxTailTokens: estimateMessagesTokens(tail) })).toEqual({
      head: all.slice(0, 5),
      tail,
      compactedThrough: 't1'
    })
  })

  it('head 里只剩上一份摘要时照样轮内压缩（不再拿摘要去压摘要）', () => {
    const all: ModelMessage[] = [
      { role: 'user', content: '[Compacted conversation history] Summary of earlier conversation:\n\nOld summary' },
      ...longTurn
    ]
    // 预算充足时完整保留最新轮次；摘要和旧轮次仍在 head。
    expect(splitForCompaction(all, { maxTailTokens: Number.MAX_SAFE_INTEGER })).toEqual({
      head: all.slice(0, 1), tail: all.slice(1)
    })
  })

  it('raw 与切点之间夹着一条运行中插话：尾部从插话起，落盘 id 仍按条数对得上', () => {
    const steer: ModelMessage = { role: 'user', content: '【用户在任务运行中的插话】改成读 b.ts' }
    const all: ModelMessage[] = [
      { role: 'user', content: 'u1' },
      { role: 'assistant', content: 'a1' },
      { role: 'user', content: 'u2' },
      call('t1', 'a.ts'), result('t1'),
      steer,
      call('t2', 'b.ts'), result('t2')
    ]
    // 预算只容得下从插话开始的尾部，完整轮次边界优先于更短的轮内切分
    const split = splitForCompaction(all, {
      maxTailTokens: estimateMessagesTokens([steer, ...all.slice(6)])
    })
    expect(split.compactedThrough).toBeUndefined()
    expect(split.tail[0]).toBe(steer)
    expect(split.head).toEqual(all.slice(0, 5))
  })

  it('纯文本历史可在完整轮次边界压缩，不要求工具调用锚点', () => {
    const textOnly: ModelMessage[] = [
      { role: 'user', content: 'u1' },
      { role: 'user', content: 'u2' },
      { role: 'assistant', content: 'a1' },
      { role: 'assistant', content: 'a2' }
    ]
    expect(splitForCompaction(textOnly, { maxTailTokens: Number.MAX_SAFE_INTEGER })).toEqual({
      head: textOnly.slice(0, 1), tail: textOnly.slice(1)
    })
  })

  it('尾部超过预算时明确失败，不跨过任何安全边界丢消息', () => {
    const all: ModelMessage[] = [messages[0]!, messages[1]!, ...longTurn]
    expect(splitForCompaction(all, { maxTailTokens: 1 })).toEqual({
      head: [], tail: all, failure: 'tail-budget'
    })
  })

  it('不能在尚未回齐的并行工具调用之间切开', () => {
    const all: ModelMessage[] = [
      { role: 'user', content: '任务' },
      { role: 'assistant', content: [
        { type: 'tool-call', toolCallId: 't1', toolName: 'read', input: { path: 'a' } },
        { type: 'tool-call', toolCallId: 't2', toolName: 'read', input: { path: 'b' } }
      ] },
      { role: 'tool', content: [
        { type: 'tool-result', toolCallId: 't1', toolName: 'read', output: { type: 'text', value: 'ok' } },
        { type: 'tool-result', toolCallId: 't2', toolName: 'read', output: { type: 'text', value: 'ok' } }
      ] },
      call('t3', 'c'), result('t3')
    ]
    const split = splitForCompaction(all, { maxTailTokens: Number.MAX_SAFE_INTEGER })
    expect(split).toEqual({
      head: all.slice(0, 3),
      tail: [all[0]!, ...all.slice(3)],
      compactedThrough: 't2'
    })
  })
})

describe('compactionTailBudget 给尾部留出的上限', () => {
  it('使用 Pi 触发阈值与最近消息保留目标，并扣除基础开销、摘要上限与安全余量', () => {
    expect(compactionThresholdTokens(200_000)).toBe(183_616)
    // 大窗口下保留目标 20k 更小，直接采用最近消息保留目标
    expect(compactionTailBudget(200_000, 30_000, 2048, 0)).toBe(20_000)
    // 基础开销吃掉预留后，尾部预算按阈值扣减后收窄
    expect(compactionTailBudget(100_000, 70_000, 2048, 0)).toBe(83_616 - 70_000 - 2048)
    expect(compactionTailBudget(100_000, 70_000, 2048, 1000)).toBe(83_616 - 70_000 - 2048 - 1000)
  })

  it('固定开销已超过阈值时将尾部预算钉为零，不降级成无预算', () => {
    expect(compactionTailBudget(2_000, 1_500)).toBe(0)
  })
})

describe('Pi 压缩策略的触发阈值', () => {
  it('达到阈值才压缩，边界含等号', () => {
    const policy = piCompactionPolicy(100_000)
    expect(policy.threshold).toBe(83_616)
    expect(policy.shouldCompact(83_616)).toBe(false)
    expect(policy.shouldCompact(83_617)).toBe(true)
  })

  it('小窗口缩减预留与保留目标，非法窗口不压缩', () => {
    const small = piCompactionPolicy(8192)
    expect(small.settings).toMatchObject({ reserveTokens: 4096, keepRecentTokens: 2048 })
    expect(small.shouldCompact(0)).toBe(false)
    expect(piCompactionPolicy(0).shouldCompact(1_000)).toBe(false)
    expect(piCompactionPolicy(Number.NaN).shouldCompact(Number.NaN)).toBe(false)
  })
})

describe('historyToCompactText 只保留对摘要有用的部分', () => {
  it('正文、工具调用与结果都在，思考不回传', () => {
    const messages: ModelMessage[] = [
      { role: 'user', content: '帮我改 bug' },
      {
        role: 'assistant',
        content: [
          { type: 'reasoning', text: '内部思考不该出现' },
          { type: 'text', text: '我先看一下' },
          { type: 'tool-call', toolCallId: 't1', toolName: 'run_command', input: { command: 'ls' } }
        ]
      },
      {
        role: 'tool',
        content: [{ type: 'tool-result', toolCallId: 't1', toolName: 'run_command', output: { type: 'text', value: 'a.ts' } }]
      }
    ]
    const text = historyToCompactText(messages)
    expect(text).toContain('帮我改 bug')
    expect(text).toContain('我先看一下')
    expect(text).toContain('[Tool call: run_command]')
    expect(text).toContain('a.ts')
    expect(text).not.toContain('内部思考不该出现')
  })

  it('压缩请求保留历史图片与文件附件，而不只留下文本转写', () => {
    const image = new Uint8Array([1, 2, 3])
    const file = new Uint8Array([4, 5, 6])
    const content = historyToCompactContent([
      {
        role: 'user',
        content: [
          { type: 'text', text: '请记住图里的文字' },
          { type: 'file', data: image, mediaType: 'image/png' },
          { type: 'file', data: file, mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', filename: 'spec.docx' }
        ]
      }
    ])

    expect(content.some((part) => part.type === 'file' && part.mediaType === 'image/png' && part.data === image)).toBe(true)
    expect(content.some((part) => part.type === 'file' && part.data === file)).toBe(true)
    expect(content.some((part) => part.type === 'text' && part.text.includes('spec.docx'))).toBe(true)
  })
})

describe('compactContext 流式输出与失败降级', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unexpected network request') }))
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('head 只有图片附件时仍会生成压缩请求', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['图片摘要']))
    const image = new Uint8Array([7, 8, 9])
    const result = await compactContext({
      piModel,
      messages: [
        { role: 'user', content: [{ type: 'file', data: image, mediaType: 'image/png' }] },
        { role: 'user', content: '当前任务' }
      ],
      maxTailTokens: Number.MAX_SAFE_INTEGER,
      onDelta: () => undefined
    })

    expect(result?.text).toBe('图片摘要')
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('手动压缩有附件时走模型摘要并携带插件指令，不能用插件纯文本替掉摘要', async () => {
    const ctx = createAppContext()
    const hooks = new HooksService(ctx)
    const decide = vi.fn(() => ({ summary: '插件纯文本', instructions: '记录图片中的表格' }))
    hooks.on('context:compact', decide)
    fetchMock.mockResolvedValueOnce(summaryStream(['图片中的表格内容']))
    const result = await compactContext({
      plugin: { hooks, engine: 'pi', reason: 'manual', conversationId: 'c1' },
      piModel, maxTailTokens: 200, onDelta: () => {},
      messages: [
        { role: 'user', content: [{ type: 'file', data: new Uint8Array([4]), mediaType: 'image/png' }] },
        { role: 'user', content: '当前任务' }
      ]
    })
    expect(decide).toHaveBeenCalledWith(expect.objectContaining({ reason: 'manual', hasAttachments: true, conversationId: 'c1' }), expect.any(Function))
    expect(String(fetchMock.mock.calls[0]![1]?.body)).toContain('记录图片中的表格')
    expect(result?.text).toBe('图片中的表格内容')
    await ctx.dispose()
  })

  it('摘要输出上限可配置，afterTokens 包含摘要框题', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘要']))
    const compacted = await compactContext({
      piModel,
      messages: [{ role: 'user', content: '旧任务' }, { role: 'user', content: '新任务' }],
      maxTailTokens: 100, maxContextTokens: 2000, baseTokens: 100, maxOutputTokens: 500,
      onDelta: () => undefined
    })
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    expect(body.max_tokens ?? body.max_completion_tokens).toBe(500)
    const tailTokens = estimateMessagesTokens([{ role: 'user', content: '新任务' }])
    expect(compacted?.afterTokens).toBeGreaterThan(tailTokens)
  })

  it('摘要超过输出上限时不提交', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘'.repeat(600)]))
    const result = await compactContext({
      piModel,
      messages: [{ role: 'user', content: '旧'.repeat(2000) }, { role: 'user', content: '当前任务' }],
      maxTailTokens: 100, maxContextTokens: 200, baseTokens: 100, maxOutputTokens: 100,
      onDelta: () => undefined
    })
    expect(result).toBeUndefined()
  })

  it('记录实际保留的用户消息 id，系统预算提醒不能充当切分边界', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘要']))
    const result = await compactContext({
      piModel,
      messages: [
        { role: 'user', content: '早期任务' },
        { role: 'assistant', content: '早期回复' },
        { role: 'user', content: '最新任务' },
        { role: 'assistant', content: '工具过程' },
        { role: 'user', content: '[System notice: step context] Several steps remain.' }
      ],
      userMessageIds: ['u1', 'u2'],
      maxTailTokens: Number.MAX_SAFE_INTEGER,
      onDelta: () => undefined
    })
    expect(result?.retainedFrom).toBe('u2')
    expect(result?.kept).toHaveLength(3)
  })

  it.each(['length', 'content_filter', 'error', 'other'])('非正常结束 %s 不提交半份摘要', async (reason) => {
    fetchMock.mockResolvedValueOnce(summaryStream(['半份摘要'], reason))
    expect(await compactContext({
      piModel,
      messages: [{ role: 'user', content: 'u1' }, { role: 'user', content: 'u2' }],
      maxTailTokens: Number.MAX_SAFE_INTEGER,
      onDelta: () => undefined
    })).toBeUndefined()
  })

  it('每生成一段都回调 onDelta，首帧带压缩前 token', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘要', '正文']))
    const deltas: Array<{ delta: string; before: number }> = []
    const result = await compactContext({
      piModel,
      messages: [
        { role: 'user', content: 'u1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'u2' }
      ],
      maxTailTokens: Number.MAX_SAFE_INTEGER,
      onDelta: (delta, before) => deltas.push({ delta, before })
    })
    expect(deltas.map((d) => d.delta)).toEqual(['摘要', '正文'])
    expect(deltas[0]!.before).toBeGreaterThan(0)
    expect(result?.text).toBe('摘要正文')
    expect(result?.kept).toHaveLength(1)
  })

  it('上游在流里抛错时返回 undefined，不抛给调用方', async () => {
    fetchMock.mockRejectedValueOnce(new Error('network down'))
    const result = await compactContext({
      piModel,
      messages: [
        { role: 'user', content: 'u1' },
        { role: 'user', content: 'u2' }
      ],
      maxTailTokens: Number.MAX_SAFE_INTEGER,
      onDelta: () => undefined
    })
    expect(result).toBeUndefined()
  })

  it('空输出不产生摘要', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream([]))
    const result = await compactContext({
      piModel,
      messages: [
        { role: 'user', content: 'u1' },
        { role: 'user', content: 'u2' }
      ],
      maxTailTokens: Number.MAX_SAFE_INTEGER,
      onDelta: () => undefined
    })
    expect(result).toBeUndefined()
  })

  it('onStart 在摘要请求发出前调一次；没有东西可压时根本不调', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘要']))
    const onStart = vi.fn()
    await compactContext({
      piModel,
      messages: [{ role: 'user', content: 'u1' }, { role: 'user', content: 'u2' }],
      maxTailTokens: Number.MAX_SAFE_INTEGER,
      onStart,
      onDelta: () => undefined
    })
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(onStart.mock.calls[0]![0]).toBeGreaterThan(0)

    onStart.mockClear()
    await compactContext({
      piModel,
      messages: [{ role: 'user', content: '只有一条消息' }],
      maxTailTokens: Number.MAX_SAFE_INTEGER,
      onStart,
      onDelta: () => undefined
    })
    expect(onStart).not.toHaveBeenCalled()
  })

  it('摘要请求把历史包在 conversation 标签内，且不发送保留的尾部', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘要']))
    await compactContext({
      piModel,
      messages: [
        { role: 'user', content: '旧任务' },
        { role: 'assistant', content: '旧结论' },
        { role: 'user', content: '当前任务' }
      ],
      maxTailTokens: Number.MAX_SAFE_INTEGER,
      onDelta: () => undefined
    })

    const body = String(fetchMock.mock.calls[0]?.[1]?.body)
    expect(body).toContain('context summarization assistant')
    expect(body).toContain('<conversation>')
    expect(body).toContain('旧任务')
    expect(body).not.toContain('当前任务')
  })
})
