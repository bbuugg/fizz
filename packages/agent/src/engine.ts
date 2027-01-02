/**
 * 内置 agent 引擎的共享类型与流适配：多步执行已统一由 `./pi-engine` 的 `runPiEngine` 驱动。
 * 本文件保留宿主工具并发闸、最终失败判定与引擎选项 / 结果契约。
 */
import { type ToolSet } from '@fizz/plugin'
import type { Message } from '@earendil-works/pi-ai'
import type { AgentStreamEvent } from './types'
import type { AiReasoningEffort } from '@fizz/workspace/model-settings'
import type { LoopGuard } from './loop-guard'
import type { StepTiming } from '@fizz/plugin'
import { streamFailure } from './stream-lifecycle'

/** 一个工具步结束、下一步请求之前：可以改写下一步的 messages（插话注入） */
export interface EngineStepBoundary {
  /** 即将发出去的完整消息数组（含此前所有工具结果） */
  messages: Message[]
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
  messages: Message[]
  usage: unknown
  /** 工具结果不在 input+output 内，需要单独计新增。 */
  toolMessages: Message[]
}

/**
 * 边界回调对下一步的改写。**两个字段都可省**：返回 `void` 与返回空对象等价（什么都不改）。
 *
 * `toolChoice` 目前只用来做一件事：**收尾步钉成纯文本**（`'none'`）。步数预算快用完时，
 * 与其让模型再发起一批工具调用、然后被宿主硬闸停下（用户拿到一个「工具跑完但没下文」
 * 的空回复），不如把最后一步钉死成文本，至少能拿到「做完了什么 / 还差什么」。
 */
export interface EngineStepOverride {
  /** 改写下一步真正发出去的消息（与老行为一致：返回它就会一路带下去） */
  messages?: Message[]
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
  messages: Message[]
  tools: ToolSet
  /** 最大步数（一次请求 + 一轮工具执行 = 1 步） */
  maxSteps: number
  loopGuard?: LoopGuard
  hasPendingSteer?: () => boolean
  abortSignal?: AbortSignal
  modelSettings?: {
    maxOutputTokens?: number
    temperature?: number
    /** Pi thinking level；缺省 = off */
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
  /** 'stop' | 'length' | 'tool-calls' | 'error' | 'other' | 'aborted' …（Fizz 流事件口径） */
  finishReason: string
  /**
   * 本轮实际完成的模型请求数（失败重试不占步数）。
   *
   * 调用方据此判断「是不是撞上了步数上限」—— 只看 `finishReason` 不够：被
   * 宿主硬闸停下的那一步 `finishReason` 是 `'tool-calls'`，而正常跑完的一轮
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
  /** 内容与最终错误展示事件（不含 finish）；最终失败判定以 done 为准。 */
  events: AsyncIterable<AgentStreamEvent>
  /** 流结束（正常 / 中止 / 报错都会 resolve，不会悬挂） */
  done: Promise<AgentEngineResult>
}

/**
 * 主 / 子 Agent 都以最终结果为失败真源；流内 error 仅供展示，不再另存一份失败状态。
 * 调用前先收下 usage、完成必要清理。主动取消交给调用方；空回复、步数与结论回退仍属业务层。
 */
export function assertEngineSucceeded(result: AgentEngineResult, signal: AbortSignal): void {
  if (signal.aborted) return
  const failure = streamFailure(result.finishReason)
  if (failure && !failure.retryable) throw new Error(failure.message)
  if (result.error) throw result.error
  if (failure) throw new Error(failure.message)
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
