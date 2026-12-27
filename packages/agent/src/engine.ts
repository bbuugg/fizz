/**
 * 内置 agent 引擎的共享类型与流适配：多步执行已统一由 `./pi-engine` 的 `runPiEngine` 驱动。
 * 本文件保留单步 AI SDK 流 part 映射、工具并发闸与引擎选项 / 结果契约。
 */
import type { ModelMessage, ToolSet } from 'ai'
import type { AgentStreamEvent, AiReasoningEffort } from '@fizz/contracts/types'
import type { LoopGuard } from './loop-guard'
import type { StepTiming } from '@fizz/plugin'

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
  /** `piTokens` 是否来自可信的原生实测（否则只是估算，由宿主用统一口径重算）。 */
  piMeasured?: boolean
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
