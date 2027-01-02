import { historyAssistant } from './model-messages'
/** 防回归：Pi 原生请求必须走配置的网关、不泄露 key 到正文，不重放工具或失败请求；同轮连续压缩不能丢保留消息或写错锚点。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineTool as tool } from '@fizz/plugin'
import { z } from 'zod'
import type { AgentStreamEvent } from './types'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import { runPiEngine } from './pi-engine'
import { NATIVE_HISTORY, buildNativeSession, withNativeSession, type NativeHistory } from '@fizz/workspace/native-history'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import type { AssistantMessage } from '@earendil-works/pi-ai'
import { compactionSummaryMessage, modelUserMessageIds, toModelMessageGroups } from './model-messages'
import { compactContext } from './compaction'

const fetchMock = vi.hoisted(() => vi.fn<typeof fetch>())
vi.mock('./resolve-model', () => ({ debugHttpFetch: fetchMock }))

function options() {
  const execute = vi.fn(async () => 'host result')
  const opts: Parameters<typeof runPiEngine>[0] = {
    system: 'host instructions', maxSteps: 2,
    piModel: { kind: 'openai-compatible', baseURL: 'https://example.invalid/gateway/v1/', apiKey: 'test-only',
      model: 'custom-model', models: [] } as unknown as AiModelConfig,
    messages: [{ timestamp: 0, role: 'user', content: 'hello' }],
    tools: { inspect: tool({ description: 'test', parameters: z.object({}), execute }) },
    onStepBoundary: ({ stepNumber }) => stepNumber ? { toolChoice: 'none' } : undefined
  }
  return { opts, execute }
}
function completionToolCalls(toolCalls: Array<Record<string, unknown>>) {
  const data = { id: 'chatcmpl-x', model: 'custom-model', object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: { role: 'assistant', tool_calls: toolCalls }, finish_reason: 'tool_calls' }],
    usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 } }
  return new Response(`data: ${JSON.stringify(data)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
}

function streamText(chunks: string[]) {
  const data = chunks.map((content, index) => ({
    id: 'chatcmpl-x', model: 'custom-model', object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: index === 0 ? { role: 'assistant', content } : { content }, finish_reason: null }]
  }))
  const final = {
    id: 'chatcmpl-x', model: 'custom-model', object: 'chat.completion.chunk',
    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
    usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 }
  }
  const body = [...data, final].map(item => `data: ${JSON.stringify(item)}`).join('\n\n') + '\n\ndata: [DONE]\n\n'
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
}

function completion(call: boolean, finish = 'stop') {
  const delta = call ? { role: 'assistant', tool_calls: [{ index: 0, id: 'call_x', type: 'function',
    function: { name: 'inspect', arguments: '{}' } }] } : { role: 'assistant', content: 'answer' }
  const data = { id: 'chatcmpl-x', model: 'custom-model', object: 'chat.completion.chunk',
    choices: [{ index: 0, delta, finish_reason: call ? 'tool_calls' : finish }],
    usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15, prompt_tokens_details: { cached_tokens: 5 } } }
  return new Response(`data: ${JSON.stringify(data)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } })
}

describe('Pi native transport', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Unexpected network request') }))
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it.each([
    ['openai', 'https://example.invalid/v1', '/v1/responses'],
    ['anthropic', 'https://example.invalid/v1', '/v1/messages'],
    ['google', 'https://example.invalid/v1beta', '/v1beta/models/custom-model:streamGenerateContent'],
    ['deepseek', 'https://example.invalid/v1', '/v1/chat/completions']
  ] as const)('uses the configured %s endpoint without a transport retry', async (kind, baseURL, path) => {
    const { opts } = options()
    opts.piModel = { ...opts.piModel!, kind, baseURL }
    fetchMock.mockResolvedValueOnce(new Response('{"error":{"message":"invalid"}}', { status: 400 }))
    const result = await runPiEngine(opts).done
    expect(result.finishReason).toBe('error')
    expect(fetchMock).toHaveBeenCalledOnce()
    const [input, init] = fetchMock.mock.calls[0]
    const request = new Request(input, init)
    const url = new URL(request.url)
    expect(url.origin).toBe('https://example.invalid')
    expect(url.pathname).toBe(path)
    expect(await request.text()).not.toContain('test-only')
  })
  it('uses the configured session model and SDK request hooks, with the session tool selection', async () => {
    const { opts } = options()
    fetchMock.mockResolvedValueOnce(completion(false))
    const selected = vi.fn()
    const headers = vi.fn()
    opts.piExtensions = [pi => {
      pi.on('session_start', (_, ctx) => {
        selected(ctx.model?.api, ctx.model?.id, ctx.model?.contextWindow)
        pi.setActiveTools([])
      })
      pi.on('before_provider_headers', () => { headers() })
    }]
    opts.piWindow = 32000
    const result = await runPiEngine(opts).done
    expect(result.error).toBeUndefined()
    expect(selected).toHaveBeenCalledExactlyOnceWith('openai-completions', 'custom-model', 32000)
    expect(headers).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).tools ?? []).toEqual([])
  })

  it('keeps SDK input transforms across tool steps without changing the user history', async () => {
    const { opts, execute } = options()
    fetchMock.mockResolvedValueOnce(completion(true)).mockResolvedValueOnce(completion(false))
    opts.piExtensions = [pi => {
      pi.on('input', () => ({ action: 'transform', text: 'transformed request' }))
    }]
    const result = await runPiEngine(opts).done
    expect(result.finishReason).toBe('stop')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    for (const [, init] of fetchMock.mock.calls) {
      expect(String(init?.body)).toContain('transformed request')
      expect(String(init?.body)).not.toContain('hello')
    }
    expect(opts.messages[0].content).toBe('hello')
    expect(execute).toHaveBeenCalledOnce()
  })

  it('continues a checkpoint ending in a step reminder without rerunning input or tools', async () => {
    const { opts, execute } = options()
    const input = vi.fn()
    opts.piSession = { id: 'retry', history: [] }
    opts.piExtensions = [pi => { pi.on('input', () => { input(); return { action: 'transform', text: 'clean prompt' } }) }]
    let checkpoint = opts.messages
    opts.onStepBoundary = ({ messages, stepNumber }) => {
      if (!stepNumber) return
      checkpoint = [...messages, { timestamp: 0, role: 'user', content: 'step reminder' }]
      return { messages: checkpoint, toolChoice: 'none' }
    }
    fetchMock.mockResolvedValueOnce(completion(true))
      .mockResolvedValueOnce(new Response('temporary error', { status: 503 }))
      .mockResolvedValueOnce(completion(false))
    expect((await runPiEngine(opts).done).finishReason).toBe('error')
    const resumed = await runPiEngine({ ...opts, resume: true, messages: checkpoint, maxSteps: 1 }).done
    expect(resumed.finishReason).toBe('stop')
    expect(execute).toHaveBeenCalledOnce()
    expect(input).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const body = String(fetchMock.mock.calls[2][1]?.body)
    expect(body).toContain('clean prompt')
    expect(body).toContain('step reminder')
    expect(body).not.toContain('hello')
    expect(opts.piSession.active).toBeUndefined()
    expect(opts.piSession.runner).toBeUndefined()
  })

  it('does not retry a prompt handled entirely by a Pi input extension', async () => {
    const { runAgent } = await import('./agent')
    const events: AgentStreamEvent[] = []
    const input = vi.fn()
    await runAgent({
      scope: { kind: 'global', id: 'w1', name: 'W' }, model: options().opts.piModel!,
      skills: [], assemble: () => ({ instructions: 'SYS' }), maxRetries: 1, onEvent: event => events.push(event),
      history: [{ id: 'u', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'handled' }] }],
      piExtensions: [pi => { pi.on('input', () => { input(); return { action: 'handled' } }) }]
    })
    expect(input).toHaveBeenCalledOnce()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(events.filter(e => e.type === 'retry' || e.type === 'error')).toHaveLength(0)
  })

  it('retries a first request once through Fizz without duplicating Pi input or marking a tool resume', async () => {
    const { runAgent } = await import('./agent')
    const events: AgentStreamEvent[] = []
    const input = vi.fn()
    fetchMock.mockResolvedValueOnce(new Response('temporary error', { status: 503 })).mockResolvedValueOnce(completion(false))
    await runAgent({
      scope: { kind: 'global', id: 'w1', name: 'W' }, model: options().opts.piModel!,
      skills: [], assemble: () => ({ instructions: 'SYS' }), maxRetries: 1, onEvent: event => events.push(event),
      history: [{ id: 'u', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'original prompt' }] }],
      piExtensions: [pi => { pi.on('input', () => { input(); return { action: 'transform', text: 'filtered prompt' } }) }]
    })
    expect(events.filter(e => e.type === 'retry')).toEqual([expect.objectContaining({ attempt: 1 })])
    expect(events.find(e => e.type === 'retry')).not.toHaveProperty('resume')
    expect(input).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[1][1]?.body)).toContain('filtered prompt')
    expect(events.filter(e => e.type === 'error')).toHaveLength(0)
  })

  it('keeps turn-specific prompt and tool restrictions across a retry without rerunning start hooks', async () => {
    const { opts } = options()
    const started = vi.fn()
    opts.piSession = { id: 'retry-start', history: [] }
    opts.piExtensions = [pi => {
      pi.on('before_agent_start', () => {
        started()
        pi.setActiveTools([])
        return { systemPrompt: 'turn instructions', message: { customType: 'note', content: 'session note', display: false } }
      })
    }]
    fetchMock.mockResolvedValueOnce(new Response('temporary error', { status: 503 })).mockResolvedValueOnce(completion(false))
    expect((await runPiEngine(opts).done).finishReason).toBe('error')
    expect((await runPiEngine({ ...opts, resume: true }).done).finishReason).toBe('stop')
    expect(started).toHaveBeenCalledOnce()
    for (const [, init] of fetchMock.mock.calls) {
      const body = String(init?.body)
      expect(body).toContain('turn instructions')
      expect(body).not.toContain('inspect')
      expect(body.match(/session note/g)).toHaveLength(1)
    }
    expect(opts.piSession.providerStream).toBeUndefined()
  })

  it('blocks calls to tools disabled by the session before host execution', async () => {
    const { opts, execute } = options()
    fetchMock.mockResolvedValueOnce(completion(true))
    opts.piExtensions = [pi => { pi.on('session_start', () => { pi.setActiveTools([]) }) }]
    expect((await runPiEngine(opts).done).finishReason).toBe('error')
    expect(execute).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('turns a hallucinated tool call into a tool error and keeps the run alive', async () => {
    const { opts, execute } = options()
    fetchMock.mockResolvedValueOnce(completionToolCalls([
      { index: 0, id: 'call_ok', type: 'function', function: { name: 'inspect', arguments: '{}' } },
      { index: 1, id: 'call_bad', type: 'function', function: { name: 'web_search', arguments: '{}' } }
    ])).mockResolvedValueOnce(completion(false))
    const result = await runPiEngine(opts).done
    expect(result.finishReason).toBe('stop')
    expect(execute).toHaveBeenCalledOnce()
    const body = String(fetchMock.mock.calls[1][1]?.body)
    expect(body).toContain('Tool web_search not found')
    expect(body).toContain('host result')
  })

  it('synthesizes a stable tool call id when the provider omits it', async () => {
    const { opts, execute } = options()
    opts.maxSteps = 2
    fetchMock.mockResolvedValueOnce(completionToolCalls([
      { index: 0, type: 'function', function: { name: 'inspect', arguments: '{}' } },
      { index: 1, id: 'call_x', type: 'function', function: { name: 'inspect', arguments: '{}' } }
    ])).mockResolvedValueOnce(completion(false))
    const result = await runPiEngine(opts).done
    expect(result.finishReason).toBe('stop')
    expect(execute).toHaveBeenCalledTimes(2)
    const body = JSON.parse(String(fetchMock.mock.calls[1][1]?.body)) as { messages: Array<{ role: string; tool_call_id?: string }> }
    const ids = body.messages.filter(m => m.role === 'tool').map(m => m.tool_call_id)
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
    expect(ids.every(Boolean)).toBe(true)
  })

  it('streams a real pi-ai tool cycle with the host tool result and final-step restriction', async () => {
    fetchMock.mockResolvedValueOnce(completion(true)).mockResolvedValueOnce(completion(false))
    const { opts, execute } = options()
    const engine = runPiEngine(opts)
    const result = await engine.done
    expect(result.error).toBeUndefined()
    expect(result).toMatchObject({ steps: 2, finishReason: 'stop', totalUsage: { inputTokens: 24, outputTokens: 6, cachedInputTokens: 10 } })
    expect(execute).toHaveBeenCalledOnce()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const requests = await Promise.all(fetchMock.mock.calls.map(async ([input, init]) => {
      const req = new Request(input, init)
      expect(req.url).toBe('https://example.invalid/gateway/v1/chat/completions')
      expect(req.headers.get('authorization')).toBe('Bearer test-only')
      const body = await req.text()
      expect(body).not.toContain('test-only')
      return JSON.parse(body)
    }))
    expect(requests[0].model).toBe('custom-model')
    const system = requests[0].messages[0].content
    expect(system).toContain('running inside pi')
    expect(system).toContain('host instructions')
    expect(system).not.toContain(process.cwd())
    expect(system).not.toContain('<docs>')
    expect(system).not.toContain('provider: fizz')
    expect(requests[0].tools.map((t: { function: { name: string } }) => t.function.name)).toEqual(['inspect'])
    expect(requests[1].messages).toContainEqual(expect.objectContaining({ role: 'tool', tool_call_id: 'call_x', content: 'host result' }))
    expect(requests[1].tools ?? []).toHaveLength(0)
    const events = []
    for await (const event of engine.events) events.push(event)
    expect(events).toContainEqual({ type: 'text-delta', delta: 'answer' })
  })

  it('preserves Fizz schema refinements that cannot be expressed in Pi JSON Schema', async () => {
    fetchMock.mockResolvedValueOnce(completion(true)).mockResolvedValueOnce(completion(false))
    const { opts, execute } = options()
    opts.tools.inspect = tool({ parameters: z.object({}).refine(() => false, 'forbidden'), execute })
    const result = await runPiEngine(opts).done
    expect(result.finishReason).toBe('stop')
    expect(execute).not.toHaveBeenCalled()
    expect(String(fetchMock.mock.calls[1][1]?.body)).toContain('forbidden')
  })

  it('uses trusted Pi prompt and tool-result overrides in the actual upstream request', async () => {
    fetchMock.mockResolvedValueOnce(completion(true)).mockResolvedValueOnce(completion(false))
    const { opts } = options()
    opts.piExtensions = [pi => {
      pi.on('before_agent_start', () => ({ systemPrompt: 'trusted prompt' }))
      pi.on('tool_result', () => ({ content: [{ type: 'text', text: 'sanitized' }] }))
    }]
    expect((await runPiEngine(opts).done).finishReason).toBe('stop')
    const body = String(fetchMock.mock.calls[1][1]?.body)
    expect(body).toContain('trusted prompt')
    expect(body).toContain('sanitized')
    expect(body).not.toContain('host result')
  })

  it('reopens native usage and custom entries before session_start without replaying the previous turn', async () => {
    const { opts } = options()
    fetchMock.mockResolvedValueOnce(completion(false)).mockResolvedValueOnce(completion(false))
    const starts: unknown[][] = []
    opts.piSession = { id: 'conversation', assistantMessageId: 'a', history: [] }
    opts.piExtensions = [pi => { pi.on('session_start', (_, ctx) => {
      starts.push(ctx.sessionManager.getBranch())
      pi.appendEntry('progress', { step: 1 })
    }) }]
    await runPiEngine(opts).done
    const saved = opts.piSession.pending!
    expect(JSON.stringify(saved)).not.toContain('test-only')
    const data = saved.a!
    ;(data.messages[0]!.message as AssistantMessage).content.unshift({ type: 'thinking', thinking: 'thought', thinkingSignature: 'native-signature' })
    opts.piSession = { id: 'conversation', history: [{ role: 'assistant', id: 'a', createdAt: 1,
      parts: [{ type: 'text', text: 'answer' }], [NATIVE_HISTORY]: data }] }
    opts.messages.push(...(await toModelMessageGroups(opts.piSession.history)).flat(), { timestamp: 0, role: 'user', content: 'next' })
    expect((await runPiEngine(opts).done).finishReason).toBe('stop')
    expect(starts[1]).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: 'custom', customType: 'progress', data: { step: 1 } }),
      expect.objectContaining({ id: data.messages[0]!.id, message: expect.objectContaining({ role: 'assistant', content: expect.arrayContaining([expect.objectContaining({ thinkingSignature: 'native-signature' })]),
        usage: expect.objectContaining({ output: 3 }) }) })
    ]))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it.each(['conversation', 'endpoint', 'edited', 'unbound'] as const)('does not borrow a signature after a change to %s', async change => {
    const { opts } = options()
    opts.piSession = { id: 'original', assistantMessageId: 'a', history: [] }
    fetchMock.mockResolvedValueOnce(completion(false)).mockResolvedValueOnce(completion(false))
    await runPiEngine(opts).done
    const data = opts.piSession.pending!.a!
    ;(data.messages[0]!.message as AssistantMessage).content.unshift({ type: 'thinking', thinking: 'hidden', thinkingSignature: 'private-signature' })
    opts.piSession = { id: change === 'conversation' ? 'different' : 'original', history: [{
      role: 'assistant', id: 'a', createdAt: 1, ...(change === 'edited' ? {} : { [NATIVE_HISTORY]: data }),
      parts: [{ type: 'text', text: change === 'edited' ? 'revised' : 'answer' }]
    }] }
    if (change === 'endpoint') opts.piModel = { ...opts.piModel!, baseURL: 'https://different.invalid/v1' }
    const [previous] = (await toModelMessageGroups(opts.piSession.history)).flat()
    opts.messages.push(change === 'unbound' ? structuredClone(previous!) : previous!, { timestamp: 0, role: 'user', content: 'next' })
    let branch = ''
    opts.piExtensions = [pi => { pi.on('session_start', (_, ctx) => { branch = JSON.stringify(ctx.sessionManager.getBranch()) }) }]
    expect((await runPiEngine(opts).done).finishReason).toBe('stop')
    expect(branch).toContain(change === 'edited' ? 'revised' : 'answer')
    expect(branch).not.toContain('private-signature')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  async function measuredHistory(tokens: number) {
    const { opts } = options()
    opts.piSession = { assistantMessageId: 'a', history: [] }
    fetchMock.mockResolvedValueOnce(completion(false))
    await runPiEngine(opts).done
    const state = opts.piSession.pending!.a!
    Object.assign((state.messages[0]!.message as AssistantMessage).usage, { input: tokens - 3, totalTokens: tokens })
    ;(state.messages[0]!.message as AssistantMessage).content = [{ type: 'text', text: 'answer ' + 'x'.repeat(80000) }]
    fetchMock.mockClear()
    return [
      { id: 'old', role: 'user' as const, createdAt: 1, parts: [{ type: 'text' as const, text: 'hello' }] },
      { id: 'a', role: 'assistant' as const, createdAt: 2, parts: [{ type: 'text' as const, text: 'answer' }], [NATIVE_HISTORY]: state },
      { id: 'new', role: 'user' as const, createdAt: 3, parts: [{ type: 'text' as const, text: 'keep this' }] }
    ]
  }

  it('uses Pi reserve for automatic summaries', async () => {
    const { runAgent } = await import('./agent')
    const events: AgentStreamEvent[] = []
    const settings = vi.fn()
    const history = await measuredHistory(85000)
    fetchMock.mockResolvedValueOnce(completion(false)).mockResolvedValueOnce(completion(false))
    await runAgent({
      scope: { kind: 'global', id: 'w1', name: 'W' }, model: options().opts.piModel!,
      skills: [], assemble: () => ({ instructions: 'SYS' }), maxRetries: 0, onEvent: e => events.push(e),
      contextWindow: 100000,
      history,
      piExtensions: [pi => { pi.on('session_before_compact', e => { settings(e.preparation.settings) }) }]
    })
    expect(settings).toHaveBeenCalledExactlyOnceWith({ enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 })
    expect(events).toContainEqual(expect.objectContaining({ type: 'compaction-end', retainedFrom: 'old' }))
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[1][1]?.body)).toContain('keep this')
  })

  it('does not compact a Pi conversation below its native trigger', async () => {
    const { runAgent } = await import('./agent')
    const compact = vi.fn()
    const history = await measuredHistory(70000)
    const onEvent = vi.fn()
    fetchMock.mockResolvedValueOnce(completion(false))
    await runAgent({
      scope: { kind: 'global', id: 'w1', name: 'W' }, model: options().opts.piModel!,
      skills: [], assemble: () => ({ instructions: 'SYS' }), maxRetries: 0, onEvent,
      contextWindow: 100000,
      history,
      piExtensions: [pi => { pi.on('session_before_compact', () => { compact() }) }]
    })
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: 'context-usage', used: 70003 }))
    expect(compact).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('uses a strict Pi trigger and recalculates reserve for a smaller window', async () => {
    const { piCompactionPolicy } = await import('./pi-history')
    const policy = piCompactionPolicy(100000)
    expect(policy.shouldCompact(83616)).toBe(false)
    expect(policy.shouldCompact(83617)).toBe(true)
    expect(piCompactionPolicy(90000).shouldCompact(83616)).toBe(true)
    const small = piCompactionPolicy(8192)
    expect(small.shouldCompact(0)).toBe(false)
    expect(small.settings).toMatchObject({ reserveTokens: 4096, keepRecentTokens: 2048 })
  })

  it.each(['edited', 'compacted'])('drops stale usage after the measured prefix was %s', async change => {
    const { opts } = options()
    const history = await measuredHistory(85000)
    opts.piSession = { history }
    opts.messages = (await toModelMessageGroups(history)).flat()
    if (change === 'edited') opts.messages[0] = { timestamp: 0, role: 'user', content: 'edited' }
    else opts.messages.unshift(compactionSummaryMessage('checkpoint'))
    let used: number | undefined
    opts.onStepBoundary = async boundary => { used = boundary.piTokens; return {} }
    fetchMock.mockResolvedValueOnce(completion(false))
    await runPiEngine(opts).done
    expect(used).toBeGreaterThan(0)
    expect(used).toBeLessThan(85000)
  })

  it('keeps the Pi tail for manual compaction regardless of compatibility budgets', async () => {
    const { opts } = options()
    const settings = vi.fn()
    fetchMock.mockResolvedValueOnce(completion(false))
    const result = await compactContext({ piModel: opts.piModel, piWindow: 100000,
      messages: [{ timestamp: 0, role: 'user', content: 'old' }, { timestamp: 0, role: 'user', content: 'recent' }, { timestamp: 0, role: 'user', content: 'latest '.repeat(12000) }],
      userMessageIds: ['old', 'recent', 'latest'],
      piExtensions: [pi => { pi.on('session_before_compact', e => { settings(e.preparation.settings) }) }], onDelta: vi.fn() })
    expect(settings).toHaveBeenCalledWith({ enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 })
    expect(result?.retainedFrom).toBe('latest')
    expect(result?.kept).toHaveLength(1)
  })

  it('uses native previous summary and honors a trusted compaction veto', async () => {
    const { opts } = options()
    const seen: string[] = []
    const result = await compactContext({ piModel: opts.piModel,
      piExtensions: [pi => {
        pi.on('session_before_compact', e => { seen.push(e.preparation.previousSummary!); return { cancel: true } })
        pi.on('session_compact_failed', e => { if (e.aborted) seen.push('aborted') })
      }], messages: [compactionSummaryMessage('previous'), { timestamp: 0, role: 'user', content: 'old' }, { timestamp: 0, role: 'user', content: 'new '.repeat(21000) }], onDelta: vi.fn() })
    expect(result).toBeUndefined()
    expect(seen).toEqual(['previous', 'aborted'])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('commits a custom native checkpoint once and restores only the projected tail', async () => {
    const { opts } = options()
    const seen: string[] = []
    const state: NonNullable<typeof opts.piSession> = { id: 'test', assistantMessageId: 'summary', history: [] }
    const result = await compactContext({ piModel: opts.piModel, piSession: state,
      piExtensions: [pi => {
        pi.on('session_before_compact', ({ preparation }) => {
          seen.push('before')
          return { compaction: { summary: 'updated', firstKeptEntryId: preparation.firstKeptEntryId, tokensBefore: preparation.tokensBefore } }
        })
        pi.on('session_compact', e => { seen.push(e.compactionEntry.summary) })
      }], messages: [{ timestamp: 0, role: 'user', content: 'discarded' }, { timestamp: 0, role: 'user', content: 'keep '.repeat(20000) }],
      userMessageIds: ['a', 'b'], onDelta: vi.fn() })
    expect(result?.retainedFrom).toBe('b')
    expect(seen).toEqual(['before', 'updated'])
    expect(fetchMock).not.toHaveBeenCalled()
    opts.piSession = { id: 'test', history: [{ id: 'summary', createdAt: 1, role: 'assistant', parts: [], [NATIVE_HISTORY]: state.pending!.summary! }] }
    opts.messages = [compactionSummaryMessage(result!.text), ...result!.kept, { timestamp: 0, role: 'user', content: 'next' }]
    const restored = vi.fn()
    opts.piExtensions = [pi => { pi.on('session_start', (_, ctx) => { restored(ctx.sessionManager.getBranch()) }) }]
    fetchMock.mockResolvedValueOnce(completion(false))
    expect((await runPiEngine(opts).done).finishReason).toBe('stop')
    expect(restored).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ type: 'compaction', summary: 'updated', fromHook: true })]))
    const body = String(fetchMock.mock.calls[0][1]?.body)
    expect(body).toContain('updated')
    expect(body).toContain('keep')
    expect(body).not.toContain('discarded')
  })

  it('shares one SDK session and provider lifecycle across automatic compaction and chat', async () => {
    const { opts } = options()
    const seen: string[] = []
    opts.messages = [{ timestamp: 0, role: 'user', content: 'earlier request' }, { timestamp: 0, role: 'user', content: 'hello '.repeat(400) }]
    opts.piSession = { id: 'auto', history: [] }
    opts.piExtensions = [pi => {
      pi.on('session_start', () => { seen.push('start') })
      pi.on('session_before_compact', () => { seen.push('before') })
      pi.on('before_provider_headers', () => { seen.push('headers') })
      pi.on('after_provider_response', () => { seen.push('response') })
      pi.on('session_compact', () => { seen.push('compact') })
      pi.on('session_shutdown', () => { seen.push('shutdown') })
    }]
    opts.onStepBoundary = async ({ messages }) => {
      const result = await compactContext({ piModel: opts.piModel, piWindow: 2000, piSession: opts.piSession,
        piExtensions: opts.piExtensions, messages, onDelta: vi.fn() })
      if (!result) throw new Error('missing summary')
      return { messages: [compactionSummaryMessage(result.text), ...result.kept] }
    }
    fetchMock.mockResolvedValueOnce(completion(false)).mockResolvedValueOnce(completion(false))
    expect((await runPiEngine(opts).done).finishReason).toBe('stop')
    expect(seen).toEqual(['start', 'before', 'headers', 'response', 'compact', 'headers', 'response', 'shutdown'])
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const body = String(fetchMock.mock.calls[1][1]?.body)
    expect(body).not.toContain('earlier request')
    expect(body).toContain('answer')
  })

  it('keeps a split turn request and binds the cut to a completed tool', async () => {
    const { opts } = options()
    fetchMock.mockResolvedValueOnce(completion(false))
    const result = await compactContext({ piModel: opts.piModel, piWindow: 1000,
      messages: [{ timestamp: 0, role: 'user', content: 'request' },
        { ...historyAssistant([]), role: 'assistant', content: [{ type: 'toolCall', id: 't', name: 'inspect', arguments: {} }] },
        {role:'toolResult',timestamp:0,toolCallId:'t',toolName:'inspect',isError:false,content:[{type:'text',text:'x'.repeat(5000)}]},
        { ...historyAssistant([]), role: 'assistant', content: [{type:'text',text:'kept response'}] }], userMessageIds: ['u'], onDelta: vi.fn() })
    expect(result).toMatchObject({ retainedFrom: 'u', compactedThrough: 't', kept: [{ content: [{ type: 'text', text: 'kept response' }] }] })
    expect(result?.text).toContain('Turn Context')
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('streams a split-turn prefix summary delta by delta instead of flushing it at the end', async () => {
    const { opts } = options()
    fetchMock.mockResolvedValueOnce(streamText(['Turn ', 'summary']))
    const onDelta = vi.fn()
    const result = await compactContext({ piModel: opts.piModel, piWindow: 1000,
      messages: [{ timestamp: 0, role: 'user', content: 'request' },
        { ...historyAssistant([]), role: 'assistant', content: [{ type: 'toolCall', id: 't', name: 'inspect', arguments: {} }] },
        {role:'toolResult',timestamp:0,toolCallId:'t',toolName:'inspect',isError:false,content:[{type:'text',text:'x'.repeat(5000)}]},
        { ...historyAssistant([]), role: 'assistant', content: [{type:'text',text:'kept response'}] }], userMessageIds: ['u'], onDelta })
    expect(result?.text).toBe('No prior history.\n\n---\n\n**Turn Context (split turn):**\n\nTurn summary')
    expect(onDelta.mock.calls.map(call => call[0])).toEqual([
      'No prior history.\n\n---\n\n**Turn Context (split turn):**\n\n', 'Turn ', 'summary'
    ])
  })

  it('streams both history and turn-prefix summaries in a split turn', async () => {
    const { opts } = options()
    fetchMock.mockResolvedValueOnce(streamText(['History ', 'summary']))
      .mockResolvedValueOnce(streamText(['Prefix ', 'summary']))
    const onDelta = vi.fn()
    const result = await compactContext({ piModel: opts.piModel, piWindow: 1000,
      messages: [
        { timestamp: 0, role: 'user', content: 'old request' },
        { ...historyAssistant([]), role: 'assistant', content: [{ type: 'text', text: 'old answer' }] },
        { timestamp: 0, role: 'user', content: 'current request' },
        { ...historyAssistant([]), role: 'assistant', content: [{ type: 'toolCall', id: 't', name: 'inspect', arguments: {} }] },
        { role: 'toolResult', timestamp: 0, toolCallId: 't', toolName: 'inspect', isError: false,
          content: [{ type: 'text', text: 'x'.repeat(4000) }] },
        { ...historyAssistant([]), role: 'assistant', content: [{ type: 'text', text: 'kept response' }] }
      ],
      userMessageIds: ['old', 'current'], onDelta })
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(onDelta.mock.calls.map(call => call[0])).toEqual([
      'History ', 'summary', '\n\n---\n\n**Turn Context (split turn):**\n\n', 'Prefix ', 'summary'
    ])
    expect(result?.text).toBe('History summary\n\n---\n\n**Turn Context (split turn):**\n\nPrefix summary')
  })

  it('refuses a mismatched tool result before summary generation', async () => {
    const { opts } = options()
    const failed = vi.fn()
    const result = await compactContext({ piModel: opts.piModel, piWindow: 128,
      piExtensions: [pi => { pi.on('session_compact_failed', () => { failed() }) }],
      messages: [{ timestamp: 0, role: 'user', content: 'old' },
        { ...historyAssistant([]), role: 'assistant', content: [{ type: 'toolCall', id: 't', name: 'inspect', arguments: {} }] },
        {role:'toolResult',timestamp:0,toolCallId:'t',toolName:'unexpected',isError:false,content:[{type:'text',text:'ok'}]},
        { timestamp: 0, role: 'user', content: 'keep '.repeat(200) }], onDelta: vi.fn() })
    expect(result).toBeUndefined()
    expect(failed).toHaveBeenCalledOnce()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not accept an extension cut that would discard the retained request', async () => {
    const { opts } = options()
    const failed = vi.fn()
    const result = await compactContext({ piModel: opts.piModel, piWindow: 10000,
      piExtensions: [pi => {
        pi.on('session_before_compact', () => ({ compaction: { summary: 'bad', firstKeptEntryId: 'unknown', tokensBefore: 1 } }))
        pi.on('session_compact_failed', e => { failed(e.fromExtension) })
      }], messages: [{ timestamp: 0, role: 'user', content: 'old' }, { timestamp: 0, role: 'user', content: 'keep '.repeat(2500) }], onDelta: vi.fn() })
    expect(result).toBeUndefined()
    expect(failed).toHaveBeenCalledExactlyOnceWith(true)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('streams Pi summaries through the configured gateway without sending the retained tail', async () => {
    fetchMock.mockResolvedValueOnce(completion(false))
    const { opts } = options()
    const onDelta = vi.fn()
    const result = await compactContext({ piModel: opts.piModel, piWindow: 10000,
      messages: [{ timestamp: 0, role: 'user', content: 'old task' }, { timestamp: 0, role: 'user', content: 'new task '.repeat(1500) }],
      userMessageIds: ['a', 'b'], maxOutputTokens: 512, onDelta })
    expect(result).toMatchObject({ text: 'answer', retainedFrom: 'b', kept: [{ timestamp: 0, role: 'user', content: 'new task '.repeat(1500) }] })
    expect(onDelta).toHaveBeenCalledWith('answer', expect.any(Number))
    expect(fetchMock).toHaveBeenCalledOnce()
    const body = String(fetchMock.mock.calls[0][1]?.body)
    expect(body).toContain('old task')
    expect(body).not.toContain('new task')
    expect(body).toContain('512')
  })

  it('projects the latest host checkpoint through context once without changing stored history', async () => {
    const { opts } = options()
    fetchMock.mockResolvedValueOnce(completion(false))
    const seen = vi.fn()
    opts.onStepBoundary = () => ({ messages: [{ timestamp: 0, role: 'user', content: 'updated history' }] })
    opts.piExtensions = [pi => {
      pi.on('context_with_system', ({ messages }) => {
        const first = messages[0]
        if (first?.role === 'system') first.content = 'context system'
        return { messages }
      })
      pi.on('context', event => {
        seen(event.messages)
        return { messages: [{ role: 'user', content: 'request only', timestamp: 1 }] }
      })
    }]
    const result = await runPiEngine(opts).done
    expect(result.finishReason).toBe('stop')
    expect(seen).toHaveBeenCalledExactlyOnceWith([expect.objectContaining({ content: 'updated history' })])
    const body = String(fetchMock.mock.calls[0][1]?.body)
    expect(body).toContain('context system')
    expect(body).toContain('request only')
    expect(body).not.toContain('updated history')
    expect(result.contextMeasurement?.messages[0].content).toBe('updated history')
  })

  it('passes provider hooks the real payload and status, once per native request', async () => {
    fetchMock.mockResolvedValueOnce(completion(false))
    const { opts } = options()
    const status = vi.fn()
    opts.piExtensions = [pi => {
      pi.on('before_provider_request', ({ payload }) => ({ ...payload as object, temperature: 0.35 }))
      pi.on('after_provider_response', event => { status(event.status) })
    }]
    expect((await runPiEngine(opts).done).finishReason).toBe('stop')
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).temperature).toBe(0.35)
    expect(status).toHaveBeenCalledExactlyOnceWith(200)
  })

  it('does not commit a truncated Pi summary or retry on a second transport', async () => {
    fetchMock.mockResolvedValueOnce(completion(false, 'length'))
    const { opts } = options()
    const onDelta = vi.fn()
    const result = await compactContext({ piModel: opts.piModel, piWindow: 1000,
      messages: [{ timestamp: 0, role: 'user', content: 'old' }, { timestamp: 0, role: 'user', content: 'current '.repeat(200) }], onDelta })
    expect(onDelta).toHaveBeenCalled()
    expect(result).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('does not replay a provider rejection on another transport', async () => {
    fetchMock.mockResolvedValue(new Response('{"error":{"message":"bad request"}}', { status: 400 }))
    const { opts, execute } = options()
    const result = await runPiEngine(opts).done
    expect(result.finishReason).toBe('error')
    expect(String(result.error)).toContain('bad request')
    expect(fetchMock).toHaveBeenCalledOnce()
    expect(execute).not.toHaveBeenCalled()
  })

  it('folds extension boundary compaction back into Fizz history and lets extensions call the configured model', async () => {
    const { opts } = options()
    opts.piModel = { ...opts.piModel!, name: 'xingchi' }
    opts.piSession = { id: 'compact-plugin', history: [] }
    opts.userMessageIds = ['u1']
    fetchMock
      .mockResolvedValueOnce(completion(true))
      .mockResolvedValueOnce(completion(false))
      .mockResolvedValueOnce(completion(false))
    let provider = ''
    opts.piExtensions = [pi => {
      pi.on('turn_end', async (event, ctx) => {
        if (event.type !== 'turn_end' || !event.toolResults.length) return
        provider = ctx.model?.provider ?? ''
        const user = ctx.sessionManager.getBranch().find(e => e.type === 'message' && e.message.role === 'user')
        if (!user) return
        const response = await ctx.modelRegistry.complete(ctx.model!, {
          systemPrompt: 'summarize',
          messages: [{ role: 'user', content: [{ type: 'text', text: 'summarize history' }], timestamp: Date.now() }]
        }, { signal: ctx.signal, cacheRetention: 'none', maxTokens: 100 })
        const summary = response.content.find(p => p.type === 'text')?.text ?? ''
        return { entries: [{ type: 'compaction' as const, summary, firstKeptEntryId: user.id }] }
      })
    }]
    const engine = runPiEngine(opts)
    const events = []
    for await (const event of engine.events) events.push(event)
    const result = await engine.done
    expect(result.finishReason).toBe('stop')
    expect(provider).toBe('xingchi')
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const summaryRequest = new Request(fetchMock.mock.calls[1][0], fetchMock.mock.calls[1][1])
    expect(summaryRequest.headers.get('authorization')).toBe('Bearer test-only')
    expect(String(fetchMock.mock.calls[2][1]?.body)).toContain('answer')
    expect(events).toContainEqual(expect.objectContaining({ type: 'compaction-end', retainedFrom: 'u1' }))
    expect((Object.values(opts.piSession.pending!).find(h => h.compaction)!.compaction as { summary: string }).summary).toBe('answer')
  })

  it('keeps seeded entries and the current user aligned after two compactions in one run', async () => {
    const { opts } = options()
    const history: AgentChatMessage[] = [
      { id: 'u1', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'old request' }] },
      { id: 'a1', role: 'assistant', createdAt: 2, parts: [{ type: 'text', text: 'old answer' }] },
      { id: 'u2', role: 'user', createdAt: 3, parts: [{ type: 'text', text: 'middle request' }] },
      { id: 'a2', role: 'assistant', createdAt: 4, parts: [{ type: 'text', text: 'middle answer' }] },
      { id: 'u3', role: 'user', createdAt: 5, parts: [{ type: 'text', text: 'latest request' }] }
    ]
    const groups = await toModelMessageGroups(history)
    opts.messages = groups.flat()
    opts.userMessageIds = modelUserMessageIds(history, groups)
    opts.piSession = { id: 'repeated-compaction', history }
    opts.maxSteps = 3
    opts.onStepBoundary = ({ stepNumber }) => stepNumber >= 2 ? { toolChoice: 'none' } : undefined
    let compactions = 0
    opts.piExtensions = [pi => {
      pi.on('turn_end', (event, ctx) => {
        if (event.type !== 'turn_end' || !event.toolResults.length) return
        const users = ctx.sessionManager.getBranch().filter(e => e.type === 'message' && e.message.role === 'user')
        const kept = users[++compactions === 1 ? 1 : 2]!
        return { entries: [{ type: 'compaction' as const, summary: `summary-${compactions}`, firstKeptEntryId: kept.id }] }
      })
    }]
    fetchMock.mockResolvedValueOnce(completionToolCalls([{ index: 0, id: 'first', type: 'function', function: { name: 'inspect', arguments: '{}' } }]))
      .mockResolvedValueOnce(completionToolCalls([{ index: 0, id: 'second', type: 'function', function: { name: 'inspect', arguments: '{}' } }]))
      .mockResolvedValueOnce(completion(false))
    const engine = runPiEngine(opts)
    const events: AgentStreamEvent[] = []
    for await (const event of engine.events) events.push(event)
    expect((await engine.done).error).toBeUndefined()
    expect(events.filter(e => e.type === 'compaction-end').map(e => e.retainedFrom)).toEqual(['u2', 'u3'])
    const body = String(fetchMock.mock.calls[2][1]?.body)
    expect(body).toContain('latest request')
    expect(body).not.toContain('middle request')
    expect(body).toContain('summary-2')
  })

  it('preserves a retained native tool step and its round anchor across repeated compactions', async () => {
    const { opts } = options()
    opts.piSession = { id: 'repeated-step-compaction', history: [] }
    opts.userMessageIds = ['u1']
    opts.maxSteps = 4
    let toolTurns = 0
    const contexts: typeof opts.messages[] = []
    opts.onStepBoundary = ({ messages, stepNumber }) => {
      contexts.push(messages)
      return stepNumber >= 3 ? { toolChoice: 'none' } : undefined
    }
    opts.piExtensions = [pi => {
      pi.on('turn_end', (event, ctx) => {
        if (event.type !== 'turn_end' || !event.toolResults.length) return
        if (++toolTurns < 2) return
        const kept = ctx.sessionManager.getBranch().filter(e => e.type === 'message' && e.message.role === 'assistant')[1]!
        return { entries: [{ type: 'compaction' as const, summary: `step-summary-${toolTurns}`, firstKeptEntryId: kept.id }] }
      })
    }]
    fetchMock.mockResolvedValueOnce(completionToolCalls([{ index: 0, id: 'first', type: 'function', function: { name: 'inspect', arguments: '{}' } }]))
      .mockResolvedValueOnce(completionToolCalls([{ index: 0, id: 'second', type: 'function', function: { name: 'inspect', arguments: '{}' } }]))
      .mockResolvedValueOnce(completionToolCalls([{ index: 0, id: 'third', type: 'function', function: { name: 'inspect', arguments: '{}' } }]))
      .mockResolvedValueOnce(completion(false))
    const engine = runPiEngine(opts)
    const events: AgentStreamEvent[] = []
    for await (const event of engine.events) events.push(event)
    expect((await engine.done).error).toBeUndefined()
    expect(events.filter(e => e.type === 'compaction-end').map(e => e.retainedFrom)).toEqual(['u1', 'u1'])
    expect(events.filter(e => e.type === 'compaction-end').map(e => e.compactedThrough)).toEqual(['first', 'first'])
    expect(contexts[3].some(m => m.role === 'assistant' && m.content.some(p => p.type === 'toolCall' && p.id === 'second'))).toBe(true)
    expect(contexts[3].some(m => m.role === 'toolResult' && m.toolCallId === 'first')).toBe(false)
  })

  it('continues after a turn-limit error through an extension boundary compaction', async () => {
    const { opts } = options()
    opts.piModel = { ...opts.piModel!, name: 'xingchi' }
    opts.piSession = { id: 'recover-plugin', history: [] }
    opts.userMessageIds = ['u1']
    fetchMock
      .mockResolvedValueOnce(new Response('{"code":"session_turn_limit_exceeded","message":"limit"}', { status: 400 }))
      .mockResolvedValueOnce(completion(false))
    opts.piExtensions = [pi => {
      pi.on('agent_before_settle', (event, ctx) => {
        if (event.type !== 'agent_before_settle' || event.outcome !== 'error') return
        const branch = ctx.sessionManager.getBranch()
        const user = branch.find(e => e.type === 'message' && e.message.role === 'user')
        const failed = branch.findLast(e => e.type === 'message' && e.message.role === 'assistant' && e.message.stopReason === 'error')
        if (!user || !failed) return
        return { continue: true, entries: [
          { type: 'context_edit' as const, targetId: failed.id, replacement: null },
          { type: 'compaction' as const, summary: 'RECOVERED', firstKeptEntryId: user.id }
        ] }
      })
    }]
    const engine = runPiEngine(opts)
    const events = []
    for await (const event of engine.events) events.push(event)
    const result = await engine.done
    expect(result.finishReason).toBe('stop')
    expect(result.error).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(String(fetchMock.mock.calls[1][1]?.body)).toContain('RECOVERED')
    expect(events).toContainEqual(expect.objectContaining({ type: 'compaction-end', retainedFrom: 'u1' }))
    expect(events.some(e => e.type === 'error')).toBe(false)
  })

  it('maps an extension compaction anchor on an ACP domain entry back to Fizz history', async () => {
    const { opts } = options()
    const history: AgentChatMessage[] = [
      { id: 'u-acp', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'acp request' }] },
      { id: 'a-acp', role: 'assistant', createdAt: 2, agentTarget: { backend: 'acp' },
        parts: [{ type: 'text', text: 'acp answer' }] },
      { id: 'u-next', role: 'user', createdAt: 3, parts: [{ type: 'text', text: 'next' }] }
    ]
    opts.piSession = { id: 'acp-anchor', assistantMessageId: 'a-new', history }
    const groups = await toModelMessageGroups(history)
    opts.messages = groups.flat()
    opts.userMessageIds = modelUserMessageIds(history, groups)
    opts.piExtensions = [pi => {
      pi.on('turn_end', (event, ctx) => {
        if (event.type !== 'turn_end') return
        const user = ctx.sessionManager.getBranch().find(entry => entry.type === 'message' && entry.message.role === 'user')
        if (!user) return
        return { entries: [{ type: 'compaction' as const, summary: 'domain anchor', firstKeptEntryId: user.id }] }
      })
    }]
    const events: AgentStreamEvent[] = []
    fetchMock.mockResolvedValueOnce(completion(false))
    const engine = runPiEngine(opts)
    for await (const event of engine.events) events.push(event)
    expect((await engine.done).error).toBeUndefined()
    expect(events).toContainEqual(expect.objectContaining({ type: 'compaction-end', retainedFrom: 'u-acp' }))
    expect((opts.piSession.pending!['a-new']!.compaction as { summary: string }).summary).toBe('domain anchor')
  })

  it('rebuilds a mixed ACP and native timeline into the Pi branch so auto-compaction sees external turns', async () => {
    const { runAgent } = await import('./agent')
    const nativeHistory: NativeHistory = {
      session: 's', custom: [],
      messages: [{
        id: 'native-1',
        message: {
          role: 'assistant', timestamp: 3, api: 'openai-completions', provider: 'p', model: 'custom-model',
          stopReason: 'stop',
          usage: { input: 85000, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 85001,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          content: [{ type: 'text', text: 'answer ' + 'x'.repeat(80000) }]
        }
      }]
    }
    const history: AgentChatMessage[] = [
      { id: 'u-acp', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'acp earlier request' }] },
      { id: 'a-acp', role: 'assistant', createdAt: 2, agentTarget: { backend: 'acp' },
        parts: [{ type: 'text', text: 'ACP unique external answer' }] },
      { id: 'a-native', role: 'assistant', createdAt: 3, [NATIVE_HISTORY]: nativeHistory,
        parts: [{ type: 'text', text: 'native answer' }] },
      { id: 'u-next', role: 'user', createdAt: 4, parts: [{ type: 'text', text: 'continue' }] }
    ]
    // 旧会话的扁平快照只含原生条目；ACP 轮次只在时间线领域消息里。
    const attached = withNativeSession(history, buildNativeSession(history))
    const branchEntries: Array<{ type: string; id?: string; message?: unknown }> = []
    const summarized: string[] = []
    const events: AgentStreamEvent[] = []
    fetchMock.mockResolvedValueOnce(completion(false)).mockResolvedValueOnce(completion(false))
    await runAgent({
      scope: { kind: 'global', id: 'w1', name: 'W' }, model: options().opts.piModel!,
      skills: [], assemble: () => ({ instructions: 'SYS' }), maxRetries: 0, onEvent: e => events.push(e),
      contextWindow: 100000,
      history: attached,
      piExtensions: [pi => {
        pi.on('session_start', (_, ctx) => { branchEntries.push(...ctx.sessionManager.getBranch()) })
        pi.on('session_before_compact', e => {
          summarized.push(JSON.stringify(e.preparation.messagesToSummarize))
          summarized.push(JSON.stringify(e.preparation.turnPrefixMessages))
        })
      }]
    })
    const messages = branchEntries.filter(entry => entry.type === 'message').map(entry => entry.message)
    expect(JSON.stringify(messages)).toContain('ACP unique external answer')
    expect(JSON.stringify(messages)).toContain('acp earlier request')
    expect(branchEntries).toContainEqual(expect.objectContaining({ type: 'message', id: 'native-1' }))
    expect(summarized.join('')).toContain('ACP unique external answer')
    expect(String(fetchMock.mock.calls[0]?.[1]?.body)).toContain('ACP unique external answer')
    expect(events).toContainEqual(expect.objectContaining({ type: 'compaction-end' }))
  })
})

describe('Pi OAuth transport', () => {
  it('uses the builtin provider catalog and resolves the OAuth token from the credential store', async () => {
    const { InMemoryCredentialStore } = await import('@earendil-works/pi-ai')
    const { ModelRuntime } = await import('@earendil-works/pi-coding-agent')
    const catalogRuntime = await ModelRuntime.create({
      credentials: new InMemoryCredentialStore(), modelsPath: null,
      refreshOnCreate: false, allowModelNetwork: false
    })
    const catalogModel = catalogRuntime.getModelsOfType('chat', 'openrouter')
      .find((model) => model.api === 'openai-completions')
    expect(catalogModel).toBeDefined()
    const credential = {
      type: 'oauth' as const, access: 'oauth-access-token', refresh: '', expires: Date.now() + 3_600_000
    }
    const { opts } = options()
    opts.piModel = {
      id: 'oauth-cfg', name: 'OAuth Gateway', kind: 'openai-compatible',
      authMode: 'oauth', oauthProvider: 'openrouter',
      model: catalogModel!.id, models: [{ id: catalogModel!.id }],
      createdAt: 0, updatedAt: 0,
      oauthStore: {
        read: async (providerId: string) => (providerId === 'openrouter' ? credential : undefined),
        modify: async (_providerId: string, update: (current: unknown) => Promise<unknown>) =>
          (await update(credential)) as typeof credential,
        delete: async () => {},
        list: async () => [{ providerId: 'openrouter', type: 'oauth' as const }]
      }
    } as unknown as AiModelConfig
    fetchMock.mockResolvedValueOnce(completion(false))
    const result = await runPiEngine(opts).done
    expect(result.error).toBeUndefined()
    expect(fetchMock).toHaveBeenCalledOnce()
    const [input, init] = fetchMock.mock.calls[0]
    const request = new Request(input, init)
    expect(new URL(request.url).origin).toBe('https://openrouter.ai')
    expect(request.headers.get('authorization')).toBe('Bearer oauth-access-token')
  })
})
