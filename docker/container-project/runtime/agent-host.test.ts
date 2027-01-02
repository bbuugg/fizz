// 防止容器入口遗漏 runAgent 接口迁移，或丢失宿主提示词、工具白名单与交互通道。
import { decodeConversationHistory, encodeConversationHistory, NATIVE_HISTORY, type NativeHistory } from '@fizz/workspace/native-history'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RunAgentOptions, RunAgentResult } from '@fizz/agent'
import type { AgentToolOptions } from '@fizz/tools'
import { CONTAINER_AGENT_TOOL_KEYS, CONTAINER_PROTOCOL_VERSION } from '@fizz/workspace/container-types'
import { MIN_CONTEXT_WINDOW } from '@fizz/workspace/model-settings'

type Request = Readable & { method: string; url: string }
type Response = EventEmitter & {
  writeHead: ReturnType<typeof vi.fn>
  write: ReturnType<typeof vi.fn>
  end: ReturnType<typeof vi.fn>
}
type Handler = (req: Request, res: Response) => Promise<void>

const mocks = vi.hoisted(() => ({
  handler: undefined as Handler | undefined,
  listen: vi.fn(),
  runAgent: vi.fn<(options: RunAgentOptions) => Promise<RunAgentResult>>(),
  buildAgentTools: vi.fn<(root: string, options: AgentToolOptions) => Record<string, unknown>>(),
  buildWebFetchTool: vi.fn(),
  buildAskFollowupTool: vi.fn(),
  filterToolSet: vi.fn(),
  rawToolsPlugin: vi.fn(),
  agentEnhancementsPlugin: { name: 'agent-enhancements', apply: vi.fn() }
}))

vi.mock('node:http', () => ({
  createServer: (handler: Handler) => {
    mocks.handler = handler
    return { listen: mocks.listen }
  }
}))

vi.mock('./runtime.mjs', () => ({
  ...mocks,
  decodeConversationHistory,
  CONTAINER_AGENT_TOOL_KEYS,
  MIN_CONTEXT_WINDOW,
  resolveContextWindow: () => 200_000,
  defaultContextWindowFromEnv: () => 200_000
}))

function response(): Response {
  return Object.assign(new EventEmitter(), {
    writeHead: vi.fn(),
    write: vi.fn(),
    end: vi.fn()
  })
}

async function post(url: string, body: object, res = response()): Promise<Response> {
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    method: 'POST',
    url
  })
  await mocks.handler!(req, res)
  return res
}

const body = {
  protocolVersion: CONTAINER_PROTOCOL_VERSION,
  runId: 'run-1',
  contextWindow: 64_000,
  contextWindowMax: 100_000,
  systemPrompt: '宿主提供的完整系统提示词',
  permissionMode: 'confirm',
  history: encodeConversationHistory([]),
  skills: [{ path: '/workspace/.agents/skills/example/SKILL.md', name: 'example', description: '示例' }]
}

beforeEach(async () => {
  vi.resetAllMocks()
  vi.resetModules()
  mocks.runAgent.mockResolvedValue({ finishReason: 'done' })
  mocks.buildAgentTools.mockReturnValue(Object.fromEntries(
    [...CONTAINER_AGENT_TOOL_KEYS, 'outside_tool'].map((key) => [key, { execute: vi.fn() }])
  ))
  mocks.buildWebFetchTool.mockReturnValue({ web_fetch: { execute: vi.fn() } })
  mocks.buildAskFollowupTool.mockReturnValue({ ask: { execute: vi.fn() } })
  mocks.filterToolSet.mockImplementation((tools: Record<string, unknown>, keys: string[]) =>
    Object.fromEntries(keys.map((key) => [key, tools[key]]))
  )
  mocks.rawToolsPlugin.mockReturnValue({ name: 'container:tools', apply: vi.fn() })
  const entry = './agent-host.mjs'
  await import(entry)
})

describe('容器 Agent 装配', () => {
  /** 防回归：宿主与容器之间走私有原生历史，而不是把浏览器投影视作模型真源。 */
  it('原生消息经历史信封进入容器，并通过独立历史帧回传宿主', async () => {
    const native: NativeHistory = { session: 'conversation', messages: [
      { id: 'entry', message: { role: 'user', timestamp: 1, content: 'actual native input' } }
    ], custom: [] }
    const history = encodeConversationHistory([{ id: 'u', role: 'user', createdAt: 1,
      parts: [{ type: 'text', text: 'visible original' }], [NATIVE_HISTORY]: native }])
    mocks.runAgent.mockImplementation(async options => {
      expect(options.traceTarget).toEqual({ conversationId: 'conversation' })
      expect(options.assistantMessageId).toBe('assistant')
      expect(options.history[0]![NATIVE_HISTORY]).toEqual(native)
      options.onNativeHistory?.({})
      options.onNativeHistory?.({ u: native })
      return { finishReason: 'done' }
    })
    const res = await post('/runs', { ...body, history, conversationId: 'conversation', assistantMessageId: 'assistant' })
    expect(res.write.mock.calls.filter(([line]) => String(line).includes('"type":"history"'))).toHaveLength(1)
    const frame = String(res.write.mock.calls.find(([line]) => String(line).includes('"type":"history"'))?.[0])
    expect(frame).toContain('actual native input')
    expect(frame).not.toContain('"type":"event"')
  })

  it('旧历史形状在运行前拒绝，不作为空消息进入 Pi', async () => {
    const res = await post('/runs', { ...body, history: [] })
    expect(res.writeHead).toHaveBeenCalledWith(400, expect.any(Object))
    expect(res.end).toHaveBeenCalledWith(expect.stringContaining('不支持'))
    expect(mocks.runAgent).not.toHaveBeenCalled()
  })

  // 防回归：宿主会话覆盖值和运行中调整必须到容器 getter，不能只改宿主 run。
  it('采用宿主解析的窗口，并在运行中通过控制端点更新 getter', async () => {
    mocks.runAgent.mockImplementation(async (options) => {
      expect(options.getContextWindow?.()).toBe(64_000)
      const updated = await post('/runs/run-1/context-window', { contextWindow: 32_000 })
      expect(updated.end).toHaveBeenCalledWith(JSON.stringify({ updated: true }))
      expect(options.getContextWindow?.()).toBe(32_000)
      await post('/runs/run-1/context-window', { contextWindow: 200_000 })
      expect(options.getContextWindow?.()).toBe(100_000)
      await post('/runs/run-1/context-window', { contextWindow: 1 })
      expect(options.getContextWindow?.()).toBe(MIN_CONTEXT_WINDOW)
      const invalid = await post('/runs/run-1/context-window', { contextWindow: 'bad' })
      expect(invalid.writeHead).toHaveBeenCalledWith(400, expect.anything())
      expect(options.getContextWindow?.()).toBe(MIN_CONTEXT_WINDOW)
      return { finishReason: 'done' }
    })
    const res = await post('/runs', body)
    expect(res.write).toHaveBeenCalledWith(expect.stringContaining('"finishReason":"done"'))
    const ended = await post('/runs/run-1/context-window', { contextWindow: 32_000 })
    expect(ended.end).toHaveBeenCalledWith(JSON.stringify({ updated: false }))
  })

  /**
   * 这条防的是「容器里每一轮都起不来」的回归：`todowrite` 由插件（`plugins/todowrite`，
   * 容器入口显式挂载）提供，不在 `buildAgentTools` 的产物里；把它写进
   * `CONTAINER_AGENT_TOOL_KEYS` 会让 `filterToolSet` 在起跑那一刻抛
   * 「includeTools 里有不存在的工具：todowrite」。
   */
  it('白名单不含由引擎单独挂载的 todowrite', () => {
    expect(CONTAINER_AGENT_TOOL_KEYS).not.toContain('todowrite')
  })

  it('以 scope 和 assemble 调用运行时，保留宿主提示词且只挂白名单工具', async () => {
    const res = await post('/runs', body)
    const options = mocks.runAgent.mock.calls[0]![0]
    expect(options.scope).toMatchObject({
      kind: 'workspace',
      workspace: { id: body.runId, path: '/workspace' }
    })
    expect(options).not.toHaveProperty('setup')
    expect(options).not.toHaveProperty('workspace')
    if (options.scope.kind !== 'workspace') throw new Error('缺少工作区作用域')
    const assembly = await options.assemble!({ workspace: options.scope.workspace })
    expect(assembly.instructions).toBe(body.systemPrompt)
    expect(assembly.plugins).toEqual([
      { plugin: mocks.rawToolsPlugin.mock.results[0]!.value }
    ])
    const [name, tools, registration] = mocks.rawToolsPlugin.mock.calls[0]!
    expect(name).toBe('container:tools')
    expect(Object.keys(tools).sort()).toEqual([...CONTAINER_AGENT_TOOL_KEYS].sort())
    expect(registration).toMatchObject({ origin: 'builtin' })
    expect(res.write).toHaveBeenCalledWith(expect.stringContaining('"finishReason":"done"'))
  })

  // 防回归：宿主关闭插件后，容器不能因为自己没有加载器又默认挂回去。
  it('内联插件遵循宿主传入的 enabledPlugins 启停列表', async () => {
    await post('/runs', { ...body, enabledPlugins: ['agent-enhancements'] })
    const options = mocks.runAgent.mock.calls[0]![0]
    if (options.scope.kind !== 'workspace') throw new Error('缺少工作区作用域')
    const assembly = await options.assemble!({ workspace: options.scope.workspace })
    expect(assembly.plugins).toContainEqual({ plugin: mocks.agentEnhancementsPlugin })
  })

  it('把宿主传入的插件设置项（如 todowrite 提示词）作为 config 交给内联插件', async () => {
    await post('/runs', {
      ...body,
      enabledPlugins: ['agent-enhancements'],
      pluginConfigs: { 'agent-enhancements': { 'todowrite.planningPrompt': '自定义规划提示词' } }
    })
    const options = mocks.runAgent.mock.calls[0]![0]
    if (options.scope.kind !== 'workspace') throw new Error('缺少工作区作用域')
    const assembly = await options.assemble!({ workspace: options.scope.workspace })
    expect(assembly.plugins).toContainEqual({
      plugin: mocks.agentEnhancementsPlugin,
      config: { 'todowrite.planningPrompt': '自定义规划提示词' }
    })
  })

  it('把已启用的子智能体能力和当前用户图片接入 runAgent 装配', async () => {
    const imageUrl = 'data:image/png;base64,iVBORw0KGgo='
    const history = [{
      id: 'user-1',
      role: 'user',
      createdAt: 1,
      parts: [{ type: 'file', name: 'diagram.png', mediaType: 'image/png', url: imageUrl }]
    }]
    await post('/runs', {
      ...body,
      history: encodeConversationHistory(history as Parameters<typeof encodeConversationHistory>[0]),
      subagents: {
        ids: ['explorer', 'custom-check'],
        defs: [{ id: 'custom-check', name: '自定义核对', description: '检查实现', tools: ['read'] }],
        maxSteps: { explorer: 17 },
        maxRetries: 6,
        model: { model: 'fallback', models: [], apiKey: 'fallback-key' },
        perIdModels: { explorer: { model: 'fast', models: [], apiKey: 'fast-key' } }
      }
    })
    const options = mocks.runAgent.mock.calls[0]![0]
    if (options.scope.kind !== 'workspace') throw new Error('缺少工作区作用域')
    const assembly = await options.assemble!({ workspace: options.scope.workspace })

    expect(assembly.capabilities?.subagents).toMatchObject({
      ids: ['explorer', 'custom-check'],
      defs: [{ id: 'custom-check' }],
      maxSteps: { explorer: 17 },
      maxRetries: 6,
      model: { model: 'fallback' },
      perIdModels: { explorer: { model: 'fast' } },
      images: { attachments: [{ name: 'diagram.png', url: imageUrl, mediaType: 'image/png' }] }
    })
    const read = assembly.capabilities?.subagents?.images?.read
    expect(await read?.(imageUrl)).toMatchObject({
      mediaType: 'image/png',
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    })
    expect(options.commandStops).toBeInstanceOf(Map)
  })

  it('将子智能体生命周期事件原样写入 SSE 事件帧', async () => {
    const event = {
      type: 'subagent-start' as const,
      toolCallId: 'delegation-1',
      subagentId: 'explorer',
      task: '检查入口'
    }
    mocks.runAgent.mockImplementation(async (options) => {
      options.onEvent?.(event)
      return { finishReason: 'done' }
    })

    const res = await post('/runs', body)

    expect(res.write).toHaveBeenCalledWith(expect.stringContaining(JSON.stringify({ type: 'event', event })))
  })

  it('写操作仍交由宿主按实时权限档裁决，而不信任容器起跑时的 full 快照', async () => {
    const res = response()
    mocks.runAgent.mockImplementation(async () => {
      const [, options] = mocks.buildAgentTools.mock.calls[0]!
      expect(options.permissionMode).toBe('confirm')
      const permission = options.requestConfirm!({
        toolCallId: 'write-1',
        toolName: 'write',
        command: '写文件'
      })
      const frames = res.write.mock.calls
        .map(([chunk]) => String(chunk))
        .filter((chunk) => chunk.startsWith('data:'))
        .map((chunk) => JSON.parse(chunk.slice(5)))
      const request = frames.find((frame) => frame.type === 'confirm-request')
      await post('/runs/run-1/answer', { kind: 'confirm', id: request.confirm.id, approved: false })
      expect(await permission).toBe(false)
      return { finishReason: 'done' }
    })

    await post('/runs', { ...body, permissionMode: 'full' }, res)
  })

  it('保留技能、审批、追问和单条命令停止通道', async () => {
    const res = response()
    mocks.runAgent.mockImplementation(async (runOptions) => {
      const [root, options] = mocks.buildAgentTools.mock.calls[0]!
      expect(root).toBe('/workspace')
      expect(options.permissionMode).toBe('confirm')
      expect(options.getPermissionMode?.()).toBe('confirm')
      expect(options.skills).toEqual([{
        id: body.skills[0]!.path,
        name: 'example',
        description: '示例',
        dir: '/workspace/.agents/skills/example',
        file: body.skills[0]!.path
      }])
      const confirmation = options.requestConfirm!({ toolCallId: 'command-1', toolName: 'run_command', command: 'pwd' })
      const followup = mocks.buildAskFollowupTool.mock.calls[0]![0].ask({ question: '继续？' })
      const frames = res.write.mock.calls
        .map(([chunk]) => String(chunk))
        .filter((chunk) => chunk.startsWith('data:'))
        .map((chunk) => JSON.parse(chunk.slice(5)))
      const confirmFrame = frames.find((frame) => frame.type === 'confirm-request')
      const followupFrame = frames.find((frame) => frame.type === 'followup-request')
      await post('/runs/run-1/answer', { kind: 'confirm', id: confirmFrame.confirm.id, approved: true })
      await post('/runs/run-1/answer', { kind: 'followup', id: followupFrame.id, answer: '继续' })
      expect(await confirmation).toBe(true)
      expect(await followup).toBe('继续')
      const stop = vi.fn()
      options.onCommandStart!('command-1', stop)
      await post('/runs/run-1/command-stop', { toolCallId: 'command-1' })
      expect(stop).toHaveBeenCalledOnce()
      // 派活工具登记到同一张停止表，现有单任务停止路由也能命中。
      const stopDelegation = vi.fn()
      runOptions.commandStops?.set('delegation-1', stopDelegation)
      await post('/runs/run-1/command-stop', { toolCallId: 'delegation-1' })
      expect(stopDelegation).toHaveBeenCalledOnce()
      return { finishReason: 'done' }
    })
    await post('/runs', body, res)
    expect(res.write).toHaveBeenCalledWith(expect.stringContaining('"finishReason":"done"'))
  })

  it('整轮 abort 会中止传给 runAgent 的 signal 并正常发送 done', async () => {
    mocks.runAgent.mockImplementation((options) => new Promise((resolve) => {
      if (!options.signal) throw new Error('缺少中止信号')
      options.signal.addEventListener('abort', () => resolve({ finishReason: 'aborted' }), { once: true })
      queueMicrotask(() => { void post('/runs/run-1/abort', {}) })
    }))
    const res = await post('/runs', body)

    expect(res.write).toHaveBeenCalledWith(expect.stringContaining('"finishReason":"aborted"'))
    expect(res.end).toHaveBeenCalledOnce()
  })

  it('工具白名单校验失败时不启动模型并结束响应', async () => {
    mocks.filterToolSet.mockImplementation(() => { throw new Error('缺少白名单工具') })
    const res = await post('/runs', body)
    expect(mocks.runAgent).not.toHaveBeenCalled()
    expect(res.write).toHaveBeenCalledWith(expect.stringContaining('缺少白名单工具'))
    expect(res.end).toHaveBeenCalledOnce()
  })

  it('完整证据与请求历史分离', async () => {
    const evidenceHistory = [{ id: 'old', role: 'user', createdAt: 1, parts: [{ type: 'text', text: '原始验收条件' }] }]
    mocks.runAgent.mockImplementation(async (options) => {
      expect(options.history).toEqual([])
      expect(options.historyMcp).toBe(true)
      expect(options.evidenceHistory).toEqual(evidenceHistory)
      return { finishReason: 'done' }
    })
    const res = await post('/runs', { ...body, historyMcp: true, evidenceHistory })
    expect(res.write).toHaveBeenCalledWith(expect.stringContaining('"finishReason":"done"'))
  })
})
