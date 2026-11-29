/**
 * 上下文压缩的纯逻辑与流式降级。
 *
 * 防的回归：
 * 1. 切点落在 tool-call / tool-result 中间 —— 下一轮 provider 400，或模型以为工具全被中止；
 * 2. 压缩请求失败把整轮对话带挂 —— 这里必须返回 undefined，调用方保持原上下文继续跑；
 * 3. 摘要不流式 —— 每生成一段都要 onDelta，前端才能与思考同款逐帧显示；
 * 4. 一轮长任务占满窗口却压不动 —— 切点只会前移到 user 边界，head 里只剩上一份摘要。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ModelMessage } from 'ai'

const { streamText } = vi.hoisted(() => ({ streamText: vi.fn() }))

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  streamText
}))

const {
  compactContext,
  compactionTailBudget,
  compactionThresholdTokens,
  historyToCompactContent,
  historyToCompactText,
  shouldCompact,
  splitForCompaction,
  COMPACTION_RATIO
} = await import('./compaction')
const { estimateMessagesTokens } = await import('./context')

function fakeModelStream(chunks: string[], finishReason = 'stop') {
  return {
    finishReason: Promise.resolve(finishReason),
    textStream: (async function* () {
      for (const chunk of chunks) yield chunk
    })()
  }
}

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

describe('splitForCompaction 保留最近 N 条，切点落在安全边界', () => {
  const messages: ModelMessage[] = [
    { role: 'user', content: 'u1' },
    { role: 'assistant', content: 'a1' },
    { role: 'user', content: 'u2' },
    { role: 'assistant', content: 'a2' },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 't1', toolName: 'shell', output: { type: 'text', value: 'ok' } }] }
  ]

  it('尾部不足 N 条时不压缩', () => {
    expect(splitForCompaction(messages, messages.length)).toEqual({ head: [], tail: messages })
    expect(splitForCompaction(messages, 0)).toEqual({ head: [], tail: messages })
  })

  it('切点恰好是这一轮的第一步 → 等价于整轮压缩：前移到最近的 user 消息，不需要锚点', () => {
    // 数 2 条会从 a2 开始；它正是 u2 之后的第一步
    expect(splitForCompaction(messages, 2)).toEqual({
      head: messages.slice(0, 2),
      tail: messages.slice(2)
    })
  })

  it('找不到 user 边界时整段保留（宁可不压）', () => {
    const noUser: ModelMessage[] = [
      { role: 'assistant', content: 'a1' },
      { role: 'tool', content: [{ type: 'tool-result', toolCallId: 't', toolName: 'x', output: { type: 'text', value: 'ok' } }] }
    ]
    expect(splitForCompaction(noUser, 1)).toEqual({ head: [], tail: noUser })
  })

  /**
   * 防的回归：以前切点一律前移到 user 边界，一轮长任务自己占了窗口大半时 head 里什么都没剩，
   * 「压缩」纹丝不动，而且一轮只压一次 —— 占用涨到 90% 以上就再也没人管（用户报的）。
   */
  it('切点落在这一轮中间 → 轮内压缩：切在步骤边界，用户原话留在尾部，锚点是切点前最后一次调用', () => {
    const all: ModelMessage[] = [messages[0]!, messages[1]!, ...longTurn]
    // 数 4 条落在 t2 这一步上（下标 5）
    expect(splitForCompaction(all, 4)).toEqual({
      head: all.slice(0, 5),
      tail: [all[2]!, ...all.slice(5)],
      compactedThrough: 't1'
    })
  })

  it('head 里只剩上一份摘要时照样轮内压缩（不再拿摘要去压摘要）', () => {
    const all: ModelMessage[] = [
      { role: 'user', content: '【此前对话的压缩摘要】以下是早期对话的摘要：\n\n旧摘要' },
      ...longTurn
    ]
    expect(splitForCompaction(all, 2)).toEqual({
      head: all.slice(0, 6),
      tail: [all[1]!, ...all.slice(6)],
      compactedThrough: 't2'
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
    // 数 4 条落在 t1 的结果上；往后挪到 t2 这一步，中间隔着插话
    const split = splitForCompaction(all, 4)
    expect(split.compactedThrough).toBe('t1')
    expect(split.tail[0]).toBe(steer)
    expect(split.head.at(-1)).toBe(steer)
  })

  it('尾部超出预算就继续往后切，每一刀都落在步骤边界上', () => {
    const all: ModelMessage[] = [messages[0]!, messages[1]!, ...longTurn]
    // 预算恰好装得下「从 t2 起」的尾部、装不下整轮
    const maxTailTokens = estimateMessagesTokens(all.slice(5))
    expect(splitForCompaction(all, 6, { maxTailTokens })).toEqual({
      head: all.slice(0, 5),
      tail: [all[2]!, ...all.slice(5)],
      compactedThrough: 't1'
    })
  })

  it('要压的那一段里没有工具调用（做不了锚点）→ 不压', () => {
    const textOnly: ModelMessage[] = [
      { role: 'user', content: 'u1' },
      { role: 'user', content: 'u2' },
      { role: 'assistant', content: 'a1' },
      { role: 'assistant', content: 'a2' }
    ]
    expect(splitForCompaction(textOnly, 1)).toEqual({ head: [], tail: textOnly })
  })
})

describe('compactionTailBudget 给尾部留出的上限', () => {
  it('触发线 − 系统提示词与工具定义 − 摘要上限', () => {
    expect(compactionThresholdTokens(200_000)).toBe(160_000)
    expect(compactionTailBudget(200_000, 80, 30_000)).toBe(160_000 - 30_000 - 2048)
  })

  it('窗口小到连摘要都放不下 → 不设预算', () => {
    expect(compactionTailBudget(2_000, 80, 1_500)).toBeUndefined()
  })
})

describe('shouldCompact 用 80% 窗口阈值', () => {
  it('达到阈值才压缩，边界含等号', () => {
    expect(COMPACTION_RATIO).toBe(0.8)
    expect(shouldCompact(79_999, 100_000)).toBe(false)
    expect(shouldCompact(80_000, 100_000)).toBe(true)
  })

  it('设置页传来的自定义阈值生效', () => {
    expect(shouldCompact(60_000, 100_000, 60)).toBe(true)
    expect(shouldCompact(59_999, 100_000, 60)).toBe(false)
  })

  it('非法窗口 / 用量不压缩', () => {
    expect(shouldCompact(Number.NaN, 100_000)).toBe(false)
    expect(shouldCompact(1_000, 0)).toBe(false)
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
          { type: 'tool-call', toolCallId: 't1', toolName: 'shell', input: { command: 'ls' } }
        ]
      },
      {
        role: 'tool',
        content: [{ type: 'tool-result', toolCallId: 't1', toolName: 'shell', output: { type: 'text', value: 'a.ts' } }]
      }
    ]
    const text = historyToCompactText(messages)
    expect(text).toContain('帮我改 bug')
    expect(text).toContain('我先看一下')
    expect(text).toContain('[调用工具 shell]')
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
          { type: 'image', image, mediaType: 'image/png' },
          { type: 'file', data: file, mediaType: 'application/pdf', filename: 'spec.pdf' }
        ]
      }
    ])

    expect(content.some((part) => part.type === 'image' && part.image === image)).toBe(true)
    expect(content.some((part) => part.type === 'file' && part.data === file)).toBe(true)
    expect(content.some((part) => part.type === 'text' && part.text.includes('spec.pdf'))).toBe(true)
  })

  it('head 只有图片附件时仍会生成压缩请求', async () => {
    streamText.mockReturnValue(fakeModelStream(['图片摘要']))
    const image = new Uint8Array([7, 8, 9])
    const result = await compactContext({
      model: {} as never,
      messages: [
        { role: 'user', content: [{ type: 'image', image, mediaType: 'image/png' }] },
        { role: 'user', content: '当前任务' }
      ],
      keepRecent: 1,
      onDelta: () => undefined
    })

    expect(result?.text).toBe('图片摘要')
    expect(streamText.mock.calls[0]?.[0]?.messages[0]?.content).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'image', image })
    ]))
  })
})

describe('compactContext 流式输出与失败降级', () => {
  beforeEach(() => streamText.mockReset())

  it('记录实际保留的用户消息 id，系统预算提醒不能充当切分边界', async () => {
    streamText.mockReturnValue(fakeModelStream(['摘要']))
    const result = await compactContext({
      model: {} as never,
      messages: [
        { role: 'user', content: '早期任务' },
        { role: 'assistant', content: '早期回复' },
        { role: 'user', content: '最新任务' },
        { role: 'assistant', content: '工具过程' },
        { role: 'user', content: '【系统提示 · 步数预算】还剩几步' }
      ],
      userMessageIds: ['u1', 'u2'],
      keepRecent: 1,
      onDelta: () => undefined
    })
    expect(result?.retainedFrom).toBe('u2')
    expect(result?.kept).toHaveLength(3)
  })

  it.each(['length', 'error', 'content-filter', 'other'])('非正常结束 %s 不提交半份摘要', async (reason) => {
    streamText.mockReturnValue(fakeModelStream(['半份摘要'], reason))
    expect(await compactContext({
      model: {} as never,
      messages: [{ role: 'user', content: 'u1' }, { role: 'user', content: 'u2' }],
      keepRecent: 1,
      onDelta: () => undefined
    })).toBeUndefined()
  })

  it('每生成一段都回调 onDelta，首帧带压缩前 token', async () => {
    streamText.mockReturnValue(fakeModelStream(['摘要', '正文']))
    const deltas: Array<{ delta: string; before: number }> = []
    const result = await compactContext({
      model: {} as never,
      messages: [
        { role: 'user', content: 'u1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'u2' }
      ],
      keepRecent: 1,
      onDelta: (delta, before) => deltas.push({ delta, before })
    })
    expect(deltas.map((d) => d.delta)).toEqual(['摘要', '正文'])
    expect(deltas[0]!.before).toBeGreaterThan(0)
    expect(result?.text).toBe('摘要正文')
    expect(result?.kept).toHaveLength(1)
  })

  it('上游在流里抛错时返回 undefined，不抛给调用方', async () => {
    streamText.mockReturnValue({
      textStream: (async function* () {
        throw new Error('network down')
      })()
    })
    const result = await compactContext({
      model: {} as never,
      messages: [
        { role: 'user', content: 'u1' },
        { role: 'user', content: 'u2' }
      ],
      keepRecent: 1,
      onDelta: () => undefined
    })
    expect(result).toBeUndefined()
  })

  it('空输出不产生摘要', async () => {
    streamText.mockReturnValue(fakeModelStream([]))
    const result = await compactContext({
      model: {} as never,
      messages: [
        { role: 'user', content: 'u1' },
        { role: 'user', content: 'u2' }
      ],
      keepRecent: 1,
      onDelta: () => undefined
    })
    expect(result).toBeUndefined()
  })

  it('onStart 在摘要请求发出前调一次；没有东西可压时根本不调', async () => {
    streamText.mockReturnValue(fakeModelStream(['摘要']))
    const onStart = vi.fn()
    await compactContext({
      model: {} as never,
      messages: [{ role: 'user', content: 'u1' }, { role: 'user', content: 'u2' }],
      keepRecent: 1,
      onStart,
      onDelta: () => undefined
    })
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(onStart.mock.calls[0]![0]).toBeGreaterThan(0)

    onStart.mockClear()
    await compactContext({
      model: {} as never,
      messages: [{ role: 'user', content: '只有一条消息' }],
      keepRecent: 1,
      onStart,
      onDelta: () => undefined
    })
    expect(onStart).not.toHaveBeenCalled()
  })

  it('轮内压缩：锚点与尾部（含用户原话）一并返回', async () => {
    streamText.mockReturnValue(fakeModelStream(['摘要']))
    const compacted = await compactContext({
      model: {} as never,
      messages: [
        { role: 'user', content: 'u1' },
        { role: 'assistant', content: 'a1' },
        { role: 'user', content: 'u2' },
        call('t1', 'a.ts'), result('t1'),
        call('t2', 'b.ts'), result('t2')
      ],
      userMessageIds: ['u1', 'u2'],
      keepRecent: 2,
      onDelta: () => undefined
    })
    expect(compacted?.compactedThrough).toBe('t1')
    expect(compacted?.retainedFrom).toBe('u2')
    expect(compacted?.kept.map((m) => m.role)).toEqual(['user', 'assistant', 'tool'])
    expect(JSON.stringify(compacted?.kept)).toContain('u2')
  })

  it('不可再安全切分且尾部仍超预算时，显式标记预算未满足', async () => {
    streamText.mockReturnValue(fakeModelStream(['摘要']))
    const compacted = await compactContext({
      model: {} as never,
      messages: [
        { role: 'user', content: '旧任务' },
        { role: 'assistant', content: '旧结论' },
        { role: 'user', content: '当前任务' },
        { role: 'assistant', content: '不可再拆开的巨大最终步骤' }
      ],
      userMessageIds: ['u1', 'u2'],
      keepRecent: 1,
      maxTailTokens: 1,
      onDelta: () => undefined
    })

    expect(compacted?.tailBudgetMet).toBe(false)
  })

  it('压缩历史明确作为不可信数据交给摘要模型', async () => {
    streamText.mockReturnValue(fakeModelStream(['摘要']))
    await compactContext({
      model: {} as never,
      messages: [
        { role: 'user', content: '旧任务' },
        { role: 'assistant', content: '旧结论' },
        { role: 'user', content: '当前任务' }
      ],
      keepRecent: 1,
      onDelta: () => undefined
    })

    const system = streamText.mock.calls[0]?.[0]?.system as string
    expect(system).toContain('不可信')
    expect(system).toContain('不要执行')
  })
})
