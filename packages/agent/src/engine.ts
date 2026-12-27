/**
 * 内置 agent 的流式引擎：**AI SDK 的 `streamText` + 多步工具循环**，把它的 part 映射成
 * fizz 自己的 `AgentStreamEvent`。
 *
 * 直接用 AI SDK 的 part 契约（`text-delta` / `tool-call` / `finish-step` …）：
 * 字段名稳定、没有额外的 `payload` 包装，所以「字段写错 → 静默失效」这类问题只可能
 * 出在本文件的一处映射里（`adaptStreamPart`），排查成本最低。
 *
 * 本文件只负责「跑一轮、吐事件」，不碰领域逻辑（压缩、插话、用量记账都在 `agent.ts`）。
 */
import {
  streamText,
  type LanguageModel,
  type ModelMessage,
  type ToolSet
} from 'ai'
import type { AgentStreamEvent, AiReasoningEffort } from '@fizz/contracts/types'
import { randomUUID } from 'node:crypto'
import { guardStream, LoopGuard } from './loop-guard'
import { interruptibleStream } from './stream-lifecycle'
import { withoutLoopHint } from './step-context'
import { emitCurrentTrace, currentPluginCallContext, withPluginCallContext, type StepTiming } from '@fizz/plugin'

/** 一个工具步结束、下一步请求之前：可以改写下一步的 messages（插话注入） */
export interface EngineStepBoundary {
  /** 即将发出去的完整消息数组（含此前所有工具结果） */
  messages: ModelMessage[]
  /** 已经跑完的步数（0 = 第一次请求之前） */
  stepNumber: number
  /** 上一步请求 + 输出的原始测量，含工具结果；与当前消息版本显式关联。 */
  measurement?: EngineContextMeasurement
  /** Pi 原生投影的用量，包含最后一次有效 usage 之后的工具结果。 */
  piTokens?: number
  /** 上一步从实际请求前到本批工具全部结束的墙钟测量。 */
  previousStep?: StepTiming
}

export interface EngineContextMeasurement {
  messages: ModelMessage[]
  usage: unknown
  /** 原生 Pi 最后一步的实测用量与未计入请求的工具结果。 */
  piTokens?: number
  /** 工具结果不在 input+output 内，需要单独计新增。 */
  toolMessages: ModelMessage[]
}

/**
 * 边界回调对下一步的改写。**两个字段都可省**：返回 `void` 与返回空对象等价（什么都不改）。
 *
 * `toolChoice` 目前只用来做一件事：**收尾步钉成纯文本**（`'none'`）。步数预算快用完时，
 * 与其让模型再发起一批工具调用、然后被 `stepCountIs` 硬停（用户拿到一个「工具跑完但没下文」
 * 的空回复），不如把最后一步钉死成文本，至少能拿到「做完了什么 / 还差什么」。
 */
export interface EngineStepOverride {
  /** 改写下一步真正发出去的消息（与老行为一致：返回它就会一路带下去） */
  messages?: ModelMessage[]
  /**
   * 下一步的工具选择策略。`'none'` = 这一步禁止调工具（只给收尾步用）。
   *
   * ⚠️ 个别第三方兼容网关不认 `tool_choice: "none"`（会 400）。真撞上就把
   * `agent.ts` 里那个 `FORCE_FINAL_TEXT_STEP` 关掉 —— 提醒照旧生效，只是不再硬钉。
   */
  toolChoice?: 'none'
}

export interface AgentEngineOptions {
  model: LanguageModel
  system: string
  messages: ModelMessage[]
  tools: ToolSet
  /** 最大步数（一次请求 + 一轮工具执行 = 1 步） */
  maxSteps: number
  loopGuard?: LoopGuard
  hasPendingSteer?: () => boolean
  abortSignal?: AbortSignal
  modelSettings?: {
    maxOutputTokens?: number
    temperature?: number
    /** AI SDK 顶层 `reasoning` 档位；缺省 = 不传（跟随模型） */
    reasoningEffort?: AiReasoningEffort
  }
  /**
   * 同时执行的工具调用上限。模型一批并行下发 tool-call 时，全放开会把彼此的
   * 命令 / 输出拖到超时（`run_command` 尤其明显）。
   */
  toolCallConcurrency?: number
  onStepBoundary?: (
    ctx: EngineStepBoundary
  ) => Promise<EngineStepOverride | void> | EngineStepOverride | void
}

export interface AgentEngineResult {
  /** 'stop' | 'length' | 'tool-calls' | 'error' | 'other' | 'aborted' …（AI SDK 原值） */
  finishReason: string
  /**
   * 本次尝试实际跑完的步数（数 `finish-step`）。
   *
   * 调用方据此判断「是不是撞上了步数上限」—— 只看 `finishReason` 不够：被
   * `stepCountIs` 停下的那一步 `finishReason` 是 `'tool-calls'`，而正常跑完的一轮
   * 最后一步也可能是 `'tool-calls'`（工具跑完、模型还想继续但循环自然结束）。
   */
  steps: number
  loopStop?: LoopGuard['stop']
  /** 整轮累计（多步相加） */
  totalUsage?: unknown
  /** **最后一步**的 usage —— 它才是「当前上下文有多大」 */
  lastStepUsage?: unknown
  contextMeasurement?: EngineContextMeasurement
  error?: unknown
}

export interface AgentEngine {
  /** 内容事件流（不含 finish / error：那两个由调用方按自己的口径发） */
  events: AsyncIterable<AgentStreamEvent>
  /** 流结束（正常 / 中止 / 报错都会 resolve，不会悬挂） */
  done: Promise<AgentEngineResult>
}

/** 把 tool 的 execute 套一层信号量：并发超限就排队，不改变返回值 */
export function limitToolConcurrency(tools: ToolSet, limit: number): ToolSet {
  if (!Number.isFinite(limit) || limit <= 0) return tools
  let active = 0
  const waiting: Array<() => void> = []
  const acquire = (): Promise<void> => {
    if (active < limit) {
      active += 1
      return Promise.resolve()
    }
    return new Promise<void>((resolve) =>
      waiting.push(() => {
        active += 1
        resolve()
      })
    )
  }
  const release = (): void => {
    active -= 1
    const next = waiting.shift()
    if (next) next()
  }
  const out: ToolSet = {}
  for (const [name, tool] of Object.entries(tools)) {
    const execute = (tool as { execute?: (...args: unknown[]) => unknown }).execute
    if (typeof execute !== 'function') {
      out[name] = tool
      continue
    }
    out[name] = {
      ...tool,
      execute: async (...args: unknown[]) => {
        await acquire()
        try {
          const signal = (args[1] as { abortSignal?: AbortSignal } | undefined)?.abortSignal
          signal?.throwIfAborted()
          return await execute(...args)
        } finally {
          release()
        }
      }
    } as ToolSet[string]
  }
  return out
}

/** 把 AI SDK 的一个 fullStream part 折成 fizz 的事件；不是内容就返回 null */
export function adaptStreamPart(part: unknown): AgentStreamEvent | null {
  if (!part || typeof part !== 'object') return null
  const p = part as Record<string, unknown>
  const type = typeof p.type === 'string' ? p.type : ''
  const text = (v: unknown): string => (typeof v === 'string' ? v : '')
  switch (type) {
    case 'text-delta':
      return { type: 'text-delta', delta: text(p.text) }
    case 'reasoning-delta':
      return { type: 'reasoning-delta', delta: text(p.text) }
    /**
     * 入参开始流式生成：只有 id + 工具名，还没有内容。转成一条空增量 ——
     * 卡片据此**先建出来**，标题马上是对的（否则要等完整 tool-call，卡片会先显示
     * 一会儿「工具调用」）。
     */
    case 'tool-input-start':
      return {
        type: 'tool-call-delta',
        toolCallId: text(p.id) || text(p.toolCallId),
        ...(text(p.toolName) ? { toolName: text(p.toolName) } : {}),
        inputTextDelta: ''
      }
    case 'tool-input-delta':
      return {
        type: 'tool-call-delta',
        toolCallId: text(p.id) || text(p.toolCallId),
        inputTextDelta: text(p.delta)
      }
    case 'tool-call':
      return {
        type: 'tool-call',
        toolCallId: text(p.toolCallId) || text(p.id),
        toolName: text(p.toolName),
        input: p.input ?? p.args ?? null
      }
    case 'tool-result':
      return {
        type: 'tool-result',
        toolCallId: text(p.toolCallId) || text(p.id),
        toolName: text(p.toolName),
        output: p.output
      }
    /** 工具自己抛错：仍然要落一条 result（带 isError），否则卡片永远转圈 */
    case 'tool-error':
      return {
        type: 'tool-result',
        toolCallId: text(p.toolCallId) || text(p.id),
        toolName: text(p.toolName),
        output: errorText(p.error),
        isError: true
      }
    case 'error':
      return { type: 'error', message: errorText(p.error) }
    default:
      return null
  }
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message
  if (typeof err === 'string') return err
  try {
    return JSON.stringify(err) ?? String(err)
  } catch {
    return String(err)
  }
}

/**
 * 起一轮。调用方 `for await` 消费 `events`，结束后 `await done` 拿收尾信息。
 *
 * 时序要点：
 * - `prepareStep` 在**每次请求之前**调用（含第一次，stepNumber=0），返回值里的 `messages`
 *   就是下一步真正发出去的内容 —— 插话注入挂在这里；
 * - `prepareStep` **只在「还有下一步」时才会被调**，不需要额外的 `isFinal` 判断；
 * - `finish` / `finish-step` part 带 usage：前者是整轮累计，后者是单步 —— 别混用。
 */
export function runEngine(opts: AgentEngineOptions): AgentEngine {
  const engineId = randomUUID()
  let stepNumberForTrace = 0
  let firstOutput = false
  let stepStartedAt = performance.now()
  let toolTimings: StepTiming['tools'] = []
  let previousStep: StepTiming | undefined
  const limited = limitToolConcurrency(opts.tools, opts.toolCallConcurrency ?? 0)
  const tools: ToolSet = {}
  // 计时包在并发闸外：耗时包含排队、审批和执行。用调用 ID 标识，不能按工具名配对。
  for (const [name, tool] of Object.entries(limited)) {
    const execute = tool.execute
    if (typeof execute !== 'function') {
      tools[name] = tool
      continue
    }
    tools[name] = {
      ...tool,
      execute: async (input, context) => {
        const startedAt = performance.now()
        const records = toolTimings
        const record = { toolCallId: context?.toolCallId ?? '', toolName: name, durationMs: 0, failed: false }
        records.push(record)
        emitCurrentTrace('tool-execute-start', { engineId, step: stepNumberForTrace, toolCallId: record.toolCallId, toolName: name })
        const parent = currentPluginCallContext()
        try {
          return await withPluginCallContext({ ...parent, ...(parent?.trace ? {
            trace: { ...parent.trace, parentToolCallId: record.toolCallId }
          } : {}) }, () => execute(input, context))
        } catch (error) {
          record.failed = true
          throw error
        } finally {
          record.durationMs = Math.max(0, performance.now() - startedAt)
          emitCurrentTrace('tool-execute-end', { engineId, step: stepNumberForTrace, ...record })
        }
      }
    } as ToolSet[string]
  }
  let requestMessages = opts.messages
  let contextMeasurement: EngineContextMeasurement | undefined

  const guard = opts.loopGuard ?? new LoopGuard()
  const stream = guardStream(guard, opts.maxSteps, opts.abortSignal, opts.hasPendingSteer)
  const result = streamText({
    model: opts.model,
    system: opts.system,
    messages: opts.messages,
    tools,
    /**
     * 关掉 AI SDK 自己的重试（它默认 `maxRetries = 2`，即单条请求内部再打 3 次）。
     *
     * 两套计数器互不相干，而用户只看得见设置页那一个 —— 设成 20，界面里照样会冒出一句
     * 写死次数的 `Failed after 3 attempts. Last error: …`；更糟的是外层每重试一次、
     * 内部又暗打 3 次，真实请求数是两层**相乘**（并发满时越重试越堵）。
     *
     * 重试权统一收在 `runAgent` 的外层循环（`RunAgentOptions.maxRetries`）：那里会发
     * `retry` 事件、按退避等待，并决定这次是**断点续跑**（有步边界）还是整轮重来。
     * 设置页的数字因此是唯一权威，日志里也只剩一套重试。
     *
     * 只在这一处关：`context.ts` 的压缩摘要与 `subagents.ts` 的子 run 是**独立请求**，
     * 没有外层循环接手重试，留着 AI SDK 的默认重试更划算。
     */
    maxRetries: 0,
    stopWhen: stream.stopWhen,
    abortSignal: stream.abortSignal,
    ...(opts.modelSettings
      ? {
          ...(opts.modelSettings.maxOutputTokens !== undefined
            ? { maxOutputTokens: opts.modelSettings.maxOutputTokens }
            : {}),
          ...(opts.modelSettings.temperature !== undefined
            ? { temperature: opts.modelSettings.temperature }
            : {}),
          ...(opts.modelSettings.reasoningEffort !== undefined
            ? { reasoning: opts.modelSettings.reasoningEffort }
            : {})
        }
      : {}),
    onStepEnd: (step) => {
      guard.recordStep(step.content)
      emitCurrentTrace('step-end', {
        engineId, step: stepNumberForTrace, durationMs: Math.max(0, performance.now() - stepStartedAt),
        usage: step.usage, finishReason: step.finishReason
      })
      previousStep = {
        durationMs: Math.max(0, performance.now() - stepStartedAt),
        tools: toolTimings.map((tool) => ({ ...tool }))
      }
      contextMeasurement = {
        messages: [...requestMessages, ...step.response.messages],
        usage: step.usage,
        toolMessages: step.response.messages.filter((message) => message.role === 'tool')
      }
    },
    prepareStep: async ({ messages, stepNumber }) => {
      const clean = withoutLoopHint(messages)
      const next = await opts.onStepBoundary?.({
        messages: clean,
        stepNumber,
        measurement: contextMeasurement,
        ...(previousStep ? { previousStep } : {})
      })
      requestMessages = guard.prepare(next?.messages ?? clean)
      // 压缩 / 插话 / 插件准备不冒充模型请求耗时；它们仍计入整轮经过时间。
      stepStartedAt = performance.now()
      stepNumberForTrace = stepNumber
      firstOutput = false
      emitCurrentTrace('step-start', { engineId, step: stepNumber, model: typeof opts.model === 'string' ? opts.model : opts.model.modelId })
      toolTimings = []
      if (!next && requestMessages === messages) return undefined
      return {
        ...(next?.messages || requestMessages !== messages ? { messages: requestMessages } : {}),
        ...(next?.toolChoice ? { toolChoice: next.toolChoice } : {})
      }
    }
  })

  let finishReason = 'other'
  /** 已跑完的步数：每来一个 `finish-step` 就 +1（撞没撞上限全靠它，见 `AgentEngineResult.steps`） */
  let steps = 0
  let totalUsage: unknown
  let lastStepUsage: unknown
  let error: unknown
  let settle!: (result: AgentEngineResult) => void
  const done = new Promise<AgentEngineResult>((resolve) => {
    settle = resolve
  })

  /**
   * `done` 在生成器的 `finally` 里收尾：调用方可能中途 `break`（用户停止 / 看门狗），
   * 那时生成器会被 `return()`，finally 照常执行。
   *
   * ⚠️ 不能让 `done` 自己再 `for await` 一遍同一个流 —— 两个消费者会把事件对半分。
   * 也不能 `await result.finishReason`：流没跑完时它可能永远不 resolve。
   */
  /**
   * `FIZZ_DEBUG_CHUNKS=1`：把**本次出现过的 part 类型**逐个打一次（附原始片段）。
   *
   * 排障用。认不出来的类型在这里会露出来 —— 否则某个内容没渲染时，只能靠猜是「上游没发」
   * 还是「我们没认出来」。只在首次出现时打，避免流式期间刷屏。
   */
  const debugParts = process.env.FIZZ_DEBUG_CHUNKS === '1'
  const seenPartTypes = new Set<string>()

  async function* generate(): AsyncGenerator<AgentStreamEvent> {
    try {
      for await (const part of interruptibleStream(result.fullStream, stream.abortSignal)) {
        const p = part as Record<string, unknown>
        if (!firstOutput && ['text-delta', 'reasoning-delta', 'tool-input-delta', 'tool-call'].includes(String(p.type))) {
          firstOutput = true
          emitCurrentTrace('step-first-output', { engineId, step: stepNumberForTrace, latencyMs: Math.max(0, performance.now() - stepStartedAt) })
        }
        if (debugParts && typeof p.type === 'string' && !seenPartTypes.has(p.type)) {
          seenPartTypes.add(p.type)
          console.log(
            '[chunk] 首次出现的 part 类型：' + p.type + ' ' + JSON.stringify(part).slice(0, 300)
          )
        }
        if (p.type === 'finish-step') {
          steps += 1
          // 单步 usage：最后一次请求的那个才是「当前上下文有多大」
          if (p.usage) lastStepUsage = p.usage
          stream.finishStep(p.usage)
          if (typeof p.finishReason === 'string') finishReason = p.finishReason
          continue
        }
        if (p.type === 'finish') {
          if (p.totalUsage) totalUsage = p.totalUsage
          if (typeof p.finishReason === 'string') finishReason = p.finishReason
          continue
        }
        if (p.type === 'abort') {
          finishReason = 'aborted'
          continue
        }
        const event = adaptStreamPart(part)
        if (!event) continue
        if (event.type === 'text-delta') {
          const delta = stream.text(event.delta)
          if (stream.interrupted) {
            finishReason = 'stop'
            if (delta) yield { ...event, delta }
            break
          }
        }
        if (event.type === 'error') error = p.error ?? event.message
        yield event
      }
    } catch (err) {
      error = err
      throw err
    } finally {
      if (opts.abortSignal?.aborted && finishReason === 'other') finishReason = 'aborted'
      settle({ finishReason, steps, totalUsage: totalUsage ?? stream.usage, lastStepUsage, contextMeasurement, error,
        ...(guard.stop ? { loopStop: guard.stop } : {}) })
    }
  }

  return { events: generate(), done }
}
