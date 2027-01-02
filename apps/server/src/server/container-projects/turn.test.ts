/** 防回归：容器轮次必须带会话窗口、转发轮中修改，并补齐准备 / 起跑请求在途时的最新值。全程 mock。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import { CONTAINER_PROTOCOL_VERSION } from '@fizz/workspace/container-types'

const mock = vi.hoisted(() => ({
  ready: vi.fn(), fetch: vi.fn(), createRun: vi.fn(), finishRun: vi.fn(),
  descriptors: [] as Array<{ id: string; enabled: boolean }>,
  conversation: { id: 'conv', workspaceId: 'ws', backend: 'builtin', configId: 'cfg', modelId: 'model', contextWindow: 48_000, messages: [] },
  model: { id: 'cfg', name: 'Model', kind: 'openai-compatible', model: 'model', models: [{ id: 'model', contextWindow: 100_000 }] } as AiModelConfig,
  subagentSettings: { enabled: [] } as { enabled: string[] },
}))
vi.mock('@fizz/agent', () => ({ buildAgentSystemPrompt: () => 'prompt', defaultContextWindowFromEnv: () => 200_000 }))
vi.mock('../state', () => ({
  domain: {
    getConversation: () => mock.conversation,
    getWorkspace: () => ({ id: 'ws', name: 'Workspace', path: '/workspace', container: { image: 'node' } }),
    resolveModelConfig: () => mock.model,
    getSubagentSettings: () => mock.subagentSettings,
    getHistoryMcp: () => ({ builtin: false, acp: false }),
    getPrefs: () => ({ 'fizz.web.subagentIdleTimeout': 120, 'fizz.web.subagentMaxRetries': '2' }),
    markConversationUnseen: vi.fn(),
    mutateConversationQueue: vi.fn(),
  }, emitServerEvent: vi.fn(), markDirty: vi.fn(),
}))
vi.mock('../chat-run', () => ({ createRun: mock.createRun, emit: vi.fn(), finishRun: mock.finishRun }))
vi.mock('../chat-turn', () => ({
  beginTurnUserMessage: () => ({ userMessage: { id: 'user', role: 'user', parts: [] }, conversationTitle: 'Title' }),
  historyForTurn: () => [], persistAssistantMessage: vi.fn(),
  drainSteerInbox: async () => {}, pumpConversationQueue: async () => {},
}))
vi.mock('../confirm-gate', () => ({ DEFAULT_CONFIRM_TIMEOUT_MS: 100, createConfirmGate: () => ({ releaseAll: vi.fn(), requestConfirm: vi.fn() }) }))
vi.mock('../followup-gate', () => ({ createFollowupGate: () => ({ releaseAll: vi.fn(), requestFollowup: vi.fn() }) }))
vi.mock('../conversation-title', () => ({ scheduleConversationTitle: vi.fn() }))
vi.mock('../plugin-roots', () => ({
  discoverServerPlugins: async () => mock.descriptors,
  containerPluginSettings: () => ({})
}))
vi.mock('./prompt', () => ({ renderContainerPluginPrompt: async () => '' }))
vi.mock('./lifecycle', () => ({ ensureContainerAgentReady: mock.ready }))
vi.mock('./skills', () => ({ containerSkillList: async () => [] }))
vi.mock('./attachments', () => ({ inlineAttachments: async (messages: unknown) => messages }))

import { startContainerTurn } from './turn'

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

beforeEach(() => {
  vi.clearAllMocks()
  mock.descriptors = []
  mock.subagentSettings = { enabled: [] }
  vi.stubGlobal('fetch', mock.fetch)
  mock.ready.mockResolvedValue({ port: 8080, health: { protocolVersion: CONTAINER_PROTOCOL_VERSION }, skillMounts: [] })
  mock.createRun.mockImplementation((input) => ({
    ...input, requestId: 'run-1', controller: new AbortController(), commandStops: new Map(), commandDetaches: new Map(), steerInbox: [],
  }))
  mock.finishRun.mockImplementation((run) => { run.finishedAt = 1 })
})

afterEach(() => vi.unstubAllGlobals())

describe('容器上下文窗口', () => {
  // 防回归：时间感知在容器里必须跟随设置页插件开关，不能另起一份真源。
  it('把已启用插件 id 列表 enabledPlugins 传入容器请求体', async () => {
    for (const enabled of [true, false]) {
      mock.descriptors = [{ id: 'time-awareness', enabled }]
      mock.fetch.mockImplementation(async () => new Response('data: {"type":"done","result":{"finishReason":"done"}}\n\n'))
      const finished = deferred<void>()
      mock.finishRun.mockImplementation(() => finished.resolve())
      const result = await startContainerTurn({ conversationId: 'conv', text: 'hi' })
      if (!result.ok) throw new Error(result.message)
      await finished.promise
      const request = mock.fetch.mock.calls.at(-1)!
      expect(JSON.parse(String(request[1].body))).toMatchObject({ enabledPlugins: enabled ? ['time-awareness'] : [], historyMcp: false, evidenceHistory: [] })
    }
  })

  it('起跑沿用会话覆盖，准备期间的修改进入请求体，开流后串行转发并清理', async () => {
    const ready = deferred<{ port: number; health: { protocolVersion: number }; skillMounts: [] }>()
    mock.ready.mockReturnValueOnce(ready.promise)
    const opened = deferred<void>()
    const settled = deferred<void>()
    const firstWrite = deferred<Response>()
    const writing = deferred<void>()
    let controller!: ReadableStreamDefaultController<Uint8Array>
    mock.fetch.mockImplementation(async (url: string, init: RequestInit) => {
      if (url.endsWith('/runs')) {
        return new Response(new ReadableStream({ start(c) { controller = c; opened.resolve() } }))
      }
      if (JSON.parse(String(init.body)).contextWindow === 24_000) {
        writing.resolve()
        return firstWrite.promise
      }
      return Response.json({ updated: true })
    })
    mock.finishRun.mockImplementation(() => settled.resolve())
    const result = await startContainerTurn({ conversationId: 'conv', text: 'hi' })
    if (!result.ok) throw new Error(result.message)
    const run = result.run
    expect(run.contextWindow).toBe(48_000)
    expect(run.contextWindowMax).toBe(100_000)
    run.contextWindow = 40_000
    ready.resolve({ port: 8080, health: { protocolVersion: CONTAINER_PROTOCOL_VERSION }, skillMounts: [] })
    await opened.promise
    // /runs 响应头还没被 pump 消费时再次修改，必须补发，不能丢在 body 快照里。
    run.contextWindow = 32_000
    await vi.waitFor(() => expect(run.updateContextWindow).toBeTypeOf('function'))
    const sentBody = JSON.parse(mock.fetch.mock.calls[0]![1].body)
    expect(sentBody).toMatchObject({ contextWindow: 40_000, contextWindowMax: 100_000 })
    const first = run.updateContextWindow!(24_000)
    await writing.promise
    const second = run.updateContextWindow!(16_000)
    expect(mock.fetch).toHaveBeenCalledTimes(3) // /runs + 起跑补发 + 尚未完成的第一次更新
    firstWrite.resolve(Response.json({ updated: true }))
    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(mock.fetch.mock.calls.slice(1).map(([url, init]) => [url, JSON.parse(init.body).contextWindow])).toEqual([
      ['http://127.0.0.1:8080/runs/run-1/context-window', 32_000],
      ['http://127.0.0.1:8080/runs/run-1/context-window', 24_000],
      ['http://127.0.0.1:8080/runs/run-1/context-window', 16_000],
    ])
    controller.enqueue(new TextEncoder().encode('data: {"type":"done","result":{"finishReason":"done"}}\n\n'))
    controller.close()
    await settled.promise
    expect(run.updateContextWindow).toBeUndefined()
  })

  it('本次请求覆盖优先于会话覆盖', async () => {
    mock.fetch.mockResolvedValue(new Response('data: {"type":"done","result":{"finishReason":"done"}}\n\n'))
    const finished = deferred<void>()
    mock.finishRun.mockImplementation(() => finished.resolve())
    const result = await startContainerTurn({ conversationId: 'conv', text: 'hi', contextWindow: 200_000 })
    if (!result.ok) throw new Error(result.message)
    expect(result.run.contextWindow).toBe(100_000)
    await finished.promise
  })
})

describe('容器子智能体重试次数', () => {
  it('跟随请求覆盖，未提供时回落服务端偏好', async () => {
    mock.subagentSettings = { enabled: ['explorer'] }
    mock.fetch.mockImplementation(async () => new Response('data: {"type":"done","result":{"finishReason":"done"}}\n\n'))
    const finished = deferred<void>()
    mock.finishRun.mockImplementation(() => finished.resolve())

    const first = await startContainerTurn({ conversationId: 'conv', text: 'hi', subagentMaxRetries: 7 })
    if (!first.ok) throw new Error(first.message)
    await finished.promise
    expect(JSON.parse(String(mock.fetch.mock.calls.at(-1)![1].body)).subagents).toMatchObject({ maxRetries: 7 })

    const secondDone = deferred<void>()
    mock.finishRun.mockImplementation(() => secondDone.resolve())
    const second = await startContainerTurn({ conversationId: 'conv', text: 'hi' })
    if (!second.ok) throw new Error(second.message)
    await secondDone.promise
    expect(JSON.parse(String(mock.fetch.mock.calls.at(-1)![1].body)).subagents).toMatchObject({ maxRetries: 2 })
  })
})
