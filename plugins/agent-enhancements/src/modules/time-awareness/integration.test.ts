/** 防回归：真实插件接入宿主后只有临近上限才报预算，停用插件不影响最后一步的纯文本硬闸。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentStreamEvent, AiModelConfig } from '@fizz/contracts/types'
import { runAgent } from '@fizz/agent'
import plugin from './index'

const fetchMock = vi.hoisted(() => vi.fn<typeof fetch>())
vi.mock('../../../../../packages/agent/src/resolve-model', () => ({
  debugHttpFetch: fetchMock, resolveModel: () => ({ modelId: 'mock' })
}))
vi.mock('../../../../../packages/agent/src/retry', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../packages/agent/src/retry')>()),
  sleepWithSignal: async () => true
}))

type Part = Record<string, unknown>

const sse = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`

/** 把测试里声明的 part 序列转成 OpenAI 兼容 SSE 网关响应。 */
function fakeStream(parts: Part[], opts: { finish?: string; usage?: Record<string, unknown> } = {}): Promise<Response> {
  const finish = opts.finish ?? 'stop'
  const wireFinish = finish === 'tool-calls' ? 'tool_calls' : finish
  const usage = opts.usage ?? { inputTokens: 1, outputTokens: 1, totalTokens: 2 }
  const encoder = new TextEncoder()
  const chunks: string[] = []
  let error: Error | undefined
  let toolIndex = 0
  for (const part of parts) {
    if (part.type === 'text-delta') {
      chunks.push(sse({ id: 'chatcmpl-x', model: 'm1', object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { role: 'assistant', content: String(part.text ?? '') }, finish_reason: null }] }))
    } else if (part.type === 'tool-call') {
      chunks.push(sse({ id: 'chatcmpl-x', model: 'm1', object: 'chat.completion.chunk',
        choices: [{ index: 0, delta: { role: 'assistant', tool_calls: [{
          index: toolIndex++, id: String(part.toolCallId), type: 'function',
          function: { name: String(part.toolName), arguments: JSON.stringify(part.input ?? {}) }
        }] }, finish_reason: null }] }))
    } else if (part.type === 'error') {
      error = part.error instanceof Error ? part.error : new Error(String(part.error))
    }
  }
  if (!error) {
    chunks.push(sse({ id: 'chatcmpl-x', model: 'm1', object: 'chat.completion.chunk',
      choices: [{ index: 0, delta: {}, finish_reason: wireFinish }],
      usage: {
        prompt_tokens: Number(usage.inputTokens ?? 0),
        completion_tokens: Number(usage.outputTokens ?? 0),
        total_tokens: Number(usage.totalTokens ?? 0)
      } }))
  }
  let index = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (index < chunks.length) {
        controller.enqueue(encoder.encode(chunks[index++]!))
        return
      }
      if (error) {
        controller.error(error)
        return
      }
      controller.enqueue(encoder.encode('data: [DONE]\n\n'))
      controller.close()
    }
  })
  return Promise.resolve(new Response(stream, { headers: { 'content-type': 'text/event-stream' } }))
}

/** 每次返回不同结果，避免连续相同结果触发防循环截断，干扰步数断言。 */
const workPlugin = () => {
  let count = 0
  return (ctx: { tools: { register: (name: string, tool: unknown) => void } }) => {
    ctx.tools.register('work', { execute: async () => `ok-${++count}` })
  }
}

const model = {
  kind: 'openai-compatible',
  baseURL: 'https://example.invalid/v1',
  apiKey: 'sk-test',
  models: [],
  model: 'm1'
} as unknown as AiModelConfig

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unexpected network request') }))
})
afterEach(() => { vi.unstubAllGlobals() })

describe('时间感知插件接入', () => {
  it('提示合并且幂等，无插件也保留强制收尾', async () => {
    for (const enabled of [true, false]) {
      fetchMock.mockReset()
      const sent: Array<{ messages: unknown[]; tools?: unknown[] }> = []
      let call = 0
      fetchMock.mockImplementation(async (_input, init) => {
        const body = JSON.parse(String(init?.body ?? '{}')) as { messages: unknown[]; tools?: unknown[] }
        sent.push({ messages: body.messages, tools: body.tools })
        call += 1
        if (!body.tools?.length || call > 5) return fakeStream([{ type: 'text-delta', text: 'done' }])
        return fakeStream(
          [{ type: 'tool-call', toolCallId: `t${call}`, toolName: 'work', input: {} }],
          { finish: 'tool-calls' }
        )
      })
      await runAgent({
        scope: { kind: 'global', id: 'w1', name: 'W' }, history: [], skills: [], maxSteps: 6,
        model,
        assemble: () => ({ instructions: 'SYS', plugins: [
          { plugin: workPlugin() },
          ...(enabled ? [{ plugin }] : [])
        ] })
      })
      expect(JSON.stringify(sent[0])).not.toContain('Step budget:')
      expect(JSON.stringify(sent[1])).not.toContain('Step budget:')
      expect(JSON.stringify(sent[3]).includes('3 / 6 steps used, 3 left')).toBe(enabled)
      const final = JSON.stringify(sent[5])
      expect(final.includes('last step')).toBe(enabled)
      expect(final.includes('Previous completed step:')).toBe(enabled)
      expect(final.match(/System notice: step context/g) ?? []).toHaveLength(enabled ? 1 : 0)
      expect(sent[5]?.tools ?? []).toEqual([])
    }
  })

  it('断点续跑沿用整轮预算与上一步时间，不按剩余预算重新计算提醒阈值', async () => {
    fetchMock.mockReset()
    const snapshots: string[] = []
    let calls = 0
    fetchMock.mockImplementation(async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { messages: unknown[] }
      const call = calls++
      if (call < 24) {
        return fakeStream(
          [{ type: 'tool-call', toolCallId: `t${call}`, toolName: 'work', input: {} }],
          { finish: 'tool-calls' }
        )
      }
      if (call === 24) {
        snapshots.push(JSON.stringify(body.messages))
        return fakeStream([{ type: 'error', error: new Error('connection reset') }])
      }
      if (call === 25) {
        snapshots.push(JSON.stringify(body.messages))
        return fakeStream(
          [{ type: 'tool-call', toolCallId: 'resumed', toolName: 'work', input: {} }],
          { finish: 'tool-calls' }
        )
      }
      snapshots.push(JSON.stringify(body.messages))
      return fakeStream([{ type: 'text-delta', text: 'done' }])
    })
    const events: AgentStreamEvent[] = []
    await runAgent({
      scope: { kind: 'global', id: 'w1', name: 'W' }, history: [], skills: [], maxSteps: 30, maxRetries: 1,
      model,
      assemble: () => ({ instructions: 'SYS', plugins: [{ plugin: workPlugin() }, { plugin }] }),
      onEvent: (event) => events.push(event)
    })
    expect(calls).toBe(27)
    expect(events.find((event) => event.type === 'retry')).toMatchObject({ resume: true })
    expect(snapshots[0]).not.toContain('Step budget:')
    expect(snapshots[1]).not.toContain('Step budget:')
    expect(snapshots[1]).toContain('Previous completed step:')
    expect(snapshots[2]).toContain('25 / 30 steps used, 5 left')
    expect(snapshots[2]?.match(/System notice: step context/g)).toHaveLength(1)
  })
})
