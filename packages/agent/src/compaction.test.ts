import { historyAssistant } from './model-messages'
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
import { SessionManager } from '@earendil-works/pi-coding-agent'
import type { PiSessionState } from './pi-history'
import type { AiModelConfig } from '@fizz/workspace/model-settings'

const fetchMock = vi.hoisted(() => vi.fn<typeof fetch>())
vi.mock('./resolve-model', () => ({ debugHttpFetch: fetchMock }))

const { compactContext } = await import('./compaction')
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
      piModel, piWindow: 128,
      messages: [
        { timestamp: 0, role: 'user', content: [{ type: 'image', data: Buffer.from(image).toString('base64'), mimeType: 'image/png' }] },
        { timestamp: 0, role: 'user', content: '当前任务'.repeat(40) }
      ],
      onDelta: () => undefined
    })

    expect(result?.text).toBe('图片摘要')
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('不可再切分的尾部仍超过窗口时不提交摘要或修改原生历史，并明确报告失败', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['小摘要']))
    const active = SessionManager.inMemory()
    active.appendMessage({ timestamp: 0, role: 'user', content: 'original branch' })
    const original = structuredClone(active.getEntries())
    const onSave = vi.fn()
    const state: PiSessionState = { id: 'oversize', history: [], active, onSave }
    const onFailure = vi.fn()
    const result = await compactContext({
      piModel, piWindow: 512, piSession: state,
      messages: [
        { timestamp: 0, role: 'user', content: 'old task' },
        { timestamp: 0, role: 'user', content: 'current task '.repeat(1000) }
      ], onDelta: () => undefined, onFailure
    })
    expect(result).toBeUndefined()
    expect(onFailure).toHaveBeenCalledOnce()
    expect(active.getEntries()).toEqual(original)
    expect(onSave).not.toHaveBeenCalled()
    expect(state.ownCompactions?.size ?? 0).toBe(0)
  })

  it('摘要与尾部各自能放进窗口但合计超限时同样拒绝提交', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['s'.repeat(1600)]))
    const onFailure = vi.fn()
    const result = await compactContext({
      piModel, piWindow: 512,
      messages: [
        { timestamp: 0, role: 'user', content: 'old task' },
        { timestamp: 0, role: 'user', content: 'tail'.repeat(150) }
      ], onDelta: () => undefined, onFailure
    })
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(result).toBeUndefined()
    expect(onFailure).toHaveBeenCalledOnce()
  })

  it('提交预算包含调用方已知的系统提示词和工具固定开销', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['小摘要']))
    const onFailure = vi.fn()
    const result = await compactContext({
      piModel, piWindow: 512, baseTokens: 400,
      messages: [
        { timestamp: 0, role: 'user', content: 'old task' },
        { timestamp: 0, role: 'user', content: 'tail'.repeat(150) }
      ], onDelta: () => undefined, onFailure
    })
    expect(result).toBeUndefined()
    expect(onFailure).toHaveBeenCalledOnce()
  })

  it('摘要输出上限可配置，afterTokens 包含摘要框题', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘要']))
    const compacted = await compactContext({
      piModel, piWindow: 100000,
      messages: [{ timestamp: 0, role: 'user', content: 'old task' }, { timestamp: 0, role: 'user', content: 'new task '.repeat(10000) }], maxOutputTokens: 500,
      onDelta: () => undefined
    })
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))
    expect(body.max_tokens ?? body.max_completion_tokens).toBe(500)
    const tailTokens = estimateMessagesTokens([{ timestamp: 0, role: 'user', content: 'new task '.repeat(10000) }])
    expect(compacted?.afterTokens).toBeGreaterThan(tailTokens)
  })

  it('摘要超过输出上限时不提交', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘'.repeat(600)]))
    const result = await compactContext({
      piModel,
      messages: [{ timestamp: 0, role: 'user', content: '旧'.repeat(2000) }, { timestamp: 0, role: 'user', content: '当前任务' }], maxOutputTokens: 100,
      onDelta: () => undefined
    })
    expect(result).toBeUndefined()
  })

  it('记录实际保留的用户消息 id，系统预算提醒不能充当切分边界', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘要']))
    const result = await compactContext({
      piModel, piWindow: 128,
      messages: [
        { timestamp: 0, role: 'user', content: '早期任务' },
        { ...historyAssistant([]), role: 'assistant', content: [{type:'text',text:'早期回复'}] },
        { timestamp: 0, role: 'user', content: '最新任务'.repeat(40) },
        { ...historyAssistant([]), role: 'assistant', content: [{type:'text',text:'工具过程'}] },
        { timestamp: 0, role: 'user', content: '[System notice: step context] Several steps remain.' }
      ],
      userMessageIds: ['u1', 'u2'],
      onDelta: () => undefined
    })
    expect(result?.retainedFrom).toBe('u2')
    expect(result?.kept).toHaveLength(3)
  })

  it.each(['length', 'content_filter', 'error', 'other'])('非正常结束 %s 不提交半份摘要', async (reason) => {
    fetchMock.mockResolvedValueOnce(summaryStream(['半份摘要'], reason))
    expect(await compactContext({
      piModel,
      messages: [{ timestamp: 0, role: 'user', content: 'u1' }, { timestamp: 0, role: 'user', content: 'u2' }],
      onDelta: () => undefined
    })).toBeUndefined()
  })

  it('每生成一段都回调 onDelta，首帧带压缩前 token', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘要', '正文']))
    const deltas: Array<{ delta: string; before: number }> = []
    const result = await compactContext({
      piModel, piWindow: 128,
      messages: [
        { timestamp: 0, role: 'user', content: 'u1' },
        { ...historyAssistant([]), role: 'assistant', content: [{type:'text',text:'a1'}] },
        { timestamp: 0, role: 'user', content: 'u2'.repeat(80) }
      ],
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
        { timestamp: 0, role: 'user', content: 'u1' },
        { timestamp: 0, role: 'user', content: 'u2' }
      ],
      onDelta: () => undefined
    })
    expect(result).toBeUndefined()
  })

  it('空输出不产生摘要', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream([]))
    const result = await compactContext({
      piModel,
      messages: [
        { timestamp: 0, role: 'user', content: 'u1' },
        { timestamp: 0, role: 'user', content: 'u2' }
      ],
      onDelta: () => undefined
    })
    expect(result).toBeUndefined()
  })

  it('onStart 在摘要请求发出前调一次；没有东西可压时根本不调', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘要']))
    const onStart = vi.fn()
    await compactContext({
      piModel, piWindow: 128,
      messages: [{ timestamp: 0, role: 'user', content: 'u1' }, { timestamp: 0, role: 'user', content: 'u2'.repeat(80) }],
      onStart,
      onDelta: () => undefined
    })
    expect(onStart).toHaveBeenCalledTimes(1)
    expect(onStart.mock.calls[0]![0]).toBeGreaterThan(0)

    onStart.mockClear()
    await compactContext({
      piModel,
      messages: [{ timestamp: 0, role: 'user', content: '只有一条消息' }],
      onStart,
      onDelta: () => undefined
    })
    expect(onStart).not.toHaveBeenCalled()
  })

  it('摘要请求把历史包在 conversation 标签内，且不发送保留的尾部', async () => {
    fetchMock.mockResolvedValueOnce(summaryStream(['摘要']))
    await compactContext({
      piModel, piWindow: 128,
      messages: [
        { timestamp: 0, role: 'user', content: '旧任务' },
        { ...historyAssistant([]), role: 'assistant', content: [{type:'text',text:'旧结论'}] },
        { timestamp: 0, role: 'user', content: '当前任务'.repeat(40) }
      ],
      onDelta: () => undefined
    })

    const body = String(fetchMock.mock.calls[0]?.[1]?.body)
    expect(body).toContain('context summarization assistant')
    expect(body).toContain('<conversation>')
    expect(body).toContain('旧任务')
    expect(body).not.toContain('当前任务')
  })
})
