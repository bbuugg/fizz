import { historyAssistant } from './model-messages'
/**
 * 子智能体派活的两份契约。
 *
 * ## 一、结论不能被「最后一步是工具调用」吃掉
 *
 * `result.text` 只含**最后一步**的文本（AI SDK 的原文注释：「The text that was generated
 * in the final step」）。子 agent 用满步数上限的那一刻，最后一步往往还是一次工具调用，
 * 于是 `result.text` 是空串 —— 从前这里直接判成 `empty`：前面十几步写下的分析全被丢掉，
 * 父上下文只收到一句「子智能体没有产出可用结论（可能在中间步骤就停了）」，
 * `subagent-end` 也报成 `empty`。
 *
 * 用户看到的「它经常自己停止」，大半是这一条：它并没停，是最后一次工具调用把结论挤掉了。
 *
 * 现在：逐步累积的正文兜底交回父上下文，并在前面标清楚「跑到步数上限才停」，父模型
 * 据此知道这是半成品（可以拆小重派），而不是当结论用。
 *
 * ## 二、派活**不阻塞**父轮
 *
 * `agent-<id>` 从前是「跑完整条子 run 才 return」，于是模型那句「同时我自己看看这个文件」
 * 只能排在子智能体后面：一步之内模型发完 tool-call 就把话轮交出去了，必须等这一步的工具
 * **全部** resolve 才能发下一次请求。现在拆成「立即返回 taskId」+「`task_wait` 领结论」，
 * 等的时机归模型自己定。下面的用例盯这个拆分的四个面：立刻返回 / 领得到 / 领不到要说清 /
 * 收尾要掐干净。
 */
import { describe, expect, it, vi } from 'vitest'
import { defineTool, type ToolParameters } from '@fizz/plugin'
import { validateToolArguments } from '@earendil-works/pi-ai'
import { z } from 'zod'
import { SUBAGENT_MAX_STEPS, SUBAGENT_META } from '@fizz/workspace/subagent-settings'
import type { AgentStreamEvent } from './types'
import type { AiModelConfig } from '@fizz/workspace/model-settings'
import type { SubagentDefinition, SubagentId } from '@fizz/workspace/subagent-settings'
import type { BackgroundTaskDetail, BackgroundTaskView, BackgroundTaskStatus } from './api-types'
import type { WorkspaceBackend } from '@fizz/workspace/workspace'
import {
  applyBuiltinOverride,
  buildDelegationTools,
  makeDelegationStats,
  resolveMaxSteps,
  SUBAGENT_SPECS
} from './subagents'
import type { AgentTaskBridge } from './task-bridge'

/**
 * 测试用模型流：子智能体用例只关心派活契约，这里用一个假模型流代替真实 Pi 网关，
 * 并把 AI SDK 风格的 fullStream 适配成引擎事件与结果。
 */
const modelStream = vi.hoisted(() => vi.fn<(args: {
  model?: unknown
  system?: string
  messages?: unknown[]
  tools?: Record<string, unknown>
  abortSignal?: AbortSignal
}) => unknown>())
const lastEngineOpts = vi.hoisted(() => ({ current: undefined as { maxRetries?: number } | undefined }))

vi.mock('./pi-engine', async () => {
  const { LoopGuard } = await import('./loop-guard')
  const { interruptibleStream } = await import('./stream-lifecycle')
  const { mergeRawUsage, normalizeUsage } = await import('./usage')
  return {
    runPiEngine(opts: {
      piModel?: unknown
      system?: string
      messages?: unknown[]
      tools?: Record<string, unknown>
      maxSteps?: number
      maxRetries?: number
      loopGuard?: { startStep?: () => void; text?: (delta: string) => string; stop?: unknown }
      abortSignal?: AbortSignal
    }) {
      lastEngineOpts.current = opts
      const guard = opts.loopGuard ?? new LoopGuard()
      const signal = opts.abortSignal ?? new AbortController().signal
      let controller!: ReadableStreamDefaultController<unknown>
      const events = new ReadableStream<unknown>({ start(c) { controller = c } })
      let closed = false
      const send = (event: unknown) => { if (!signal.aborted) controller.enqueue(event) }
      const close = () => {
        if (closed) return
        closed = true
        try { controller.close() } catch { /* 已被取消 */ }
      }
      const done = (async () => {
        const result: {
          finishReason: string
          steps: number
          totalUsage?: unknown
          lastStepUsage?: unknown
          loopStop?: unknown
          error?: unknown
        } = { steps: 0, finishReason: 'other' }
        let usage: ReturnType<typeof normalizeUsage> = null
        try {
          const maxSteps = Math.max(1, opts.maxSteps ?? 1)
          for (let step = 0; step < maxSteps; step += 1) {
            if (signal.aborted) { result.finishReason = 'aborted'; break }
            guard.startStep?.()
            const stream = modelStream({
              model: opts.piModel, system: opts.system, messages: opts.messages,
              tools: opts.tools, abortSignal: signal
            }) as {
              fullStream: AsyncIterable<Record<string, unknown>>
              finishReason?: Promise<string>
              usage?: Promise<unknown>
            }
            let stepUsage: ReturnType<typeof normalizeUsage> = null
            let finishReason: string | undefined
            let sawToolCall = false
            let errored = false
            for await (const part of interruptibleStream(stream.fullStream, signal)) {
              const type = String(part.type)
              if (type === 'text-delta') {
                const delta = String(part.text ?? part.delta ?? '')
                const text = guard.text ? guard.text(delta) : delta
                if (text) send({ type: 'text-delta', delta: text })
                if (guard.stop) result.loopStop = guard.stop
              } else if (type === 'reasoning-delta') {
                const delta = String(part.text ?? part.delta ?? '')
                if (delta) send({ type: 'reasoning-delta', delta })
              } else if (type === 'tool-call') {
                sawToolCall = true
                send({
                  type: 'tool-call', toolCallId: String(part.toolCallId),
                  toolName: String(part.toolName), input: part.input
                })
              } else if (type === 'finish-step') {
                stepUsage = mergeRawUsage(stepUsage, normalizeUsage(part.usage))
              } else if (type === 'finish') {
                finishReason = typeof part.finishReason === 'string' ? part.finishReason : undefined
              } else if (type === 'request-start') {
                send({ type: 'request-start' })
              } else if (type === 'retry') {
                send({
                  type: 'retry',
                  attempt: part.attempt,
                  maxRetries: part.maxRetries ?? null,
                  ...(part.message ? { message: part.message } : {}),
                  ...(part.resume ? { resume: true } : {})
                })
              } else if (type === 'error') {
                result.error = part.error ?? new Error('stream error')
                finishReason = 'error'
                errored = true
                break
              } else if (type === 'abort') {
                result.error = new Error('AbortError')
                finishReason = 'aborted'
                errored = true
                break
              }
            }
            if (signal.aborted) {
              result.finishReason = 'aborted'
              result.steps += 1
              break
            }
            if (!errored) {
              if (!finishReason && stream.finishReason) {
                try { finishReason = await stream.finishReason } catch { /* 流已失败 */ }
              }
              if (!stepUsage && stream.usage) {
                try { stepUsage = normalizeUsage(await stream.usage) } catch { /* 流已失败 */ }
              }
            }
            if (result.loopStop) finishReason = 'stop'
            result.steps += 1
            if (stepUsage) {
              usage = mergeRawUsage(usage, stepUsage)
              result.lastStepUsage = stepUsage
            }
            result.finishReason = finishReason ?? (sawToolCall ? 'tool-calls' : 'stop')
            if (result.loopStop || result.error) break
            if (result.finishReason !== 'tool-calls') break
            if (step + 1 >= maxSteps) break
          }
          if (result.finishReason === 'other') result.finishReason = 'stop'
          result.totalUsage = usage ?? undefined
          return result
        } catch (error) {
          result.error = error
          result.finishReason = signal.aborted ? 'aborted' : 'error'
          return result
        } finally {
          close()
        }
      })()
      return { events, done }
    }
  }
})

/** 捕获子智能体内部工具的 hooks：用例手动触发 onCommandStart，验证停止表归属 */
const toolHooks = vi.hoisted(() => ({
  agentOptions: undefined as
    | {
        onCommandStart?: (
          id: string,
          stop: () => void,
          detach?: () => Promise<{ id: string } | null>
        ) => void
        onCommandEnd?: (id: string) => void
      }
    | undefined,
  webFetchHooks: undefined as
    | {
        onStart?: (id: string, stop: () => void) => void
        onEnd?: (id: string) => void
      }
    | undefined
}))

/**
 * 工具集：子智能体现在用**全部内置工具**，这里给一份有代表性的集合，
 * 用例能看出「写 / 命令 / 联网」都真的传给了子 run。
 */
const fakeTool = (name: string) => defineTool({
  description: name,
  parameters: z.object({}),
  execute: vi.fn(async () => '')
})
vi.mock('@fizz/tools', () => ({
  buildAgentTools: (_workspacePath: string, options: unknown) => {
    toolHooks.agentOptions = options as typeof toolHooks.agentOptions
    return {
      read: fakeTool('read'),
      write: fakeTool('write'),
      edit: fakeTool('edit'),
      glob: fakeTool('glob'),
      grep: fakeTool('grep'),
      run_command: fakeTool('run_command')
    }
  },
  buildWebFetchTool: (_workspacePath: string, hooks: unknown) => {
    toolHooks.webFetchHooks = hooks as typeof toolHooks.webFetchHooks
    return { web_fetch: fakeTool('web_fetch') }
  },
  filterToolSet: (all: Record<string, unknown>, names: readonly string[]) =>
    Object.fromEntries(names.map((name) => [name, all[name] ?? fakeTool(name)])),
  createLocalBackend: () => {
    throw new Error('用例必须显式给 backend，别在这里落盘')
  }
}))

type DelegationTool = {
  description: string
  parameters: ToolParameters
  execute: (
    input: { task: string; summary?: string; images?: string[]; run_in_background?: boolean },
    options: { toolCallId: string }
  ) => Promise<string>
}

type WaitTool = {
  description: string
  execute: (
    input: {
      taskIds?: string[]
      taskId?: string
      mode?: 'any' | 'all'
    },
    options?: { abortSignal?: AbortSignal }
  ) => Promise<string>
}

type CancelTool = {
  description: string
  execute: (input: { taskIds?: string[] }) => Promise<string>
}

type ListTool = {
  description: string
  execute: (input: Record<string, never>) => Promise<string>
}

/** 造一条子 run 的流：正文可有可无，最后一步固定是一次工具调用（步数耗尽时的典型形状） */
function fakeStream(text: string) {
  return {
    fullStream: (async function* () {
      if (text) yield { type: 'text-delta', text }
      yield { type: 'finish', finishReason: 'stop' }
    })(),
    response: Promise.resolve({ messages: text ? [{ ...historyAssistant([]), role: 'assistant', content: [{ type: 'text', text }] }] : [] }),
    usage: Promise.resolve({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }),
    finishReason: Promise.resolve('stop')
  }
}

/** 子 run 一直挂着，直到 signal 被 abort（真实 SDK 中止时抛 AbortError） */
function hangingStream(signal: AbortSignal | undefined) {
  return {
    fullStream: (async function* () {
      // 先吐一帧 start-step，确保子 run 已经进入迭代（与真实流同形）
      yield { type: 'start-step' }
      await new Promise<void>((resolve) => {
        if (!signal || signal.aborted) resolve()
        else signal.addEventListener('abort', () => resolve(), { once: true })
      })
      throw new Error('AbortError')
    })(),
    response: new Promise(() => {}),
    usage: new Promise(() => {}),
    finishReason: new Promise(() => {})
  }
}

/** 永远不结束、也不响应 abort 的流（用来验证 task_wait 的超时文案） */
function neverStream() {
  return {
    fullStream: (async function* () {
      yield { type: 'start-step' }
      await new Promise<void>(() => undefined)
    })(),
    response: new Promise(() => {}),
    usage: new Promise(() => {}),
    finishReason: new Promise(() => {})
  }
}

/** 正常收尾的子 run：最后正文就是结论 */
function resolvedStream(text: string) {
  return {
    fullStream: (async function* () {
      yield { type: 'start-step' }
      yield { type: 'text-delta', text }
      yield { type: 'finish', finishReason: 'stop' }
    })(),
    response: Promise.resolve({ messages: [{ ...historyAssistant([]), role: 'assistant', content: [{ type: 'text', text }] }] }),
    usage: Promise.resolve({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }),
    finishReason: Promise.resolve('stop')
  }
}

/**
 * 测试用任务桥接：内存里实现 startSubagentTask / listTasks / getTaskDetail / cancelTask / waitTasks。
 * 语义对齐 server 的 createAgentTaskBridge + background-tasks（取消即 abort 并按 canceled 收场）。
 */
function makeTestBridge() {
  interface Entry {
    id: string
    subagentId: string
    name: string
    summary: string
    task: string
    startedAt: number
    status: BackgroundTaskStatus
    finishedAt?: number
    result?: string
    error?: string
    attachedToTurn: boolean
    controller: AbortController
    done: Promise<void>
  }
  const entries = new Map<string, Entry>()
  const acknowledged: string[] = []
  const waiters = new Set<() => void>()
  const notify = (): void => {
    for (const wake of [...waiters]) wake()
  }
  const toView = (entry: Entry): BackgroundTaskView => ({
    id: entry.id,
    kind: 'subagent',
    title: entry.name,
    detail: entry.summary,
    status: entry.status,
    startedAt: entry.startedAt,
    ...(entry.finishedAt ? { finishedAt: entry.finishedAt } : {}),
    ...(entry.error ? { error: entry.error } : {}),
    cancelable: entry.status === 'running',
    logCount: 0,
    ...(entry.result !== undefined ? { hasResult: true } : {}),
    attachedToTurn: entry.attachedToTurn
  })
  const cancelEntry = async (entry: Entry): Promise<BackgroundTaskView> => {
    if (entry.status !== 'running') return toView(entry)
    entry.controller.abort()
    await entry.done
    return toView(entry)
  }
  const bridge: AgentTaskBridge = {
    startSubagentTask: (input) => {
      const controller = new AbortController()
      const entry: Entry = {
        id: input.id ?? `task-${entries.size + 1}`,
        subagentId: input.subagentId,
        name: input.name,
        summary: input.summary,
        task: input.task,
        startedAt: input.startedAt,
        status: 'running',
        attachedToTurn: input.attachedToTurn ?? true,
        controller,
        done: Promise.resolve()
      }
      entries.set(entry.id, entry)
      notify()
      entry.done = (async () => {
        try {
          const outcome = await input.run({
            signal: controller.signal,
            log: () => undefined
          })
          if (controller.signal.aborted) {
            entry.status = 'canceled'
            if (outcome?.result !== undefined) entry.result = outcome.result
          } else if (outcome?.status === 'failed' || outcome?.status === 'canceled') {
            entry.status = outcome.status
            entry.result = outcome.result
            if (outcome.error) entry.error = outcome.error
          } else {
            entry.status = 'done'
            entry.result = outcome?.result
          }
        } catch (err) {
          entry.status = controller.signal.aborted ? 'canceled' : 'failed'
          if (!controller.signal.aborted) {
            entry.error = err instanceof Error ? err.message : String(err)
          }
        } finally {
          entry.finishedAt = Date.now()
          notify()
        }
      })()
      let detached = false
      return {
        id: entry.id,
        cancel: () => cancelEntry(entry),
        detach: () => {
          detached = true
          entry.attachedToTurn = false
          notify()
        },
        isAttachedToTurn: () => !detached
      }
    },
    listTasks: () => [...entries.values()].map(toView),
    getTaskDetail: (id): BackgroundTaskDetail | null => {
      const entry = entries.get(id)
      if (!entry) return null
      return {
        task: toView(entry),
        logs: [],
        ...(entry.result !== undefined ? { result: entry.result } : {})
      }
    },
    cancelTask: async (id) => {
      const entry = entries.get(id)
      if (!entry) return null
      return await cancelEntry(entry)
    },
    waitTasks: (ids, mode, timeoutMs, signal) => {
      if (ids.length === 0 || signal?.aborted) return Promise.resolve()
      const finished = (id: string): boolean => {
        const entry = entries.get(id)
        return !entry || entry.status !== 'running'
      }
      const ready = (): boolean =>
        mode === 'all' ? ids.every(finished) : ids.some(finished)
      if (ready()) return Promise.resolve()
      return new Promise<void>((resolve) => {
        let timer: ReturnType<typeof setTimeout> | undefined
        const done = (): void => {
          waiters.delete(onChange)
          if (timer) clearTimeout(timer)
          signal?.removeEventListener('abort', done)
          resolve()
        }
        const onChange = (): void => {
          if (ready()) done()
        }
        waiters.add(onChange)
        signal?.addEventListener('abort', done, { once: true })
        timer = setTimeout(done, timeoutMs)
      })
    },
    acknowledgeTaskResult: (ids) => {
      acknowledged.push(...ids)
    }
  }
  return {
    bridge,
    view: (id: string): BackgroundTaskView | undefined => {
      const entry = entries.get(id)
      return entry ? toView(entry) : undefined
    },
    entries,
    acknowledged
  }
}

interface Built {
  stats: ReturnType<typeof makeDelegationStats>
  tools: Record<string, unknown>
  events: AgentStreamEvent[]
  /** 父轮收尾（真实调用点在 `agent.ts`：流结束 / 出错 / 重试换一份之前） */
  settle: () => Promise<void>
  commandStops: Map<string, () => void>
}

function build(
  extra: {
    ids?: string[]
    maxSteps?: Partial<Record<SubagentId, number>>
    definitions?: Array<{
      id: string
      name: string
      description: string
      tools: string[]
      maxSteps: number
    }>
    parent?: AbortController
    /** 每个子智能体自己的模型（断言对象身份用） */
    perIdModels?: Record<string, AiModelConfig>
    /** 用户对内置子智能体的覆盖（文案 / 工具） */
    overrides?: Partial<Record<SubagentId, SubagentDefinition>>
    /** 本轮用户消息里的图片附件 + 读字节的回调 */
    images?: {
      attachments?: Array<{ name: string; url: string; mediaType: string }>
      read?: (url: string) => Promise<{ mediaType: string; bytes: Uint8Array } | null>
    }
    backend?: WorkspaceBackend
    taskBridge?: AgentTaskBridge
    commandDetaches?: Map<string, () => Promise<{ id: string } | null>>
    permissionMode?: 'full' | 'confirm' | 'readonly'
    /** 父轮插件工具（通用透传给子 run） */
    pluginTools?: Record<string, unknown>
    /** 子智能体独立的重试次数 */
    maxRetries?: number
  } = {}
): Built {
  const events: AgentStreamEvent[] = []
  const commandStops = new Map<string, () => void>()
  const stats = makeDelegationStats()
  const set = buildDelegationTools((extra.ids ?? ['explorer']) as SubagentId[], {
    workspacePath: 'D:/fake-workspace',
    workspaceName: 'fake',
    model: {} as AiModelConfig,
    ...(extra.maxSteps ? { maxSteps: extra.maxSteps } : {}),
    ...(extra.maxRetries !== undefined ? { maxRetries: extra.maxRetries } : {}),
    ...(extra.definitions ? { definitions: extra.definitions } : {}),
    ...(extra.overrides ? { overrides: extra.overrides } : {}),
    ...(extra.perIdModels ? { perIdModels: extra.perIdModels } : {}),
    ...(extra.images ? { images: extra.images } : {}),
    ...(extra.backend ? { backend: extra.backend } : {}),
    ...(extra.pluginTools ? { pluginTools: extra.pluginTools } : {}),
    emit: (event) => events.push(event),
    ...(extra.parent ? { signal: extra.parent.signal } : {}),
    ...(extra.permissionMode ? { permissionMode: extra.permissionMode } : {}),
    ...(extra.taskBridge ? { taskBridge: extra.taskBridge } : {}),
    ...(extra.commandDetaches ? { commandDetaches: extra.commandDetaches } : {}),
    commandStops,
    stats
  })
  return { tools: set.tools, events, settle: set.settle, commandStops, stats }
}

/** 最小的假后端：只实现读图实际用到的 resolve / stat / readFile */
function fakeBackend(files: Record<string, Uint8Array>): WorkspaceBackend {
  return {
    resolve: (p: string) => {
      // 与真实后端同款：越界直接抛，读图那边应当把它变成「跳过」而不是崩掉
      if (p.includes('..')) throw new Error('outside workspace')
      return `/ws/${p.replace(/^\/+/, '')}`
    },
    stat: async (abs: string) => {
      const bytes = files[abs.slice('/ws/'.length)]
      return bytes ? { type: 'file', size: bytes.byteLength } : null
    },
    readFile: async (abs: string) => {
      const bytes = files[abs.slice('/ws/'.length)]
      if (!bytes) throw new Error('ENOENT')
      return bytes
    }
  } as unknown as WorkspaceBackend
}

/** 一张合法 PNG 的头几个字节（格式靠头认，不靠扩展名） */
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01])
/** 不是图片（zip 头）：应当被挡在「送进模型」之前 */
const NOT_IMAGE = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00])

/** 最后一次子 run 的入参（`modelStream` 已被 mock） */
function lastRunArgs(): {
  messages: Array<{ role: string; content: unknown }>
  tools: Record<string, unknown>
  model: unknown
} {
  const calls = modelStream.mock.calls
  return calls[calls.length - 1]?.[0] as never
}

/** 默认前台派活：等子智能体跑完，直接拿结论 */
function delegate(
  built: Built,
  task = '看看 auth 的入口在哪',
  toolCallId = 'parent-1',
  extra: { summary?: string; run_in_background?: boolean } = {}
) {
  return (built.tools['agent-explorer'] as DelegationTool).execute(
    { task, ...extra },
    { toolCallId }
  )
}

/** 领结论 */
function wait(built: Built, taskId = 'parent-1') {
  return (built.tools.task_wait as WaitTool).execute({ taskIds: [taskId] })
}

/** 批量领取（不传 taskIds = 领取所有未领取的） */
function waitMany(
  built: Built,
  input: { taskIds?: string[]; taskId?: string; mode?: 'any' | 'all' } = {}
) {
  return (built.tools.task_wait as WaitTool).execute(input)
}

/** 主模型主动结束后台子智能体（单条也传数组） */
function cancel(built: Built, input: { taskIds?: string[] } = { taskIds: ['parent-1'] }) {
  return (built.tools.task_cancel as CancelTool).execute(input)
}

/** 查看本轮所有后台子智能体 */
function listTasks(built: Built) {
  return (built.tools.task_list as ListTool).execute({})
}

/** 默认前台派活 + 直接拿结论 */
async function runDelegation(
  text: string,
  maxSteps?: Partial<Record<SubagentId, number>>
): Promise<{ out: string; events: AgentStreamEvent[] }> {
  const built = build({ ...(maxSteps ? { maxSteps } : {}) })
  modelStream.mockClear()
  modelStream.mockReturnValue(fakeStream(text) as never)
  const out = await delegate(built)
  return { out, events: built.events }
}

/** 防止共享收尾重构后漏记失败请求、重复计费，或把缺少 usage 的派活漏出 calls。 */
describe('子智能体收尾 · 用量', () => {
  it('失败结束前收到的用量仍然累计，错误详情不交回父上下文', async () => {
    const built = build()
    modelStream.mockReturnValueOnce({
      ...fakeStream('部分结论'),
      fullStream: (async function* () {
        yield { type: 'text-delta', text: '部分结论' }
        yield { type: 'finish', finishReason: 'length' }
      })(),
      finishReason: Promise.resolve('length')
    })
    const out = await delegate(built)
    expect(built.stats.subagents.explorer).toMatchObject({ calls: 1, inputTokens: 10, outputTokens: 5, totalTokens: 15 })
    expect(built.events).toContainEqual(expect.objectContaining({ type: 'subagent-end', status: 'failed' }))
    expect(out).not.toContain('部分结论')
  })

  it('同一子智能体执行两次只各记一次，并保留思考用量', async () => {
    const built = build()
    modelStream.mockImplementation(() => ({
      ...fakeStream('完成'),
      usage: Promise.resolve({ inputTokens: 10, outputTokens: 5, totalTokens: 15,
        outputTokenDetails: { reasoningTokens: 3 } })
    }))
    await delegate(built)
    await delegate(built, '另一项任务', 'parent-2')
    expect(built.stats.subagents.explorer).toEqual({
      calls: 2, inputTokens: 20, outputTokens: 10, totalTokens: 30, reasoningTokens: 6
    })
  })

  it('没有用量也记一次调用，不影响成功结论', async () => {
    const built = build()
    modelStream.mockReturnValueOnce({ ...fakeStream('完成'), usage: Promise.resolve(undefined) })
    await delegate(built)
    expect(built.stats.subagents.explorer).toEqual({ calls: 1, inputTokens: 0, outputTokens: 0, totalTokens: 0 })
    expect(built.events).toContainEqual(expect.objectContaining({ type: 'subagent-end', status: 'done' }))
  })
})

describe('子智能体收尾 · 结论不能被「最后一步是工具调用」吃掉', () => {
  // 防止流内报错或截断时把半截正文当作成功结论交回父模型。
  it.each(['error', 'length', 'content-filter', 'abort'])('已有正文后收到 %s 仍应失败', async reason => {
    const built = build()
    modelStream.mockReturnValue({
      fullStream: (async function* () {
        yield { type: 'text-delta', text: '半截' }
        yield reason === 'error' || reason === 'abort' ? { type: reason } : { type: 'finish', finishReason: reason }
      })(),
      response: Promise.resolve({ messages: [{ ...historyAssistant([]), role: 'assistant', content: [{ type: 'text', text: '半截' }] }] }),
      usage: Promise.resolve({}),
      finishReason: Promise.resolve(reason)
    } as never)
    await delegate(built)
    expect(built.events).toContainEqual(expect.objectContaining({ type: 'subagent-end', status: 'failed' }))
  })

  it('子智能体已有部分输出后被取消，不把半成品当作成功结论', async () => {
    const parent = new AbortController()
    const built = build({ parent })
    modelStream.mockReturnValue({
      fullStream: (async function* () {
        yield { type: 'text-delta', text: '半截' }
        parent.abort()
        await new Promise(() => {})
      })(),
      text: Promise.resolve('半截')
    } as never)
    await delegate(built)
    expect(built.events).toContainEqual(expect.objectContaining({ type: 'subagent-end', status: 'aborted' }))
  }, 1500)

  it('最后一步没正文时，交回已累积的正文，并标明是跑到上限才停', async () => {
    const built = build()
    modelStream.mockReturnValueOnce({
      fullStream: (async function* () {
        yield { type: 'text-delta', text: 'auth 的入口在 src/auth.ts:12。' }
        yield { type: 'tool-call', toolCallId: 'c1', toolName: 'read', input: {} }
        yield { type: 'finish', finishReason: 'tool-calls' }
      })(),
      response: Promise.resolve({ messages: [{ ...historyAssistant([]), role: 'assistant', content: [{ type: 'text', text: 'auth 的入口在 src/auth.ts:12。' }, { type: 'toolCall', id: 'c1', name: 'read', arguments: {} }] }] }),
      usage: Promise.resolve({ inputTokens: 10, outputTokens: 5, totalTokens: 15 }),
      finishReason: Promise.resolve('tool-calls')
    } as never).mockReturnValue(fakeStream('') as never)
    const out = await delegate(built)
    const events = built.events

    expect(out).toContain('auth 的入口在 src/auth.ts:12。')
    expect(out).toContain('step limit')
    // 交回了内容就算这一轮有产出，不该再报「没结论」
    expect(out).not.toContain('no usable result')
    const end = events.find((e) => e.type === 'subagent-end')
    expect(end && end.type === 'subagent-end' ? end.status : null).toBe('done')
  })

  it('一个字都没吐（真的空转）：仍然报 empty 并给兜底文案', async () => {
    const { out, events } = await runDelegation('')

    expect(out).toContain('no usable result')
    const end = events.find((e) => e.type === 'subagent-end')
    expect(end && end.type === 'subagent-end' ? end.status : null).toBe('empty')
  })
})

describe('默认前台派活', () => {
  it('默认等待子智能体跑完，直接把结论作为工具结果返回（不返回句柄）', async () => {
    const built = build()
    modelStream.mockReturnValue(resolvedStream('结论在 src/auth.ts') as never)
    const out = await delegate(built)
    expect(out).toBe('结论在 src/auth.ts')
    expect(out).not.toContain('task_wait')
    const end = built.events.find((e) => e.type === 'subagent-end')
    expect(end && end.type === 'subagent-end' ? end.status : null).toBe('done')
  })

  it('派活说明写清了默认前台 + run_in_background 后台', () => {
    const tool = build().tools['agent-explorer'] as DelegationTool
    expect(tool.description).toContain('foreground by default')
    expect(tool.description).toContain('run_in_background')
    expect(tool.description).toContain('task_wait')
  })

  it('task_wait 能领到结论（后台模式）', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockReturnValue(resolvedStream('结论在 src/auth.ts') as never)
    await delegate(built, '查入口', 'p1', { run_in_background: true })
    await vi.waitFor(() => expect(test.view('p1')?.status).toBe('done'))
    expect(await wait(built, 'p1')).toContain('结论在 src/auth.ts')
    // 结果已被 task_wait 领取：通知主智能体自动唤醒的那条 pending 要被消费（bridge 收到 ack）
    expect(test.acknowledged).toEqual(['p1'])
  })

  it('没有任务桥接时 run_in_background 明确拒绝，不启动子 run', async () => {
    const built = build()
    modelStream.mockClear()
    const out = await delegate(built, '长任务', 'p1', { run_in_background: true })
    expect(out).toContain('not supported')
    expect(modelStream).not.toHaveBeenCalled()
  })

  it('confirm 档禁止后台子智能体', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'confirm' })
    modelStream.mockClear()
    const out = await delegate(built, '长任务', 'p1', { run_in_background: true })
    expect(out).toContain('confirm permission mode')
    expect(modelStream).not.toHaveBeenCalled()
  })

  it('task_wait 认不出的 taskId 要说清当前有哪些在跑，而不是一句「没有」', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    await delegate(built, '慢活', 'p1', { run_in_background: true })
    const out = await wait(built, 'task-typo')
    expect(out).toContain('Unknown taskId')
    expect(out).toContain('p1')
    await cancel(built, { taskIds: ['p1'] })
  })
})

describe('run_in_background 后台派活', () => {
  it('立即返回句柄、登记后台任务；父轮 abort 不中止，结论可由 task_wait 领取', async () => {
    const parent = new AbortController()
    const test = makeTestBridge()
    const built = build({ parent, taskBridge: test.bridge, permissionMode: 'full' })
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    modelStream.mockImplementation((() => ({
      fullStream: (async function* () {
        yield { type: 'start-step' }
        await gate
        yield { type: 'text-delta', text: '后台结论' }
        yield { type: 'finish', finishReason: 'stop' }
      })(),
      response: Promise.resolve({ messages: [{ ...historyAssistant([]), role: 'assistant', content: [{ type: 'text', text: '后台结论' }] }] }),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 1, totalTokens: 2 }),
      finishReason: Promise.resolve('stop')
    })) as never)

    const handle = await delegate(built, '慢活', 'p1', { summary: '慢活', run_in_background: true })
    expect(handle).toContain('p1')
    expect(handle).toContain('task_wait')
    expect(test.view('p1')?.status).toBe('running')
    const end = built.events.find((e) => e.type === 'subagent-end')
    expect(end && end.type === 'subagent-end' ? end.status : null).toBe('background')
    expect(end && end.type === 'subagent-end' ? end.taskId : null).toBe('p1')

    parent.abort()
    release()
    await vi.waitFor(() => expect(test.view('p1')?.status).toBe('done'))
    expect(await wait(built, 'p1')).toContain('后台结论')
    // 后台运行期间过程事件照常转发（子智能体页面实时显示），终态仍带一份结论兜底
    const deltas = built.events.flatMap((e) =>
      e.type === 'subagent-event' && e.event.type === 'text-delta' ? [e.event.delta] : []
    )
    expect(deltas.join('')).toContain('后台结论')
    const settled = built.events.filter((e) => e.type === 'subagent-end').at(-1)
    expect(settled?.type === 'subagent-end' ? settled.status : null).toBe('done')
    expect(settled?.type === 'subagent-end' ? settled.result : null).toBe('后台结论')
    expect(settled?.type === 'subagent-end' ? settled.taskId : null).toBe('p1')
  })

  it('后台任务不随父轮 settle 中止', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    await delegate(built, '长任务', 'p1', { run_in_background: true })
    await built.settle()
    expect(test.view('p1')?.status).toBe('running')
    await cancel(built, { taskIds: ['p1'] })
  })
})

/**
 * 批量领取：派了几条就一次领回来。
 *
 * 契约：`task_wait` 收 `taskIds` 数组，默认 `any`（谁先好先交谁，并带回此刻已就绪的全部），
 * 不传 taskIds 就是领取本轮新建的所有未领取后台任务。
 */
describe('批量领取后台任务结果', () => {
  it('默认 any：已跑完的立刻交回，不为还在跑的那条干等', async () => {
    const test = makeTestBridge()
    const built = build({
      ids: ['explorer', 'reviewer'],
      taskBridge: test.bridge,
      permissionMode: 'full'
    })
    modelStream.mockReset()
    modelStream
      .mockImplementationOnce(
        ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
      )
      .mockReturnValueOnce(resolvedStream('快结论：auth 在 src/auth.ts') as never)

    await (built.tools['agent-explorer'] as DelegationTool).execute(
      { task: '慢活', summary: '慢活', run_in_background: true },
      { toolCallId: 'p1' }
    )
    await (built.tools['agent-reviewer'] as DelegationTool).execute(
      { task: '快活', summary: '快活', run_in_background: true },
      { toolCallId: 'p2' }
    )
    await vi.waitFor(() => expect(test.view('p2')?.status).toBe('done'))

    const out = await waitMany(built, { taskIds: ['p1', 'p2'] })
    expect(out).toContain('[1 completed]')
    expect(out).toContain('快结论：auth 在 src/auth.ts')
    expect(out).toContain('[Still running]')
    expect(out).toContain('p1')
    // 只 ack 实际领回结果的任务，仍在跑的 p1 保留后续完成通知
    expect(test.acknowledged).toEqual(['p2'])
    await cancel(built, { taskIds: ['p1'] })
  })

  it('不传 taskIds：一次领回本轮所有还没领取的结论', async () => {
    const test = makeTestBridge()
    const built = build({
      ids: ['explorer', 'reviewer'],
      taskBridge: test.bridge,
      permissionMode: 'full'
    })
    modelStream.mockReset()
    modelStream
      .mockReturnValueOnce(resolvedStream('结论甲') as never)
      .mockReturnValueOnce(resolvedStream('结论乙') as never)

    await (built.tools['agent-explorer'] as DelegationTool).execute(
      { task: '甲', summary: '甲', run_in_background: true },
      { toolCallId: 'p1' }
    )
    await (built.tools['agent-reviewer'] as DelegationTool).execute(
      { task: '乙', summary: '乙', run_in_background: true },
      { toolCallId: 'p2' }
    )
    await vi.waitFor(() => {
      expect(test.view('p1')?.status).toBe('done')
      expect(test.view('p2')?.status).toBe('done')
    })

    const out = await waitMany(built)
    expect(out).toContain('结论甲')
    expect(out).toContain('结论乙')
    expect(await waitMany(built)).toContain('already been collected')
  })

  it('mode=all：等到全部（或超时）才返回，超时也把已完成的带上', async () => {
    vi.useFakeTimers()
    const test = makeTestBridge()
    const built = build({
      ids: ['explorer', 'reviewer'],
      taskBridge: test.bridge,
      permissionMode: 'full'
    })
    try {
      modelStream.mockReset()
      modelStream
        .mockReturnValueOnce(neverStream() as never)
        .mockReturnValueOnce(resolvedStream('快结论') as never)

      await (built.tools['agent-explorer'] as DelegationTool).execute(
        { task: '慢活', summary: '慢活', run_in_background: true },
        { toolCallId: 'p1' }
      )
      await (built.tools['agent-reviewer'] as DelegationTool).execute(
        { task: '快活', summary: '快活', run_in_background: true },
        { toolCallId: 'p2' }
      )

      const pending = waitMany(built, { taskIds: ['p1', 'p2'], mode: 'all' })
      await vi.advanceTimersByTimeAsync(60_000)
      const out = await pending
      expect(out).toContain('快结论')
      expect(out).toContain('Still running')
      expect(out).toContain('Waited 1m this call')
    } finally {
      vi.useRealTimers()
    }
  })

  it('批量里混入不存在的 id：能领的照常领，失配的单独说明', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockReset()
    modelStream.mockReturnValue(resolvedStream('结论在 src/auth.ts') as never)
    await delegate(built, '查入口', 'p1', { run_in_background: true })
    await vi.waitFor(() => expect(test.view('p1')?.status).toBe('done'))

    const out = await waitMany(built, { taskIds: ['p1', 'nope'] })
    expect(out).toContain('结论在 src/auth.ts')
    expect(out).toContain('Unknown taskIds: nope')
  })

  it('工具说明写清了「一次可以传多个 / 默认谁先好先交谁」', () => {
    const test = makeTestBridge()
    const tool = build({ taskBridge: test.bridge }).tools.task_wait as WaitTool
    expect(tool.description).toContain('multiple taskIds')
    expect(tool.description).toContain('mode=any')
    expect(tool.description).toContain('not 1 minute per task')
  })
})

/**
 * 设置页的步数上限要真的走到 `stepCountIs` 上。
 */
describe('子智能体步数上限 · 设置 → 引擎', () => {
  it('子任务文本循环：保留首帧结论，按已完成步骤计费，不等截断后的总用量', async () => {
    const built = build()
    const text = '已定位。' + '哈'.repeat(400)
    modelStream.mockReturnValueOnce({
      fullStream: (async function* () {
        yield { type: 'finish-step', usage: { inputTokens: 5, outputTokens: 12 } }
        yield { type: 'text-delta', text }
      })(),
      response: Promise.resolve({ messages: [{ ...historyAssistant([]), role: 'assistant', content: [{ type: 'text', text }] }] }),
      usage: Promise.resolve({ inputTokens: 5, outputTokens: 12, totalTokens: 17 }),
      finishReason: Promise.resolve('stop'),
      totalUsage: new Promise(() => {})
    } as never)
    await delegate(built)
    expect(built.stats.subagents.explorer).toMatchObject({ calls: 1, totalTokens: 17 })
    expect(built.events).toContainEqual(expect.objectContaining({ type: 'subagent-event',
      event: { type: 'text-delta', delta: expect.stringMatching(/^已定位。哈{0,32}$/) } }))
  })

  it('没设过就用规格默认值（两端同一个真源）', () => {
    expect(resolveMaxSteps('explorer')).toBe(SUBAGENT_META.explorer.defaultMaxSteps)
    expect(resolveMaxSteps('reviewer')).toBe(SUBAGENT_META.reviewer.defaultMaxSteps)
  })

  it('设置页给的数优先', () => {
    expect(resolveMaxSteps('explorer', { explorer: 30 })).toBe(30)
    expect(resolveMaxSteps('reviewer', { explorer: 30 })).toBe(SUBAGENT_META.reviewer.defaultMaxSteps)
  })

  it('越界 / 非数字回默认（请求体不可信，引擎这层也要收敛）', () => {
    expect(resolveMaxSteps('explorer', { explorer: 0 })).toBe(SUBAGENT_META.explorer.defaultMaxSteps)
    expect(resolveMaxSteps('explorer', { explorer: SUBAGENT_MAX_STEPS + 1 })).toBe(
      SUBAGENT_META.explorer.defaultMaxSteps
    )
    expect(resolveMaxSteps('explorer', { explorer: Number.NaN })).toBe(
      SUBAGENT_META.explorer.defaultMaxSteps
    )
  })

  it('覆盖值确实限制子任务请求次数（少一步还继续，到数就停）', async () => {
    const built = build({ maxSteps: { explorer: 3 } })
    modelStream.mockClear()
    modelStream.mockImplementation((() => ({
      fullStream: (async function* () {
        yield { type: 'tool-call', toolCallId: `c${modelStream.mock.calls.length}`, toolName: 'read', input: {} }
      })(),
      response: Promise.resolve({ messages: [{ ...historyAssistant([]), role: 'assistant', content: [] }] }),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 1, totalTokens: 2 }),
      finishReason: Promise.resolve('tool-calls')
    })) as never)
    await delegate(built)
    expect(modelStream).toHaveBeenCalledTimes(3)
  })
})

/**
 * 前台子智能体的单条停止：只停这一个子智能体，父轮继续。
 */
describe('子智能体单条停止', () => {
  it('停止钮命中：abort 这一个子 run，收成 aborted 并注销停止表', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const built = build()
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    const pending = delegate(built)
    await vi.waitFor(() => expect(typeof built.commandStops.get('parent-1')).toBe('function'))
    built.commandStops.get('parent-1')?.()
    const out = await pending

    expect(out).toContain('user stopped')
    expect(out).not.toContain('subagent failed')
    const end = built.events.find((e) => e.type === 'subagent-end')
    expect(end && end.type === 'subagent-end' ? end.status : null).toBe('aborted')
    expect(built.commandStops.has('parent-1')).toBe(false)
  })

  it('父轮收尾 settle 会兜底中止仍在前台运行的子智能体', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const built = build()
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    const pending = delegate(built)
    await built.settle()
    expect(await pending).toContain('user stopped')
    const end = built.events.find((e) => e.type === 'subagent-end')
    expect(end && end.type === 'subagent-end' ? end.status : null).toBe('aborted')
  })

  it('父轮中止仍然带走前台子 run（signal 取或没丢）', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const parent = new AbortController()
    const built = build({ parent })
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    const pending = delegate(built)
    parent.abort()
    expect(await pending).toContain('user stopped')
    const end = built.events.find((e) => e.type === 'subagent-end')
    expect(end && end.type === 'subagent-end' ? end.status : null).toBe('aborted')
  })
})

describe('后台任务等待与取消', () => {
  it('task_wait 超时同时报「已运行」与「本次等待」', async () => {
    vi.useFakeTimers()
    const test = makeTestBridge()
    try {
      const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
      modelStream.mockClear()
      modelStream.mockReturnValue(neverStream() as never)
      await delegate(built, '慢活', 'p1', { run_in_background: true })

      const pending = wait(built, 'p1')
      await vi.advanceTimersByTimeAsync(60_000)
      const out = await pending
      expect(out).toContain('still running')
      expect(out).toContain('elapsed 1m')
      expect(out).toContain('waited 1m this call')
      expect(out).toContain('task_cancel')
    } finally {
      vi.useRealTimers()
    }
  })

  it('task_wait 收到整轮停止信号立刻返回，只结束等待不取消后台任务', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockClear()
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    await delegate(built, '慢活', 'p1', { run_in_background: true })
    const controller = new AbortController()
    const pending = (built.tools.task_wait as WaitTool).execute(
      { taskIds: ['p1'] },
      { abortSignal: controller.signal }
    )
    controller.abort()
    expect(await pending).toBe('The user stopped task_wait; do not retry it this turn.')
    expect(test.view('p1')?.status).toBe('running')
    await cancel(built, { taskIds: ['p1'] })
    expect(test.view('p1')?.status).toBe('canceled')
  })

  it('task_wait 的整轮信号已中止时不进入等待', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockClear()
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    await delegate(built, '慢活', 'p1', { run_in_background: true })
    const controller = new AbortController()
    controller.abort()
    expect(
      await (built.tools.task_wait as WaitTool).execute(
        { taskIds: ['p1'] },
        { abortSignal: controller.signal }
      )
    ).toBe('The user stopped task_wait; do not retry it this turn.')
    expect(test.view('p1')?.status).toBe('running')
    await cancel(built, { taskIds: ['p1'] })
  })

  it('task_cancel 结束还在跑的后台子智能体，状态收成 canceled', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    await delegate(built, '查入口', 'p1', { summary: '查入口', run_in_background: true })
    const out = await cancel(built, { taskIds: ['p1'] })
    expect(out).toContain('Stopped')
    expect(out).toContain('侦察')
    expect(test.view('p1')?.status).toBe('canceled')
  })

  it('一次可以结束多个：taskIds 批量取消', async () => {
    const test = makeTestBridge()
    const built = build({
      ids: ['explorer', 'reviewer'],
      taskBridge: test.bridge,
      permissionMode: 'full'
    })
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    await (built.tools['agent-explorer'] as DelegationTool).execute(
      { task: '查 auth', summary: '查 auth 入口', run_in_background: true },
      { toolCallId: 'p1' }
    )
    await (built.tools['agent-reviewer'] as DelegationTool).execute(
      { task: '复核登录', summary: '复核登录改动', run_in_background: true },
      { toolCallId: 'p2' }
    )
    const out = await cancel(built, { taskIds: ['p1', 'p2'] })
    expect(out).toContain('Stopped 2 task(s)')
    expect(out).toContain('查 auth 入口')
    expect(out).toContain('复核登录改动')
    expect(test.view('p1')?.status).toBe('canceled')
    expect(test.view('p2')?.status).toBe('canceled')
  })

  it('没传 taskIds 时列出在跑的任务，而不是误伤全部', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    await delegate(built, 'a', 'p1', { summary: '甲', run_in_background: true })
    const out = await cancel(built, {})
    expect(out).toContain('No taskIds were provided')
    expect(out).toContain('p1')
    expect(await listTasks(built)).toContain('Running')
    await cancel(built, { taskIds: ['p1'] })
  })

  it('批量里混入不存在的 id：能结束的照常结束，失配的单独说明', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    await delegate(built, 'a', 'p1', { summary: '甲', run_in_background: true })
    const out = await cancel(built, { taskIds: ['p1', 'nope'] })
    expect(out).toContain('Stopped 1 task(s)')
    expect(out).toContain('Unknown taskIds: nope')
  })

  it('已经跑完的后台任务不会被 task_cancel 丢掉结论', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockReturnValue(resolvedStream('结论在 src/auth.ts') as never)
    await delegate(built, '查入口', 'p1', { run_in_background: true })
    expect(await wait(built, 'p1')).toContain('结论在 src/auth.ts')
    const out = await cancel(built, { taskIds: ['p1'] })
    expect(out).toContain('already finished')
    expect(out).toContain('task_wait')
  })
})

/**
 * 列出后台任务：同时派多条时，模型靠它分清谁是谁。
 */
describe('列出后台任务', () => {
  it('用派发时的简短说明区分多个后台子智能体，并给出状态与时长', async () => {
    const test = makeTestBridge()
    const built = build({
      ids: ['explorer', 'reviewer'],
      taskBridge: test.bridge,
      permissionMode: 'full'
    })
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    await (built.tools['agent-explorer'] as DelegationTool).execute(
      { task: '读 auth 相关文件并汇总入口', summary: '查 auth 入口', run_in_background: true },
      { toolCallId: 'p1' }
    )
    await (built.tools['agent-reviewer'] as DelegationTool).execute(
      { task: '复核这次登录改动', summary: '复核登录改动', run_in_background: true },
      { toolCallId: 'p2' }
    )
    const out = await listTasks(built)
    expect(out).toContain('p1')
    expect(out).toContain('查 auth 入口')
    expect(out).toContain('p2')
    expect(out).toContain('复核登录改动')
    expect(out).toContain('Running')
    await cancel(built, { taskIds: ['p1', 'p2'] })
  })

  it.each([undefined, '', '   '])('说明缺失或空白时通过 schema 校验并回退到任务首行（%j）', async (summary) => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockReturnValue(resolvedStream('ok') as never)
    const tool = built.tools['agent-explorer'] as DelegationTool
    const parsed = validateToolArguments({ name: 'agent-explorer', description: tool.description, parameters: tool.parameters }, { id: 'p1', type: 'toolCall', name: 'agent-explorer', arguments: {
      task: '先看 src/auth.ts\n再看 index.ts',
      run_in_background: true,
      ...(summary !== undefined ? { summary } : {})
    } })
    await tool.execute(parsed as { task: string; run_in_background?: boolean }, { toolCallId: 'p1' })
    expect(await listTasks(built)).toContain('先看 src/auth.ts')
  })

  it('派发说明超过 20 字时按 20 字截断（与工具描述的口径一致）', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    await (built.tools['agent-explorer'] as DelegationTool).execute(
      { task: '查入口', summary: '一二三四五六七八九十一二三四五六七八九十末尾不要', run_in_background: true },
      { toolCallId: 'p1' }
    )
    const out = await listTasks(built)
    expect(out).toContain('一二三四五六七八九十一二三四五六七八九十')
    expect(out).not.toContain('末尾不要')
    await cancel(built, { taskIds: ['p1'] })
  })

  it('跑完的标「已完成」并提示结论还没领', async () => {
    const test = makeTestBridge()
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    modelStream.mockReturnValue(resolvedStream('结论在 src/auth.ts') as never)
    await (built.tools['agent-explorer'] as DelegationTool).execute(
      { task: '查入口', summary: '查入口', run_in_background: true },
      { toolCallId: 'p1' }
    )
    await vi.waitFor(async () => {
      expect(await listTasks(built)).toContain('Completed')
    })
    const out = await listTasks(built)
    expect(out).toContain('result unclaimed')
    expect(out).toContain('task_wait')
  })

  it('还没跑过任务时说清楚，而不是返回一张空表', async () => {
    const test = makeTestBridge()
    expect(await listTasks(build({ taskBridge: test.bridge }))).toContain(
      'No background tasks have been started'
    )
  })
})

describe('没有启用任何子智能体', () => {
  it('一个 agent-<id> 都没建出来时，连 task_wait / task_cancel 也不挂', async () => {
    // 设置里一个都没开
    expect(build({ ids: [] }).tools).toEqual({})
    // 开着但全都不是有效定义（被删 / 手改坏）：同样整组缺席，而不是只剩两个领取工具
    expect(build({ ids: ['ghost'] }).tools).toEqual({})
    // settle 仍可调（调用方无脑 await，不该炸）
    await expect(build({ ids: [] }).settle()).resolves.toBeUndefined()
  })
})

describe('自定义子智能体', () => {
  const def = {
    id: 'custom-ab12cd34',
    name: '文档核对',
    description: '核对文档与代码是否一致',
    tools: ['read', 'grep'],
    maxSteps: 12
  }

  it('按定义生成 agent-<id>；未定义的 id 被跳过而不是抛错', () => {
    const built = build({ ids: ['explorer', def.id, 'ghost'], definitions: [def] })
    expect(Object.keys(built.tools)).toEqual([
      'agent-explorer',
      `agent-${def.id}`
    ])
  })

  it('派活事件带上显示名（删掉定义后历史仍能显示）', async () => {
    const built = build({ ids: [def.id], definitions: [def] })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('结论') as never)
    await (built.tools[`agent-${def.id}`] as DelegationTool).execute(
      { task: '核对一下' },
      { toolCallId: 'parent-2' }
    )

    const start = built.events.find((e) => e.type === 'subagent-start')
    expect(start && start.type === 'subagent-start' ? start.name : undefined).toBe('文档核对')
  })

  it('步数优先级：设置页覆盖 > 定义值 > 默认', () => {
    expect(resolveMaxSteps(def.id, { [def.id]: 30 }, 12)).toBe(30)
    expect(resolveMaxSteps(def.id, undefined, 12)).toBe(12)
    expect(resolveMaxSteps('custom-unknown', undefined)).toBe(SUBAGENT_META.explorer.defaultMaxSteps)
  })
})

describe('读图子智能体（image_reader）', () => {
  /** 本轮用户上传的一张图（读字节永远内联，不吃 url 交付判据） */
  const shot = { name: 'shot.png', url: '/api/uploads/shot.png', mediaType: 'image/png' }

  it('规格自己「认图片」；默认不给工具，但可在设置页勾选', () => {
    expect(SUBAGENT_SPECS.image_reader.readsImages).toBe(true)
    expect(SUBAGENT_SPECS.image_reader.maxSteps).toBe(SUBAGENT_META.image_reader.defaultMaxSteps)
    expect(SUBAGENT_SPECS.image_reader.includeTools).toEqual([])
  })

  it('挂出来的派活工具不受工具集影响（读图子智能体也挂全部工具）', () => {
    const built = build({ ids: ['image_reader'] })
    expect(Object.keys(built.tools)).toEqual(['agent-image_reader'])
  })

  it('按每个子智能体的白名单裁剪：explorer 默认只读 + web_fetch', async () => {
    const built = build({ ids: ['explorer'] })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('ok') as never)
    await delegate(built)

    expect(Object.keys(lastRunArgs().tools).sort()).toEqual([
      'glob',
      'grep',
      'read',
      'web_fetch'
    ])
  })

  it('把工具勾成写 / 命令后，子 run 真的拿到它们', async () => {
    const built = build({
      ids: ['explorer'],
      overrides: {
        explorer: {
          id: 'explorer',
          name: '侦察',
          description: '按需改文件',
          tools: ['write', 'run_command']
        }
      }
    })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('ok') as never)
    await delegate(built)

    expect(Object.keys(lastRunArgs().tools).sort()).toEqual(['run_command', 'write'])
  })

  it('父轮插件工具不按名字硬编码：整组透传给子 run（零内置工具的也拿到）', async () => {
    const pluginEcho = defineTool({ description: 'plugin echo', parameters: z.object({}), execute: vi.fn() })
    const built = build({
      ids: ['image_reader'],
      images: { attachments: [shot], read: async () => ({ mediaType: 'image/png', bytes: PNG }) },
      pluginTools: { plugin_echo: pluginEcho }
    })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('ok') as never)
    await (built.tools['agent-image_reader'] as DelegationTool).execute(
      { task: '描述截图' }, { toolCallId: 'reader-plugin' }
    )

    expect(lastRunArgs().tools.plugin_echo).toMatchObject({ description: 'plugin echo' })
  })

  it('勾选执行命令时自动带上后台任务管理工具（不用用户手动勾）', async () => {
    const { bridge } = makeTestBridge()
    const built = build({
      ids: ['explorer'],
      taskBridge: bridge,
      overrides: {
        explorer: {
          id: 'explorer',
          name: '侦察',
          description: '要跑命令',
          tools: ['run_command']
        }
      }
    })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('ok') as never)
    await delegate(built)

    expect(Object.keys(lastRunArgs().tools).sort()).toEqual([
      'run_command',
      'task_cancel',
      'task_list',
      'task_wait'
    ])
  })

  it('没勾执行命令不会额外带后台任务管理工具', async () => {
    const { bridge } = makeTestBridge()
    const built = build({ ids: ['explorer'], taskBridge: bridge })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('ok') as never)
    await delegate(built)

    expect(Object.keys(lastRunArgs().tools).sort()).toEqual(['glob', 'grep', 'read', 'web_fetch'])
  })

  it('不传 images 时取本轮附件，图片作为首条消息的 FilePart 排在问题之前', async () => {
    const built = build({
      ids: ['image_reader'],
      images: { attachments: [shot], read: async () => ({ mediaType: 'image/png', bytes: PNG }) }
    })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('报错是 EACCES，权限不够。') as never)
    const out = await (built.tools['agent-image_reader'] as DelegationTool).execute(
      { task: '这张图里的报错是什么原因' },
      { toolCallId: 'p1' }
    )

    const args = lastRunArgs()
    const content = args.messages[0].content as Array<{ type: string; mediaType?: string; text?: string }>
    expect(Array.isArray(content)).toBe(true)
    expect(content[0]).toMatchObject({ type: 'image', mimeType: 'image/png' })
    expect(content[content.length - 1]?.type).toBe('text')
    // 图片是输入、不是工具结果：读图默认零工具，图片仍能正常喂进去
    expect(args.tools).toEqual({})
    expect(out).toContain('EACCES')
  })

  it('默认附件用唯一 URL 识别，两个同名文件都能传给读图子智能体', async () => {
    const attachments = [
      { name: 'screenshot.png', url: '/api/uploads/one.png', mediaType: 'image/png' },
      { name: 'screenshot.png', url: '/api/uploads/two.png', mediaType: 'image/png' }
    ]
    const read = vi.fn(async (_url: string) => ({ mediaType: 'image/png', bytes: PNG }))
    const built = build({ ids: ['image_reader'], images: { attachments, read } })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('两张截图都已查看。') as never)

    await (built.tools['agent-image_reader'] as DelegationTool).execute(
      { task: '比较这两张截图' },
      { toolCallId: 'p1' }
    )

    const content = lastRunArgs().messages[0].content as Array<{ type: string }>
    expect(read.mock.calls.map(([url]) => url)).toEqual(['/api/uploads/one.png', '/api/uploads/two.png'])
    expect(content.filter((part) => part.type === 'image')).toHaveLength(2)
  })

  it('显式给工作区路径也能读；越界 / 非图片被跳过并写进任务说明', async () => {
    const built = build({
      ids: ['image_reader'],
      backend: fakeBackend({ 'shots/ui.png': PNG, 'notes.txt': NOT_IMAGE })
    })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('两栏布局。') as never)
    await (built.tools['agent-image_reader'] as DelegationTool).execute(
      { task: '设计稿有几个区块', images: ['shots/ui.png', '../secret.png', 'notes.txt'] },
      { toolCallId: 'p1' }
    )

    const content = lastRunArgs().messages[0].content as Array<{ type: string; text?: string }>
    // 只有一张真的进了消息
    expect(content.filter((part) => part.type === 'image')).toHaveLength(1)
    const text = content[content.length - 1]?.text ?? ''
    expect(text).toContain('设计稿有几个区块')
    // 没带上的必须说出来：静默丢掉会让它把「没看到」编成结论
    expect(text).toContain('../secret.png')
    expect(text).toContain('notes.txt')
  })

  it('接受 Windows 盘符形式的工作区绝对路径', async () => {
    const path = 'C:\\repo\\shots\\ui.png'
    const backend: WorkspaceBackend = {
      resolve: (value: string) => {
        if (value !== path) throw new Error('outside workspace')
        return value
      },
      stat: async (absolute: string) => absolute === path ? { type: 'file', size: PNG.byteLength } : null,
      readFile: async (absolute: string) => {
        if (absolute !== path) throw new Error('ENOENT')
        return PNG
      }
    } as unknown as WorkspaceBackend
    const built = build({ ids: ['image_reader'], backend })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('设计稿包含两栏。') as never)

    await (built.tools['agent-image_reader'] as DelegationTool).execute(
      { task: '看看设计稿', images: [path] },
      { toolCallId: 'p1' }
    )

    const content = lastRunArgs().messages[0].content as Array<{ type: string }>
    expect(content.filter((part) => part.type === 'image')).toHaveLength(1)
  })

  it('一张都没拿到就当场拒绝，不空跑一次子 run', async () => {
    const built = build({ ids: ['image_reader'] })
    modelStream.mockClear()
    const out = await (built.tools['agent-image_reader'] as DelegationTool).execute(
      { task: '图里写了什么' },
      { toolCallId: 'p1' }
    )

    expect(out).toContain('could not access a readable image')
    expect(modelStream).not.toHaveBeenCalled()
  })

  it('所配模型没开图片输入就当场拒绝：不能让 provider 400 顶掉原因', async () => {
    const noVision = {
      id: 'cfg-1',
      models: [{ id: 'text-only', settings: { imageInput: false } }],
      model: 'text-only'
    } as unknown as AiModelConfig
    const built = build({
      ids: ['image_reader'],
      perIdModels: { image_reader: noVision },
      images: { attachments: [shot], read: async () => ({ mediaType: 'image/png', bytes: PNG }) }
    })
    modelStream.mockClear()
    const out = await (built.tools['agent-image_reader'] as DelegationTool).execute(
      { task: '图里写了什么' },
      { toolCallId: 'p1' }
    )

    expect(out).toContain('does not support image input')
    expect(modelStream).not.toHaveBeenCalled()
  })

  it('每个子智能体自己的模型优先于兜底 / 父模型', async () => {
    const own = { id: 'cfg-own', model: 'm' } as unknown as AiModelConfig
    const built = build({ ids: ['explorer'], perIdModels: { explorer: own } })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('ok') as never)
    await delegate(built)

    expect(lastRunArgs().model).toBe(own)
  })

  it('没配专用模型时沿用传入的父模型', async () => {
    const built = build({ ids: ['explorer'] })
    modelStream.mockClear()
    modelStream.mockReturnValue(fakeStream('ok') as never)
    await delegate(built)

    // build() 里的父模型是空对象：没配 perIdModels 时必须原样传下去
    expect(lastRunArgs().model).toEqual({})
  })
})

/**
 * 内置子智能体覆盖：设置页编辑内置项的名称 / 用途 / 指令后，引擎必须真的用覆盖值。
 *
 * 工具已全部放开，覆盖里的 `tools` 不再影响工具集；但要保证 `readsImages` / `maxSteps` /
 * `preferredModelId` 这些内置独有字段不被覆盖弄丢（读图子智能体突然收不到 images 入参）。
 */
describe('内置子智能体覆盖', () => {
  const base = SUBAGENT_SPECS.explorer

  it('名称 / 用途 / 指令替换规格，内置独有能力字段保留', () => {
    const spec = applyBuiltinOverride(base, {
      id: 'explorer',
      name: '侦察（改）',
      description: '自定义派活描述',
      instructions: '只看 auth',
      tools: ['read', 'grep']
    })

    expect(spec.name).toBe('侦察（改）')
    expect(spec.description).toBe('自定义派活描述')
    expect(spec.instructions).toBe('只看 auth')
    // 工具白名单按覆盖走
    expect(spec.includeTools).toEqual(['read', 'grep'])
    // 规格里的步数 / 模型偏好不能被覆盖弄丢
    expect(spec.maxSteps).toBe(base.maxSteps)
    expect(spec.preferredModelId).toBe(base.preferredModelId)
  })

  it('覆盖允许把工具清空；不影响读图能力与步数', () => {
    const image = applyBuiltinOverride(SUBAGENT_SPECS.image_reader, {
      id: 'image_reader',
      name: '读图（改）',
      description: '自定义读图描述',
      tools: []
    })
    expect(image.includeTools).toEqual([])
    // 读图能力不能因为覆盖被关掉
    expect(image.readsImages).toBe(true)
    expect(image.maxSteps).toBe(SUBAGENT_SPECS.image_reader.maxSteps)
  })

  it('派活工具的 description 用覆盖后的用途，公共契约仍然追加', () => {
    const built = build({
      ids: ['explorer'],
      overrides: {
        explorer: {
          id: 'explorer',
          name: '侦察（改）',
          description: '自定义派活描述',
          tools: ['read']
        }
      }
    })
    const tool = built.tools['agent-explorer'] as DelegationTool
    // 名字前缀 + 覆盖后的用途：模型能同时看到「这是哪个子智能体」与它负责什么
    expect(tool.description).toContain('[Subagent: 侦察（改）]')
    expect(tool.description).toContain('自定义派活描述')
    expect(tool.description).toContain('immediately')
  })
})


/**
 * 前台运行中的子智能体手动转后台：
 * 保留同一个 run，转后台后父轮 abort 不再带走它，后续过程事件仍继续转发，结论落到后台任务。
 */
describe('子智能体转后台', () => {
  it('前台运行中手动转后台：发 background 终态并带 taskId，父轮 abort 不再带走它，结论落到任务', async () => {
    const parent = new AbortController()
    const commandDetaches = new Map<string, () => Promise<{ id: string } | null>>()
    const test = makeTestBridge()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const streamArgs: Array<{ abortSignal?: AbortSignal }> = []
    modelStream.mockImplementation(((args: { abortSignal?: AbortSignal }) => {
      streamArgs.push(args)
      return {
        fullStream: (async function* () {
          yield { type: 'start-step' }
          await gate
          yield { type: 'text-delta', text: '后台结论' }
          yield { type: 'finish', finishReason: 'stop' }
        })(),
        response: Promise.resolve({ messages: [{ ...historyAssistant([]), role: 'assistant', content: [{ type: 'text', text: '后台结论' }] }] }),
        usage: Promise.resolve({ inputTokens: 1, outputTokens: 1, totalTokens: 2 }),
        finishReason: Promise.resolve('stop')
      }
    }) as never)

    const built = build({
      parent,
      taskBridge: test.bridge,
      commandDetaches,
      permissionMode: 'full'
    })
    const pending = delegate(built)
    await vi.waitFor(() => expect(typeof commandDetaches.get('parent-1')).toBe('function'))
    const res = await commandDetaches.get('parent-1')!()
    expect(res).toEqual({ id: 'parent-1' })
    const handleOut = await pending
    expect(handleOut).toContain('task_wait')

    const end = built.events.find((e) => e.type === 'subagent-end')
    expect(end && end.type === 'subagent-end' ? end.status : null).toBe('background')
    expect(end && end.type === 'subagent-end' ? end.taskId : null).toBe('parent-1')
    expect(test.view('parent-1')?.status).toBe('running')
    await vi.waitFor(() => expect(streamArgs.length).toBeGreaterThan(0))

    parent.abort()
    expect(streamArgs[0]?.abortSignal?.aborted).toBe(false)
    await built.settle()
    const eventCountAtDetach = built.events.length
    release()
    await vi.waitFor(() => expect(test.view('parent-1')?.status).toBe('done'))
    expect(await wait(built, 'parent-1')).toContain('后台结论')
    const lateDeltas = built.events
      .slice(eventCountAtDetach)
      .flatMap((e) => (e.type === 'subagent-event' && e.event.type === 'text-delta' ? [e.event.delta] : []))
    expect(lateDeltas.join('')).toContain('后台结论')
    // 转后台后收场仍补发一条带结论的终态事件，派活卡不再永久停在「后台运行中」
    const settled = built.events.slice(eventCountAtDetach).filter((e) => e.type === 'subagent-end').at(-1)
    expect(settled?.type === 'subagent-end' ? settled.status : null).toBe('done')
    expect(settled?.type === 'subagent-end' ? settled.result : null).toBe('后台结论')
    expect(settled?.type === 'subagent-end' ? settled.taskId : null).toBe('parent-1')
  })

  it('confirm 档禁止把前台子智能体转后台', async () => {
    const commandDetaches = new Map<string, () => Promise<{ id: string } | null>>()
    const test = makeTestBridge()
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    const built = build({
      taskBridge: test.bridge,
      commandDetaches,
      permissionMode: 'confirm'
    })
    const pending = delegate(built)
    await vi.waitFor(() => expect(typeof commandDetaches.get('parent-1')).toBe('function'))
    expect(await commandDetaches.get('parent-1')!()).toBeNull()
    built.commandStops.get('parent-1')?.()
    expect(await pending).toContain('user stopped')
    const end = built.events.find((e) => e.type === 'subagent-end')
    expect(end && end.type === 'subagent-end' ? end.status : null).toBe('aborted')
    expect(test.view('parent-1')).toBeUndefined()
  })
})

/**
 * 防回归：后台子智能体内部 `run_command` / `web_fetch` 的停止回调曾被登记进父轮
 * 共享的 `commandStops` 表；父轮点停止时 `abortRun` 会遍历这张表，把后台子智能体
 * 正在跑的命令一起杀掉，子智能体随后收尾并触发完成通知，把主智能体又唤醒。
 */
describe('后台子智能体的内部命令不挂父轮停止表', () => {
  it('run_in_background 子智能体内部命令不登记到父轮停止表', async () => {
    const test = makeTestBridge()
    modelStream.mockImplementation(
      ((args: { abortSignal?: AbortSignal }) => hangingStream(args.abortSignal)) as never
    )
    const built = build({ taskBridge: test.bridge, permissionMode: 'full' })
    await delegate(built, '长任务', 'p1', { run_in_background: true })

    const stopCommand = vi.fn()
    const stopFetch = vi.fn()
    toolHooks.agentOptions?.onCommandStart?.('inner-cmd-1', stopCommand, async () => ({ id: 'd1' }))
    toolHooks.webFetchHooks?.onStart?.('inner-fetch-1', stopFetch)
    expect(built.commandStops.has('inner-cmd-1')).toBe(false)
    expect(built.commandStops.has('inner-fetch-1')).toBe(false)

    // 模拟父轮停止：abortRun 遍历父轮 commandStops，不能碰到后台子智能体内部命令
    for (const stop of built.commandStops.values()) stop()
    expect(stopCommand).not.toHaveBeenCalled()
    expect(stopFetch).not.toHaveBeenCalled()
    expect(test.view('p1')?.status).toBe('running')

    await cancel(built, { taskIds: ['p1'] })
  })

  it('前台转后台时，已登记的内部命令从父轮停止表摘掉，之后新起的也不再登记', async () => {
    const parent = new AbortController()
    const commandDetaches = new Map<string, () => Promise<{ id: string } | null>>()
    const test = makeTestBridge()
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    modelStream.mockImplementation((() => ({
      fullStream: (async function* () {
        yield { type: 'start-step' }
        await gate
        yield { type: 'text-delta', text: '后台结论' }
        yield { type: 'finish', finishReason: 'stop' }
      })(),
      response: Promise.resolve({ messages: [{ ...historyAssistant([]), role: 'assistant', content: [{ type: 'text', text: '后台结论' }] }] }),
      usage: Promise.resolve({ inputTokens: 1, outputTokens: 1, totalTokens: 2 }),
      finishReason: Promise.resolve('stop')
    })) as never)
    const built = build({
      parent,
      taskBridge: test.bridge,
      commandDetaches,
      permissionMode: 'full'
    })
    const pending = delegate(built)
    await vi.waitFor(() => expect(typeof commandDetaches.get('parent-1')).toBe('function'))

    const stopBefore = vi.fn()
    toolHooks.agentOptions?.onCommandStart?.('inner-1', stopBefore, async () => ({ id: 'd1' }))
    expect(built.commandStops.get('inner-1')).toBe(stopBefore)
    expect(commandDetaches.has('inner-1')).toBe(true)

    expect(await commandDetaches.get('parent-1')!()).toEqual({ id: 'parent-1' })
    expect(built.commandStops.has('inner-1')).toBe(false)
    expect(commandDetaches.has('inner-1')).toBe(false)

    const stopAfter = vi.fn()
    toolHooks.agentOptions?.onCommandStart?.('inner-2', stopAfter)
    expect(built.commandStops.has('inner-2')).toBe(false)

    for (const stop of built.commandStops.values()) stop()
    expect(stopBefore).not.toHaveBeenCalled()
    expect(stopAfter).not.toHaveBeenCalled()

    await pending
    release()
    await vi.waitFor(() => expect(test.view('parent-1')?.status).toBe('done'))
  })
})


/** 防回归：子智能体重试次数走自己的配置（0 = 不限），并把自己的重试帧转发给父流。 */
describe('子智能体重试配置与事件转发', () => {
  it('把独立配置传给子引擎，0 映射为不限次数', async () => {
    modelStream.mockReturnValue(fakeStream('完成') as never)
    await delegate(build({ maxRetries: 7 }), '任务一', 'p1')
    expect(lastEngineOpts.current?.maxRetries).toBe(7)
    await delegate(build({ maxRetries: 0 }), '任务二', 'p2')
    expect(lastEngineOpts.current?.maxRetries).toBe(Infinity)
    // 不传时按缺省 2 次
    await delegate(build(), '任务三', 'p3')
    expect(lastEngineOpts.current?.maxRetries).toBe(2)
  })

  it('转发 request-start 与 retry（保留 message 与 resume）', async () => {
    const built = build()
    modelStream.mockReturnValue({
      ...fakeStream('完成'),
      fullStream: (async function* () {
        yield { type: 'request-start' }
        yield { type: 'text-delta', text: '失败尝试' }
        yield { type: 'retry', attempt: 1, maxRetries: 3, message: '503', resume: true }
        yield { type: 'text-delta', text: '完成' }
        yield { type: 'finish', finishReason: 'stop' }
      })()
    } as never)
    const out = await delegate(built)
    // 转给父上下文的是成功尝试的结论，失败的半截输出不能混进来
    expect(out).toBe('完成')
    const nested = built.events.flatMap((event) =>
      event.type === 'subagent-event' ? [event.event] : []
    )
    expect(nested).toContainEqual({ type: 'request-start' })
    expect(nested).toContainEqual({
      type: 'retry', attempt: 1, maxRetries: 3, message: '503', resume: true
    })
  })
})
