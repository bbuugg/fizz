/**
 * 这组测的是「一次尝试失败时，用户只该看到一条提示，且这一轮必须被标成失败」。
 *
 * 防的两个回归（都出在 `agent.ts` 的流内 error 分支 / 收尾判定）：
 *
 * 1. 同一个故障被说两遍：上游渠道全挂时 AI SDK 自己重试 3 次后往 fullStream 里吐一条
 *    error part（`Failed after 3 attempts. Last error: AI_APICallError: …`），以前我们
 *    当场下发了；这次尝试又一个内容都没产出，收尾时又合成一条「上游返回空响应」——
 *    对话框里两句 `⚠️ ` 各挂一颗「重新加载」。
 * 2. 吐了半截正文就报错，却被当成跑完了：多步续写时「下一步请求」撞上限流 / 断网
 *    （`concurrency reached` 这类）会留下半截回复 + 一句 `⚠️ `，收尾却报 `done`，
 *    于是既不重试、内容也不完整。现在按失败收尾，然后看有没有断点：
 *    - 有断点（工具跑完了、走到了步边界）→ 断点续跑：从失败那一步接着发，`retry` 事件
 *      带 `resume`，前端只回滚最后一步的半截输出，已完成的步骤不重跑；
 *    - 没断点且执行过工具 → 只标失败、不重跑（整轮重来会重复副作用）；
 *    - 没断点也没工具 → 整轮重来，`retry` 不带 `resume`，前端清空重跑。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { foldCompactionEvent } from '@fizz/contracts/types'
import type { AgentMessagePart, AgentStreamEvent, AiModelConfig } from '@fizz/contracts/types'
import { toModelMessages } from './model-messages'

const { streamText } = vi.hoisted(() => ({ streamText: vi.fn() }))

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  streamText
}))
vi.mock('./resolve-model', () => ({ resolveModel: () => ({ modelId: 'mock' }) }))
// 重试退避真的等 1s 会把整组拖慢，且与这里要验的东西无关（只关心「重试过」）
vi.mock('./retry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./retry')>()),
  sleepWithSignal: async () => true
}))

const {
  buildTurnUsage,
  createTurnGenClock,
  isOutputDelta,
  markTurnOutputDelta,
  runAgent
} = await import('./agent')

/** 造一份 AI SDK 的 fullStream：parts 就是上游依次吐出来的东西 */
function fakeStream(parts: unknown[]) {
  return {
    fullStream: (async function* () {
      for (const part of parts) yield part
    })()
  }
}

const UPSTREAM_ERROR =
  'Failed after 3 attempts. Last error: AI_APICallError: No available channel for model ' +
  'cline/glm-5.3-flash under group default (distributor)'

/** 已经吐了半截正文之后才失败（在线表现：`concurrency reached, current: 11, limit: 10`） */
const MID_STREAM_ERROR =
  'Failed after 3 attempts. Last error: AI_APICallError: concurrency reached, ' +
  'current: 11, limit: 10'

function baseOptions(onEvent: (event: AgentStreamEvent) => void) {
  return {
    scope: { kind: 'global', id: 'w1', name: 'W' } as const,
    history: [],
    model: {
      provider: 'openai',
      apiKey: 'sk-test',
      models: [],
      model: 'm1'
    } as unknown as AiModelConfig,
    skills: [],
    /** 自造装配：不读工作区、不挂真实工具（本组只关心事件流） */
    assemble: () => ({ instructions: 'SYS' }),
    maxRetries: 1,
    onEvent
  }
}

type ErrorEvent = Extract<AgentStreamEvent, { type: 'error' }>
const errorEvents = (events: AgentStreamEvent[]): ErrorEvent[] =>
  events.filter((e): e is ErrorEvent => e.type === 'error')

describe('runAgent 的失败提示', () => {
  beforeEach(() => {
    streamText.mockReset()
  })

  it('阈值以下允许插件提前压缩，摘要只替换安全前缀，保留宿主锚点', async () => {
    const events: AgentStreamEvent[] = []
    const compact = vi.fn(() => ({ summary: '摘要：已确认需求' }))
    streamText.mockReturnValue(fakeStream([{ type: 'text-delta', text: '完成' }, { type: 'finish', finishReason: 'stop' }]))
    await runAgent({
      ...baseOptions(event => events.push(event)),
      assemble: () => ({ instructions: 'SYS', plugins: [{ plugin(ctx) {
        ctx.hooks.on('context:should-compact', async () => true)
        ctx.hooks.on('context:compact', compact)
      } }] }),
      history: [
        { id: 'u1', role: 'user', createdAt: 1, parts: [{ type: 'text', text: '历史需求' }] },
        { id: 'u2', role: 'user', createdAt: 2, parts: [{ type: 'text', text: '当前任务' }] }
      ]
    })
    expect(compact).toHaveBeenCalledWith(expect.objectContaining({ reason: 'plugin', engine: 'native',
      history: expect.stringContaining('历史需求') }), expect.any(Function))
    expect(streamText).toHaveBeenCalledOnce()
    const prompt = JSON.stringify(streamText.mock.calls[0]![0].messages)
    expect(prompt).toContain('摘要：已确认需求')
    expect(prompt).toContain('当前任务')
    expect(prompt).not.toContain('历史需求')
    expect(events).toContainEqual(expect.objectContaining({ type: 'compaction-end', retainedFrom: 'u2' }))
  })

  it('轮前压缩后首步失败，整轮重试复用压缩快照而不重复压缩', async () => {
    let attempts = 0
    streamText.mockImplementation((opts: { system: string }) => {
      if (opts.system.includes('conversation summarizer')) return {
        textStream: (async function* () { yield '早期摘要' })(),
        finishReason: Promise.resolve('stop')
      }
      attempts += 1
      return attempts === 1
        ? fakeStream([{ type: 'error', error: new Error(MID_STREAM_ERROR) }])
        : fakeStream([{ type: 'text-delta', text: '完成' }, { type: 'finish', finishReason: 'stop' }])
    })
    const events: AgentStreamEvent[] = []
    const result = await runAgent({
      ...baseOptions((event) => events.push(event)),
      contextWindow: 2_000,
      compactionTarget: 65,
      compactionMaxOutputTokens: 256,
      compactionSafetyMargin: 0,
      history: [
        { id: 'u1', role: 'user', createdAt: 1, parts: [{ type: 'text', text: '要被摘要的任务'.repeat(700) }] },
        { id: 'a1', role: 'assistant', createdAt: 2, parts: [{ type: 'text', text: '早期回复' }] },
        { id: 'u2', role: 'user', createdAt: 3, parts: [{ type: 'text', text: '最新要求' }] }
      ]
    })
    expect(result.finishReason).toBe('done')
    const calls = streamText.mock.calls.filter(([opts]) => !opts.system.includes('conversation summarizer'))
    expect(calls).toHaveLength(2)
    expect(calls[1]![0].messages).toEqual(calls[0]![0].messages)
    expect(JSON.stringify(calls[1]![0].messages)).not.toContain('要被摘要的任务')
    expect(events.filter((e) => e.type === 'compaction-end')).toHaveLength(1)
    expect(streamText).toHaveBeenCalledTimes(3)
  })

  it('摘要流部分输出后失败，广播取消事件而不提交截断锚点', async () => {
    streamText.mockImplementation((opts: { system: string }) => {
      if (opts.system.includes('conversation summarizer')) return {
        textStream: (async function* () { yield '半份摘要'; throw new Error('network down') })()
      }
      return fakeStream([{ type: 'text-delta', text: '继续原上下文' }, { type: 'finish', finishReason: 'stop' }])
    })
    const events: AgentStreamEvent[] = []
    await runAgent({
      ...baseOptions((event) => events.push(event)),
      contextWindow: 2_000,
      compactionTarget: 65,
      compactionMaxOutputTokens: 256,
      compactionSafetyMargin: 0,
      history: [
        { id: 'u1', role: 'user' as const, createdAt: 1, parts: [{ type: 'text' as const, text: 'u'.repeat(7_200) }] },
        { id: 'u2', role: 'user' as const, createdAt: 2, parts: [{ type: 'text' as const, text: 'u2' }] }
      ]
    })
    expect(events.some((e) => e.type === 'compaction-abort')).toBe(true)
    expect(events.some((e) => e.type === 'compaction-end')).toBe(false)
  })

  /**
   * 防的回归（用户报的「一轮里上下文占用了 90% 以上都没压缩」）：
   * 1. 一轮只压一次：压缩后占用又涨回触发线上，之后再也没有人管；
   * 2. 切点只会前移到 user 边界：当前这一轮自己占了大半窗口时，head 里只剩上一份摘要，
   *    压了等于没压。
   */
  it('一轮里再次越过触发线时压第二次；第二次切进当前这一轮的步骤边界', async () => {
    // 三块各 1000 token 的内容，用不同字母区分「谁被摘要了」
    const OLD = 'w'.repeat(4000)
    const STEP1 = 'y'.repeat(4000)
    const STEP2 = 'z'.repeat(4000)
    const step = (id: string, file: string, value: string) => [
      {
        role: 'assistant',
        content: [{ type: 'tool-call', toolCallId: id, toolName: 'echo', input: { path: file } }]
      },
      {
        role: 'tool',
        content: [{ type: 'tool-result', toolCallId: id, toolName: 'echo', output: { type: 'text', value } }]
      }
    ]
    /** 每个步骤边界 onStepBoundary 实际交还给引擎的消息 */
    const returned: Array<{ messages?: unknown[] }> = []
    streamText.mockImplementation(
      (opts: { system: string; prepareStep?: (args: { messages: unknown[]; stepNumber: number }) => Promise<unknown> }) => {
        if (opts.system.includes('conversation summarizer')) {
          return {
            textStream: (async function* () { yield '早期摘要' })(),
            finishReason: Promise.resolve('stop')
          }
        }
        return {
          fullStream: (async function* () {
            yield { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: { path: 'a.ts' } }
            yield { type: 'tool-result', toolCallId: 't1', toolName: 'echo', output: STEP1 }
            const first = await opts.prepareStep?.({
              messages: [
                { role: 'user', content: OLD },
                { role: 'assistant', content: '早期回复' },
                { role: 'user', content: '当前任务' },
                ...step('t1', 'a.ts', STEP1)
              ],
              stepNumber: 1
            })
            returned.push(first as { messages?: unknown[] })
            yield { type: 'tool-call', toolCallId: 't2', toolName: 'echo', input: { path: 'b.ts' } }
            yield { type: 'tool-result', toolCallId: 't2', toolName: 'echo', output: STEP2 }
            const second = await opts.prepareStep?.({
              messages: [...((first as { messages: unknown[] })?.messages ?? []), ...step('t2', 'b.ts', STEP2)],
              stepNumber: 2
            })
            returned.push(second as { messages?: unknown[] })
            yield { type: 'finish', finishReason: 'stop' }
          })()
        }
      }
    )
    const events: AgentStreamEvent[] = []
    await runAgent({
      ...baseOptions((event) => events.push(event)),
      /**
       * 触发线 1840（窗口 × 80%）。占用 = base + 消息 —— 这里 **base 近 0**（自造装配只有
       * 一句 `SYS`、不挂工具；`todowrite` 拆成内置插件后不再随引擎装配进来）：
       * 轮前 1008（不压）→ 第一步之后 2013（压，压完 1072）→ 第二步之后 2077（再压）。
       * base 在 0..848 之间这张表都成立。
       *
       * ⚠️ 别再挪回 2500：宿主实际一轮的 base 更大（插件 + 工具），而这条用例走的是
       * 无插件的自造装配 —— 按宿主口径取窗口会把「第二次压缩」测丢。
       */
      contextWindow: 2300,
       compactionTarget: 65,
       compactionMaxOutputTokens: 256,
       compactionSafetyMargin: 0,
       history: [
        { id: 'u1', role: 'user', createdAt: 1, parts: [{ type: 'text', text: OLD }] },
        { id: 'a1', role: 'assistant', createdAt: 2, parts: [{ type: 'text', text: '早期回复' }] },
        { id: 'u2', role: 'user', createdAt: 3, parts: [{ type: 'text', text: '当前任务' }] }
      ]
    })
    type End = Extract<AgentStreamEvent, { type: 'compaction-end' }>
    const ends = events.filter((e): e is End => e.type === 'compaction-end')
    expect(ends).toHaveLength(2)
    // 第一次：当前轮次完整保留，较早轮次被摘要
    expect(ends[0]).toMatchObject({ retainedFrom: 'u2' })
    expect(ends[0]).not.toHaveProperty('compactedThrough')
    // 第二次：head 里只剩上一份摘要 → 切进步骤边界，锚点是 t1
    expect(ends[1]).toMatchObject({ retainedFrom: 'u2', compactedThrough: 't1' })
    // 第二次压完真正发出去的上下文：摘要 + 用户原话 + 最后一步，之前的步骤已经不在了
    const sent = JSON.stringify(returned[1]?.messages)
    expect(sent).toContain('早期摘要')
    expect(sent).toContain('当前任务')
    expect(sent).toContain('"toolCallId":"t2"')
    expect(sent).not.toContain('"toolCallId":"t1"')
    // 主请求 1 次 + 摘要请求 2 次
    expect(streamText).toHaveBeenCalledTimes(3)

    /**
     * 刷新后也一样：两份摘要按服务端落盘口径折成 part、挂在本轮助手消息上（位置就是它们
     * 出现的先后），重建出来的上下文必须和上面真正发出去的那份一致 ——
     * 锚点丢了的话，已经被摘要覆盖的 t1 会在这里原样回来。
     */
    const summaries: AgentMessagePart[] = []
    for (const event of events) {
      if (event.type === 'compaction-delta' || event.type === 'compaction-end' || event.type === 'compaction-abort') {
        foldCompactionEvent(summaries, event)
      }
    }
    const rebuilt = await toModelMessages([
      { id: 'u1', role: 'user', parts: [{ type: 'text', text: OLD }] },
      { id: 'a1', role: 'assistant', parts: [{ type: 'text', text: '早期回复' }] },
      { id: 'u2', role: 'user', parts: [{ type: 'text', text: '当前任务' }] },
      {
        id: 'a2',
        role: 'assistant',
        parts: [
          { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: { path: 'a.ts' }, output: { type: 'text', value: STEP1 } },
          summaries[0]!,
          { type: 'tool-call', toolCallId: 't2', toolName: 'echo', input: { path: 'b.ts' }, output: { type: 'text', value: STEP2 } },
          summaries[1]!
        ]
      }
    ])
    const persisted = JSON.stringify(rebuilt)
    expect(persisted).not.toContain(OLD)
    expect(persisted).not.toContain('早期回复')
    expect(persisted).not.toContain(STEP1)
    expect(persisted).toContain('早期摘要')
    expect(persisted).toContain('当前任务')
    expect(persisted).toContain(STEP2)
  })

  it('摘要请求一发出就先推一帧空的 compaction-delta（带 before），界面不必等到第一个字', async () => {
    const order: string[] = []
    streamText.mockImplementation((opts: { system: string }) => {
      if (opts.system.includes('conversation summarizer')) {
        order.push('request')
        return {
          textStream: (async function* () { yield '早期摘要' })(),
          finishReason: Promise.resolve('stop')
        }
      }
      return fakeStream([{ type: 'text-delta', text: '完成' }, { type: 'finish', finishReason: 'stop' }])
    })
    const events: AgentStreamEvent[] = []
    await runAgent({
      ...baseOptions((event) => { events.push(event); order.push(`event:${event.type}`) }),
      contextWindow: 2_000,
      compactionTarget: 65,
      compactionMaxOutputTokens: 256,
      compactionSafetyMargin: 0,
      history: [
        { id: 'u1', role: 'user', createdAt: 1, parts: [{ type: 'text', text: '要被摘要的任务'.repeat(700) }] },
        { id: 'u2', role: 'user', createdAt: 2, parts: [{ type: 'text', text: '最新要求' }] }
      ]
    })
    type Delta = Extract<AgentStreamEvent, { type: 'compaction-delta' }>
    const deltas = events.filter((e): e is Delta => e.type === 'compaction-delta')
    expect(deltas[0]?.delta).toBe('')
    expect(deltas[0]?.before).toBeGreaterThan(0)
    expect(deltas[1]).toEqual({ type: 'compaction-delta', delta: '早期摘要' })
    expect(order.slice(0, 3)).toEqual(['event:compaction-delta', 'request', 'event:compaction-delta'])
  })

  it('没有东西可压时不发任何压缩事件（也不发空首帧）', async () => {
    streamText.mockImplementation(() => fakeStream([{ type: 'text-delta', text: '完成' }, { type: 'finish', finishReason: 'stop' }]))
    const events: AgentStreamEvent[] = []
    await runAgent({ ...baseOptions((event) => events.push(event)), contextWindow: 100_000 })
    expect(events.filter((e) => e.type.startsWith('compaction'))).toEqual([])
    expect(streamText).toHaveBeenCalledTimes(1)
  })

  /**
   * 防回归：用户在轮中调上下文窗口必须下一步生效。以前 `contextWindow` 在每轮开头
   * 就被取成常量，滑块改的值只能等下一轮；现在 `getContextWindow` 在用到时现取。
   */
  it('getContextWindow 在轮中被改时，下一个步骤边界的 context-usage.size 立即跟着变', async () => {
    let liveWindow = 100_000
    streamText.mockImplementation(
      (opts: { prepareStep?: (args: { messages: unknown[]; stepNumber: number }) => Promise<unknown> }) => ({
        fullStream: (async function* () {
          yield { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: { path: 'a.ts' } }
          yield { type: 'tool-result', toolCallId: 't1', toolName: 'echo', output: 'ok' }
          // 模拟用户在步骤之间把窗口从 100k 调到 40k
          liveWindow = 40_000
          await opts.prepareStep?.({ messages: [], stepNumber: 1 })
          yield { type: 'finish', finishReason: 'stop' }
        })()
      })
    )
    const events: AgentStreamEvent[] = []
    await runAgent({
      ...baseOptions((event) => events.push(event)),
      contextWindow: 100_000,
      getContextWindow: () => liveWindow,
      history: []
    })
    type Usage = Extract<AgentStreamEvent, { type: 'context-usage' }>
    const usage = events.filter((e): e is Usage => e.type === 'context-usage')
    expect(usage.length).toBeGreaterThan(0)
    expect(usage.at(-1)).toMatchObject({ size: 40_000 })
  })

  /**
   * 防回归：轮中调低窗口后，上一次压缩留下的抑制状态必须作废。
   *
   * 旧实现拿「旧窗口下算出来的 compactedTo」比「新窗口的触发线」：窗口调低后触发线变小，
   * 比较恒为 false，于是 runCompaction 直接返回 —— 即便上下文继续增长，后面再也不压。
   * 这里复现用户报的「先压到 ~60% → 窗口从 2300 调到 1200 → 再越过新线」的场景。
   */
  it('成功压缩后调低窗口，后续越过新触发线时仍能再压一次', async () => {
    const OLD = 'w'.repeat(4000)   // ≈ 1000 token
    const STEP1 = 'y'.repeat(4000) // ≈ 1000 token
    const STEP2 = 'z'.repeat(1600) // ≈ 400 token，新窗口下尾部预算足够保留最后一步
    const step = (id: string, file: string, value: string) => [
      {
        role: 'assistant',
        content: [{ type: 'tool-call', toolCallId: id, toolName: 'echo', input: { path: file } }]
      },
      {
        role: 'tool',
        content: [{ type: 'tool-result', toolCallId: id, toolName: 'echo', output: { type: 'text', value } }]
      }
    ]
    /** 每个步骤边界 onStepBoundary 实际交还给引擎的消息 */
    const returned: Array<{ messages?: unknown[] }> = []
    let liveWindow = 2300
    streamText.mockImplementation(
      (opts: { system: string; prepareStep?: (args: { messages: unknown[]; stepNumber: number }) => Promise<unknown> }) => {
        if (opts.system.includes('conversation summarizer')) {
          return {
            textStream: (async function* () { yield '早期摘要' })(),
            finishReason: Promise.resolve('stop')
          }
        }
        return {
          fullStream: (async function* () {
            yield { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: { path: 'a.ts' } }
            yield { type: 'tool-result', toolCallId: 't1', toolName: 'echo', output: { type: 'text', value: STEP1 } }
            const first = await opts.prepareStep?.({
              messages: [
                { role: 'user', content: OLD },
                { role: 'assistant', content: '早期回复' },
                { role: 'user', content: '当前任务' },
                ...step('t1', 'a.ts', STEP1)
              ],
              stepNumber: 1
            })
            returned.push(first as { messages?: unknown[] })
            // 第一次压缩完成后，用户把窗口从 2300 调到 1200（新触发线 960）
            liveWindow = 1200
            yield { type: 'tool-call', toolCallId: 't2', toolName: 'echo', input: { path: 'b.ts' } }
            yield { type: 'tool-result', toolCallId: 't2', toolName: 'echo', output: { type: 'text', value: STEP2 } }
            await opts.prepareStep?.({
              messages: [...(returned[0]?.messages ?? []), ...step('t2', 'b.ts', STEP2)],
              stepNumber: 2
            })
            yield { type: 'finish', finishReason: 'stop' }
          })()
        }
      }
    )
    const events: AgentStreamEvent[] = []
    await runAgent({
      ...baseOptions((event) => events.push(event)),
      contextWindow: 2300,
      getContextWindow: () => liveWindow,
      compactionTarget: 65,
      compactionMaxOutputTokens: 256,
      compactionSafetyMargin: 0,
      history: [
        { id: 'u1', role: 'user', createdAt: 1, parts: [{ type: 'text', text: OLD }] },
        { id: 'a1', role: 'assistant', createdAt: 2, parts: [{ type: 'text', text: '早期回复' }] },
        { id: 'u2', role: 'user', createdAt: 3, parts: [{ type: 'text', text: '当前任务' }] }
      ]
    })
    type End = Extract<AgentStreamEvent, { type: 'compaction-end' }>
    const ends = events.filter((e): e is End => e.type === 'compaction-end')
    expect(ends).toHaveLength(2)
    expect(events.filter((e) => e.type === 'compaction-abort')).toHaveLength(0)
  })

  // 防止流卡死、假派活和上游异常被误判为正常完成或用户取消。
  it('底层 next 不响应取消时仍能停止', async () => {
    const controller = new AbortController()
    streamText.mockImplementation(() => ({ fullStream: (async function* () {
      queueMicrotask(() => controller.abort())
      await new Promise(() => {})
    })() }))
    const result = await runAgent({ ...baseOptions(() => {}), signal: controller.signal })
    expect(result.finishReason).toBe('aborted')
  }, 1500)

  it('父流等待期间启动的前台派活卡死时，仍由看门狗收尾', async () => {
    streamText.mockImplementationOnce((opts) => ({ fullStream: (async function* () {
      await opts.tools['agent-explorer'].execute({ task: '查看' }, { toolCallId: 't' })
    })() })).mockImplementationOnce(() => ({ fullStream: (async function* () {
      await new Promise(() => {})
    })() }))
    const result = await runAgent({
      ...baseOptions(() => {}), subagentIdleTimeoutMs: 30,
      assemble: () => ({ instructions: 'SYS', capabilities: { subagents: { ids: ['explorer'] } } })
    })
    expect(result.finishReason).toBe('error')
    expect(result.error).toContain('made no progress')
  }, 1500)

  it('抛出的上游 AbortError 也不等于用户取消', async () => {
    streamText.mockImplementationOnce(() => { throw Object.assign(new Error('Request aborted'), { name: 'AbortError' }) })
      .mockReturnValueOnce(fakeStream([{ type: 'text-delta', text: '恢复' }]))
    expect((await runAgent(baseOptions(() => {}))).finishReason).toBe('done')
  })

  it('未启动就返回的派活不应触发超时', async () => {
    streamText.mockImplementation(() => ({ fullStream: (async function* () {
      yield { type: 'tool-call', toolName: 'agent-test', toolCallId: 't', input: {} }
      yield { type: 'tool-result', toolName: 'agent-test', toolCallId: 't', output: 'not started' }
      await new Promise(resolve => setTimeout(resolve, 30))
      yield { type: 'text-delta', text: '继续' }
    })() }))
    const result = await runAgent({ ...baseOptions(() => {}), subagentIdleTimeoutMs: 5 })
    expect(result.finishReason).toBe('done')
  })

  it.each(['length', 'content-filter', 'error', 'aborted'])('上游 %s 不算完成或主动取消', async finishReason => {
    streamText.mockImplementation(() => fakeStream([{ type: 'text-delta', text: '部分' }, { type: 'finish', finishReason }]))
    expect((await runAgent(baseOptions(() => {}))).finishReason).toBe('error')
    if (finishReason === 'length' || finishReason === 'content-filter') expect(streamText).toHaveBeenCalledTimes(1)
  })

  it('在同一个断点反复收到半截正文和上游中断，不能无限重置重试次数', async () => {
    streamText.mockImplementationOnce(opts => ({ fullStream: (async function* () {
      yield { type: 'tool-call', toolName: 'echo', toolCallId: 't', input: {} }
      yield { type: 'tool-result', toolName: 'echo', toolCallId: 't', output: 'ok' }
      await opts.prepareStep({ messages: opts.messages, stepNumber: 1 })
      yield { type: 'abort' }
    })() })).mockReturnValueOnce(fakeStream([{ type: 'text-delta', text: '部分' }, { type: 'abort' }]))
      .mockReturnValueOnce(fakeStream([{ type: 'text-delta', text: '不应重跑' }]))
    expect((await runAgent(baseOptions(() => {}))).finishReason).toBe('error')
    expect(streamText).toHaveBeenCalledTimes(2)
  })

  it('网关 aborted 错误仍可重试', async () => {
    streamText.mockReturnValueOnce(fakeStream([{ type: 'error', error: new Error('Request aborted by upstream') }]))
      .mockReturnValueOnce(fakeStream([{ type: 'text-delta', text: '恢复' }]))
    expect((await runAgent(baseOptions(() => {}))).finishReason).toBe('done')
    expect(streamText).toHaveBeenCalledTimes(2)
  })

  it.each(['stop', 'other'])('空白增量 + %s 仍按空响应重试', async finishReason => {
    streamText.mockImplementation(() => fakeStream([{ type: 'text-delta', text: ' ' }, { type: 'finish', finishReason }]))
    expect((await runAgent(baseOptions(() => {}))).finishReason).toBe('error')
    expect(streamText).toHaveBeenCalledTimes(2)
  })

  it('流内已报错且整轮无内容时，只下发一条错误（不再追加「上游返回空响应」）', async () => {
    streamText.mockImplementation(() => fakeStream([{ type: 'error', error: new Error(UPSTREAM_ERROR) }]))

    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event)))

    // 第 1 次失败 → 一次重试 → 第 2 次仍失败且次数到顶
    expect(streamText).toHaveBeenCalledTimes(2)
    expect(events.filter((e) => e.type === 'retry')).toHaveLength(1)

    const errors = errorEvents(events)
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toBe(UPSTREAM_ERROR)
    expect(result.finishReason).toBe('error')
    expect(result.error).toBe(UPSTREAM_ERROR)
  })

  it('上游静默回空响应（没有任何 error part）时，仍然只报一条空响应', async () => {
    streamText.mockImplementation(() => fakeStream([]))

    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event)))

    const errors = errorEvents(events)
    expect(errors).toHaveLength(1)
    expect(errors[0].message).toContain('上游返回空响应')
    expect(result.finishReason).toBe('error')
  })

  it('已经产出过内容 + 尾部流内 error（未执行工具）：按失败处理并允许重试，不报成 done', async () => {
    streamText.mockImplementation(() =>
      fakeStream([
        { type: 'text-delta', text: '你好' },
        { type: 'error', error: new Error(MID_STREAM_ERROR) }
      ])
    )

    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event)))

    // 半截正文 + 失败 → 重跑整轮（`retry` 事件让前端把半截内容清掉，避免正文重复）
    //
    // 这条同时钉住「重试计数什么时候**不**清零」：整轮重来会把产出清掉，那不算「回复了
    // 内容」，次数照常累计 —— 否则每次吐半截就断会成为无限重试（见下面那条续跑用例）。
    expect(streamText).toHaveBeenCalledTimes(2)
    expect(events.filter((e) => e.type === 'retry')).toHaveLength(1)
    expect(result.finishReason).toBe('error')
    expect(result.error).toBe(MID_STREAM_ERROR)

    // 每次尝试至多一条错误，且绝不掺「上游返回空响应」
    const errors = errorEvents(events)
    expect(errors.length).toBeLessThanOrEqual(2)
    expect(errors.every((e) => e.message === MID_STREAM_ERROR)).toBe(true)
  })

  it('首个请求前的 prepareStep 不应建立可续跑断点', async () => {
    streamText.mockImplementation(
      (opts: {
        messages: unknown[]
        prepareStep?: (args: { messages: unknown[]; stepNumber: number }) => Promise<unknown>
      }) => {
        const attempt = streamText.mock.calls.length
        return {
          fullStream: (async function* () {
            await opts.prepareStep?.({ messages: opts.messages, stepNumber: 0 })
            yield { type: 'text-delta', text: `第 ${attempt} 次半截` }
            if (attempt <= 2) {
              yield { type: 'error', error: new Error(MID_STREAM_ERROR) }
            } else {
              yield { type: 'finish', finishReason: 'stop' }
            }
          })()
        }
      }
    )

    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event)))

    expect(streamText).toHaveBeenCalledTimes(2)
    const retry = events.find((event) => event.type === 'retry')
    expect(retry).toMatchObject({ attempt: 1 })
    expect(retry).not.toHaveProperty('resume')
    expect(result.finishReason).toBe('error')
  })

  it('执行过工具但**没有断点**（同一步内就失败）：不重试，避免重复副作用', async () => {
    // 真实 AI SDK 里工具执行完、发下一步请求之前一定会调 `prepareStep`，断点就在那里。
    // 这条用例模拟的是「同一步内工具结果之后立刻断流」：没有走到边界，也就没有断点可用，
    // 只能整轮重来 —— 而整轮重来会把工具再执行一遍，所以宁可不重试。
    streamText.mockImplementation(() =>
      fakeStream([
        { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: {} },
        { type: 'tool-result', toolCallId: 't1', toolName: 'echo', output: 'ok' },
        { type: 'text-delta', text: '好的' },
        { type: 'error', error: new Error(MID_STREAM_ERROR) }
      ])
    )

    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event)))

    expect(streamText).toHaveBeenCalledTimes(1)
    expect(events.some((e) => e.type === 'retry')).toBe(false)
    expect(result.finishReason).toBe('error')
    expect(result.error).toBe(MID_STREAM_ERROR)

    // 流里已经下发过那条错误了，收尾不许再补一条
    expect(errorEvents(events)).toHaveLength(1)
  })

  it('执行过工具但有断点：断点续跑 —— 下一次请求带着已完成的工具结果，retry 标 resume', async () => {
    /** 断点里那份消息：工具执行完、下一步请求之前，AI SDK 传给 `prepareStep` 的就是它 */
    const withToolResult = [
      { role: 'user', content: '读一下文件' },
      {
        role: 'assistant',
        content: [
          { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: { path: 'a.ts' } }
        ]
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 't1',
            toolName: 'echo',
            output: { type: 'text', value: 'ok' }
          }
        ]
      }
    ]
    const hasToolMessage = (messages: readonly { role: string }[]): boolean =>
      messages.some((m) => m.role === 'tool')

    streamText.mockImplementation(
      (opts: {
        messages: readonly { role: string }[]
        prepareStep?: (args: { messages: unknown[]; stepNumber: number }) => Promise<unknown>
      }) => {
        // 第 2 次调用 = 续跑：起点应当已经是断点那份（带着 tool 消息）
        if (hasToolMessage(opts.messages)) {
          return fakeStream([
            { type: 'text-delta', text: '继续写' },
            {
              type: 'finish',
              finishReason: 'stop',
              totalUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
            }
          ])
        }
        return {
          fullStream: (async function* () {
            yield { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: { path: 'a.ts' } }
            yield { type: 'tool-result', toolCallId: 't1', toolName: 'echo', output: 'ok' }
            // 工具跑完 → 引擎调 prepareStep（断点就是它返回的 messages）→ 下一步请求失败
            await opts.prepareStep?.({ messages: withToolResult, stepNumber: 1 })
            yield { type: 'error', error: new Error(MID_STREAM_ERROR) }
          })()
        }
      }
    )

    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event)))

    // 一次续跑就接着跑完了：没有整轮重来，也没有重复执行工具
    expect(streamText).toHaveBeenCalledTimes(2)
    expect(events.find((e) => e.type === 'retry')).toMatchObject({ attempt: 1, resume: true })
    const resumed = streamText.mock.calls[1]?.[0] as { messages: { role: string }[] } | undefined
    expect(hasToolMessage(resumed?.messages ?? [])).toBe(true)
    expect(result.finishReason).toBe('done')
    // 续跑那一段的正文照常下发（前端保留前半段、接着往下写）
    const streamed = events
      .filter((e): e is Extract<AgentStreamEvent, { type: 'text-delta' }> => e.type === 'text-delta')
      .map((e) => e.delta)
      .join('')
    expect(streamed).toContain('继续写')
  })

  /**
   * 防的回归：重试次数曾是「整轮累计」，于是「开头抖动两次 + 中途再撞限流」时一次机会
   * 都不剩（用户报的「设置 20 却只重试两次，后面直接报错」）。
   *
   * 现在语义是「**连续**失败次数」：某次尝试产出过内容、且那份内容留得住（能续跑）时清零。
   * 这条用例里 `maxRetries = 1`，只要清零没生效，第 2 次失败就会直接收场（只调用 2 次）。
   */
  it('续跑中产出过内容后再失败：次数清零重计，而不是直接耗尽', async () => {
    const withToolResult = [
      { role: 'user', content: '读一下文件' },
      {
        role: 'assistant',
        content: [
          { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: { path: 'a.ts' } }
        ]
      },
      {
        role: 'tool',
        content: [
          {
            type: 'tool-result',
            toolCallId: 't1',
            toolName: 'echo',
            output: { type: 'text', value: 'ok' }
          }
        ]
      }
    ]
    const hasToolMessage = (messages: readonly { role: string }[]): boolean =>
      messages.some((m) => m.role === 'tool')

    let call = 0
    streamText.mockImplementation(
      (opts: {
        messages: readonly { role: string }[]
        prepareStep?: (args: { messages: unknown[]; stepNumber: number }) => Promise<unknown>
      }) => {
        call += 1
        // 第 3 次 = 续跑：起点已是断点（带 tool 消息），这次正常跑完
        if (hasToolMessage(opts.messages)) {
          return fakeStream([
            { type: 'text-delta', text: '写完了' },
            {
              type: 'finish',
              finishReason: 'stop',
              totalUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
            }
          ])
        }
        // 第 1 次：没断点也没工具，吐了半截就断 → 整轮重来（这次**不**清零，见下个用例）
        if (call === 1) {
          return fakeStream([
            { type: 'text-delta', text: '开头' },
            { type: 'error', error: new Error(MID_STREAM_ERROR) }
          ])
        }
        // 第 2 次：跑到步边界（断点建立）之后才断 → 续跑，且这一段清零后重新计
        return {
          fullStream: (async function* () {
            yield { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: { path: 'a.ts' } }
            yield { type: 'tool-result', toolCallId: 't1', toolName: 'echo', output: 'ok' }
            await opts.prepareStep?.({ messages: withToolResult, stepNumber: 1 })
            yield { type: 'text-delta', text: '这一步也吐了字' }
            yield { type: 'error', error: new Error(MID_STREAM_ERROR) }
          })()
        }
      }
    )

    const events: AgentStreamEvent[] = []
    const result = await runAgent(baseOptions((event) => events.push(event)))

    // 第 2 次失败时若不重置，`retries(1) < maxRetries(1)` 已不成立 → 只有 2 次调用
    expect(streamText).toHaveBeenCalledTimes(3)
    const retries = events.filter(
      (e): e is Extract<AgentStreamEvent, { type: 'retry' }> => e.type === 'retry'
    )
    expect(retries).toHaveLength(2)
    // 第一次是整轮重来；第二次是续跑，且次数**从 1 重新数**（不是 2）
    expect(retries[0]).toMatchObject({ attempt: 1 })
    expect(retries[1]).toMatchObject({ attempt: 1, resume: true })
    expect(result.finishReason).toBe('done')
  })
})

/**
 * TPS 的分母（回归测试 · 端到端）：**只累计有输出增量的时间片**。
   *
   * 防的回归：老口径是「首字 → 整轮结束」的墙钟。一轮十几次工具调用的轮次里，光工具
   * 执行就几十秒，分母被撑到几十秒 —— 用户看到 0.7 tok/s，既不反映模型吐字快慢，
   * 也没法在轮次之间比较（工具越多看着越"慢"）。
   *
   * 这里走真实链路（`runAgent` + 假时钟），钉住「工具执行的 30 秒不进分母」。
   */
describe('内置历史 MCP', () => {
  it.each([true, false])('不依赖插件加载器，按开关注册并能找回本轮工具输出（%s）', async historyMcp => {
    streamText.mockReset().mockReturnValue(fakeStream([
      { type: 'tool-call', toolCallId: 'fresh', toolName: 'echo', input: {} },
      { type: 'tool-result', toolCallId: 'fresh', toolName: 'echo', output: '刚执行完' },
      { type: 'text-delta', text: 'done' },
      { type: 'finish', finishReason: 'stop' }
    ]))
    await runAgent({ ...baseOptions(() => {}), historyMcp, evidenceHistory: [
      { id: 'prior', role: 'user', parts: [{ type: 'text', text: '压缩之前' }], createdAt: 1 }
    ] })
    const tools = streamText.mock.calls[0]![0].tools
    if (!historyMcp) {
      expect(tools?.read_handoff_history).toBeUndefined()
      return
    }
    expect(tools.history_search).toBeUndefined()
    expect(tools.history_read).toBeUndefined()
    const read = tools.read_handoff_history.execute
    expect(await read({ action: 'search', query: '压缩之前', limit: 1 })).toMatchObject([{ messageId: 'prior' }])
    expect(await read({ action: 'read', toolCallId: 'fresh', offset: 0, limit: 1000 })).toMatchObject({ text: expect.stringContaining('刚执行完') })
  })
})

describe('上下文圆环 · 收尾回归', () => {
  it('自定义 profile 也装配 todowrite，而不是只在文件工具 profile 中出现', async () => {
    streamText.mockImplementation((options) => {
      expect(options.tools).toHaveProperty('todowrite')
      return fakeStream([{ type: 'text-delta', text: 'done' },
        { type: 'finish-step', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 } },
        { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 1, outputTokens: 1 } }])
    })
    await runAgent(baseOptions(() => {}))
  })

  it('再次发送时沿用上轮匹配的测量，只增加新消息而不切回偏小的全量估算', async () => {
    streamText.mockImplementation((options) => ({
      fullStream: (async function* () {
        await options.prepareStep({ messages: options.messages, stepNumber: 0 })
        const usage = { inputTokens: 50000, outputTokens: 20 }
        await options.onStepEnd({ response: { messages: [{ role: 'assistant', content: [{ type: 'text', text: 'done' }] }] }, usage })
        yield { type: 'text-delta', text: 'done' }
        yield { type: 'finish-step', finishReason: 'stop', usage }
        yield { type: 'finish', finishReason: 'stop', totalUsage: usage }
      })()
    }))
    const first = await runAgent(baseOptions(() => {}))
    const events: AgentStreamEvent[] = []
    await runAgent({ ...baseOptions((event) => events.push(event)), history: [
      { id: 'a', role: 'assistant', createdAt: 1, parts: [{ type: 'text', text: 'done' }], usage: first.usage },
      { id: 'u', role: 'user', createdAt: 2, parts: [{ type: 'text', text: '继续' }] }
    ] })
    const usage = events.find((event) => event.type === 'context-usage')
    expect(usage).toMatchObject({ used: 50022 })
  })
  for (const complete of [true, false]) {
    it(`最后一步${complete ? '完整' : '缺输入'} usage 不丢工具结果或骤降到输出量`, async () => {
      streamText.mockImplementation((options) => ({
        fullStream: (async function* () {
          await options.prepareStep({ messages: options.messages, stepNumber: 0 })
          const response = [
            { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'c', toolName: 'read', input: {} }] },
            { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'c', toolName: 'read', output: { type: 'text', value: '中'.repeat(4000) } }] }
          ]
          const usage = complete ? { inputTokens: 10000, outputTokens: 20 } : { outputTokens: 20 }
          await options.onStepEnd({ response: { messages: response }, usage })
          yield { type: 'text-delta', text: 'done' }
          yield { type: 'finish-step', finishReason: 'stop', usage }
          yield { type: 'finish', finishReason: 'stop', totalUsage: usage }
        })()
      }))
      const events: AgentStreamEvent[] = []
      const result = await runAgent(baseOptions((event) => events.push(event)))
      expect(result.usage?.contextTokens).toBeGreaterThanOrEqual(4000)
      if (complete) expect(result.usage?.contextTokens).toBe(14020)
      const finish = events.findLast((event) => event.type === 'finish')
      if (finish?.type !== 'finish') throw new Error('missing finish')
      expect(finish.usage?.contextTokens).toBe(result.usage?.contextTokens)
    })
  }
})

describe('TurnUsage.tps · 端到端', () => {
    it('工具执行的 30 秒空窗不计入 TPS 分母，整轮耗时仍按墙钟报', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    try {
      streamText.mockImplementation(() =>
        fakeStream([
          { type: 'text-delta', text: 'a' },
          { type: 'text-delta', text: 'b' },
          { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: {} },
          // 工具跑了 30 秒：这段时间模型一个 token 都没吐
          { type: 'tool-result', toolCallId: 't1', toolName: 'echo', output: 'ok' },
          { type: 'text-delta', text: 'c' },
          {
            type: 'finish',
            finishReason: 'stop',
            totalUsage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 }
          }
        ])
      )

      /**
       * 每一帧被消费的时刻。`Date.now()` 在 `emitEvent` **之前**读，所以在 `onEvent`
       * 里把时钟拨到下一帧 —— 本用例没有 `tool-call-delta`（那会触发 flush，多收一次
       * 回调），所以回调次数与内容帧一一对应。
       */
      const times = [0, 100, 200, 30_200, 30_300]
      let seen = 0
      const events: AgentStreamEvent[] = []
      const result = await runAgent(
        baseOptions((event) => {
          events.push(event)
          seen += 1
          if (times[seen] !== undefined) vi.setSystemTime(times[seen] as number)
        })
      )

      // 生成窗口 = 100 + 100 = 200ms → 20 tokens / 0.2s = 100 tok/s
      // 墙钟口径会是 20 / 30.3s ≈ 0.7 tok/s
      expect(result.usage?.tps).toBe(100)
      // 耗时那一格的口径不变：整轮墙钟
      expect(result.usage?.durationMs).toBe(30_300)
      expect(events.filter((e) => e.type === 'text-delta')).toHaveLength(3)
    } finally {
      vi.useRealTimers()
    }
  })
})

/**
 * 「什么算模型在吐 token」的唯一判据（`isOutputDelta`）。
 *
 * 分母只认它放行的帧：工具自己产出的内容（run_command 的实时 stdout）、子智能体的事件、
 * 上游的空占位帧都不许进 —— 否则分母又会被「不是模型生成的东西」污染回去。
 */
describe('isOutputDelta · 只认模型自己生成的增量', () => {
  const cases: [string, AgentStreamEvent, boolean][] = [
    ['正文增量', { type: 'text-delta', delta: 'a' }, true],
    // 上游常先发一帧空 delta 占位；认了它窗口会被撑大
    ['空占位帧（正文）', { type: 'text-delta', delta: '' }, false],
    ['思考增量', { type: 'reasoning-delta', delta: '嗯' }, true],
    ['工具入参增量', { type: 'tool-call-delta', toolCallId: 't1', inputTextDelta: '{' }, true],
    // `tool-call-input-streaming-start` 只有 id 没有内容
    ['工具入参开始帧', { type: 'tool-call-delta', toolCallId: 't1', inputTextDelta: '' }, false],
    // 有的上游不发入参增量，完整 tool-call 是它吐过字的唯一证据
    ['完整工具调用', { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: {} }, true],
    // run_command 实时 stdout：工具在产出，不是模型的生成速度
    [
      '工具输出增量',
      { type: 'tool-output-delta', toolCallId: 't1', stream: 'stdout', delta: 'ok' },
      false
    ],
    ['工具结果', { type: 'tool-result', toolCallId: 't1', toolName: 'echo', output: 'ok' }, false],
    // 子智能体的 token 记在 `TurnUsage.subagents`，分子里没有，分母也不能有
    [
      '子智能体事件',
      { type: 'subagent-event', toolCallId: 't1', event: { type: 'text-delta', delta: '子' } },
      false
    ],
    ['收尾帧', { type: 'finish', finishReason: 'stop' }, false]
  ]

  for (const [name, event, want] of cases) {
    it(`${name} → ${want}`, () => {
      expect(isOutputDelta(event)).toBe(want)
    })
  }
})

/** TPS 的算式本身：分子是整轮输出 token，分母是生成窗口（不是墙钟）。 */
describe('buildTurnUsage · TPS', () => {
  it('outputTokens ÷ 生成窗口秒数（保留 1 位小数）', () => {
    const usage = buildTurnUsage({ inputTokens: 100, outputTokens: 20, totalTokens: 120 }, 0, 2_000)
    expect(usage.tps).toBe(10)
    // 整轮耗时走墙钟，与生成窗口是两个数
    expect(usage.durationMs).toBeGreaterThan(0)
  })

  it('一个间隔都没采到时退回整轮耗时，不除零也不出天文数字', () => {
    vi.useFakeTimers()
    vi.setSystemTime(5_000)
    try {
      // genMs = 0：上游把整段攒成一帧下发（非流式网关）/ 只吐了一个 chunk
      const usage = buildTurnUsage({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }, 0, 0)
      expect(usage.tps).toBe(1)
      expect(Number.isFinite(usage.tps)).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

/** 生成窗口的累计规则（纯函数，不依赖真实时钟）。 */
describe('markTurnOutputDelta · 生成窗口', () => {
  it('首帧只记时刻（TTFT 不进分母），之后按相邻间隔累计', () => {
    const clock = createTurnGenClock()
    markTurnOutputDelta(clock, 1_000)
    markTurnOutputDelta(clock, 1_100)
    markTurnOutputDelta(clock, 1_260)
    expect(clock.genMs).toBe(260)
  })

  it('空窗（> 1s）整段丢弃，且不影响前后的累计', () => {
    const clock = createTurnGenClock()
    markTurnOutputDelta(clock, 1_000)
    markTurnOutputDelta(clock, 1_100) // +100
    markTurnOutputDelta(clock, 31_100) // 工具跑了 30 秒：丢弃
    markTurnOutputDelta(clock, 31_180) // +80
    expect(clock.genMs).toBe(180)
  })

  it('时钟回拨 / 同一毫秒两帧不累加，也不会变成负数', () => {
    const clock = createTurnGenClock()
    markTurnOutputDelta(clock, 1_000)
    markTurnOutputDelta(clock, 1_000)
    markTurnOutputDelta(clock, 900)
    expect(clock.genMs).toBe(0)
  })
})

/**
 * 单轮步数预算的收尾语义：撞上限时 `finishReason` 仍是 `done`，但多带一位
 * `stopReason: 'max-steps'`（界面、通知、落盘都靠它，见 AGENTS.md 的「步数预算三件套」）。
 */
describe('runAgent 的步数预算', () => {
  it('用满步数预算且最后一步还在调工具 → 报 stopReason: max-steps（不是静默 done）', async () => {
    // 真实链路：`stopWhen: stepCountIs(2)` 在第 2 步的工具执行完后停下，那一步的
    // finishReason 是 'tool-calls'，模型再没有机会回话。以前这一轮会被报成纯粹的
    // `done`，用户看到的是「工具卡都跑完了、然后没有下文」，也查不出原因。
    streamText.mockImplementation(() =>
      fakeStream([
        { type: 'tool-call', toolCallId: 't1', toolName: 'echo', input: {} },
        { type: 'tool-result', toolCallId: 't1', toolName: 'echo', output: 'ok' },
        { type: 'finish-step', finishReason: 'tool-calls', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } },
        { type: 'tool-call', toolCallId: 't2', toolName: 'echo', input: {} },
        { type: 'tool-result', toolCallId: 't2', toolName: 'echo', output: 'ok' },
        { type: 'finish-step', finishReason: 'tool-calls', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } },
        { type: 'finish', finishReason: 'tool-calls', totalUsage: { inputTokens: 2, outputTokens: 2, totalTokens: 4 } }
      ])
    )

    const events: AgentStreamEvent[] = []
    const result = await runAgent({ ...baseOptions((event) => events.push(event)), maxSteps: 2 })

    const finish = events.find(
      (e): e is Extract<AgentStreamEvent, { type: 'finish' }> => e.type === 'finish'
    )
    // finishReason 仍是 done（它不是错误、也不是用户停的），只是多了 stopReason
    expect(finish).toMatchObject({ finishReason: 'done', stopReason: 'max-steps', steps: 2 })
    expect(result).toMatchObject({ finishReason: 'done', stopReason: 'max-steps', steps: 2 })
  })

  it('步数没到预算就自然收尾 → 不带 stopReason', async () => {
    streamText.mockImplementation(() =>
      fakeStream([
        { type: 'text-delta', text: '做完了' },
        { type: 'finish-step', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } },
        { type: 'finish', finishReason: 'stop', totalUsage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }
      ])
    )

    const events: AgentStreamEvent[] = []
    const result = await runAgent({ ...baseOptions((event) => events.push(event)), maxSteps: 2 })

    const finish = events.find(
      (e): e is Extract<AgentStreamEvent, { type: 'finish' }> => e.type === 'finish'
    )
    expect(finish?.stopReason).toBeUndefined()
    expect(result.stopReason).toBeUndefined()
  })
})

/**
 * 装配失败（插件挂载 / 审批壳 / filterTools / 提示词渲染抛错）时，这一轮直接起不来：
 * `runAgent` 的 `finish` 不会执行，本轮 context 只能由 `mountAssembly` 自己兜底卸载。
 * 漏掉的话，插件在装配阶段启动的定时器 / 连接 / 监听器会跟着进程一直留着。
 */
describe('装配失败时的 context 清理', () => {
  beforeEach(() => {
    streamText.mockReset()
  })

  it('mountAssembly 抛错时插件仍被卸载，错误照常冒出去', async () => {
    let disposed = false
    await expect(
      runAgent({
        ...baseOptions(() => {}),
        assemble: () => ({
          instructions: 'SYS',
          plugins: [{ plugin: () => () => { disposed = true } }],
          filterTools: () => {
            throw new Error('装配失败')
          }
        })
      })
    ).rejects.toThrow('装配失败')
    expect(disposed).toBe(true)
  })
})

