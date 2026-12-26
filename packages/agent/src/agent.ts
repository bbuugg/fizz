/**
 * 对话编排（直接基于 AI SDK 的 `streamText`，多步循环在 `./engine`）。
 *
 * 全链路只有**一个消息形状**（`ModelMessage`）：历史转换、token 估算、
 * 插话注入都作用在它上面；对外仍产出 `AgentStreamEvent`，三端渲染逻辑不变。
 *
 * 与桌面端保持一致的关键点：
 * - 系统提示词与工具集是同一份（./prompt 与 ./tools），技能也是同一套渐进式披露；
 * - 历史消息用同一份 `toModelMessages` 转（原生 tool-call/tool-result，不压成文本）；
 * - 事件仍产出桌面端同款的 `AgentStreamEvent`，所以三个端的消息渲染逻辑可以一致。
 */
import {
  estimateBaseTokens,
  estimateMessagesTokens,
  contextUsed,
  contextEnvironmentDigest,
  contextMessagesDigest,
  measuredContextTokens,
  reuseContextMeasurement,
  defaultContextWindowFromEnv
} from './context'
import {
  compactContext,
  compactionTailBudget,
  compactionTargetTokens,
  compactionThresholdTokens,
  shouldCompact,
  type CompactResult
} from './compaction'
import {
  createAppContext,
  HOOKS,
  HooksService,
  hookValue,
  PromptService,
  ToolsService,
  ModelsService,
  SpeechService,
  TtsService,
  WorkspaceService,
  currentPluginCallContext,
  withPluginCallContext
} from '@fizz/plugin'
import {
  MAX_STEPS,
  attachmentParts,
  buildAgentSystemPrompt,
  createInlineBudget,
  stepBudgetRemaining,
  modelUserMessageIds,
  toModelMessageGroups,
  type AgentPromptMode,
  type ResolveAttachment
} from './prompt'
import { compactionSummaryMessage } from './model-messages'
import { applyStepContext } from './step-context'
import type { StepContextInput, StepTiming } from '@fizz/plugin'
import {
  fileToolsPlugin,
  rawToolsPlugin,
  webToolsPlugin,
  wrapToolsWithApproval,
  wrapToolsWithHooks,
  type MountedPlugin
} from './plugins'
import {
  buildDelegationTools,
  makeDelegationStats,
  type SubagentId,
  type SubagentImageSources
} from './subagents'
import type { AgentTaskBridge } from './task-bridge'
import { runEngine } from './engine'
import { LoopGuard } from './loop-guard'
import { mergeRawUsage, normalizeUsage, type RawUsage } from './usage'
export type { RawUsage } from './usage'
import type { LoopGuardSettings } from '@fizz/contracts'
import { resolveModel } from './resolve-model'
import { agentLog } from './log'
import { isEmptyStreamOutputError, isRetryableNetworkError, retryDelayMs, sleepWithSignal } from './retry'
import { resolveMaxRetries, resolveToolCallConcurrency } from '@fizz/contracts/agent-api'
import {
  resolveModelSettings,
  withModelApiStyle,
  type AgentStopInfo
} from '@fizz/contracts/types'
import type { SandboxMode, WorkspaceBackend } from '@fizz/contracts/workspace'
import { getLanguage } from '@fizz/i18n'
import { I18nService, LocaleService } from '@fizz/plugin'
import type {
  Context,
  PluginCallContext,
  ToolAnnotation,
  ToolAnnotationInput,
  TurnFinishPayload,
  TurnStartPayload
} from '@fizz/plugin'
import type {
  AgentChatMessage,
  HistoryReceipt,
  AgentConfirmInput,
  AgentStreamEvent,
  AgentWorkspace,
  AiModelConfig,
  AiPermissionMode,
  AiReasoningEffort,
  CommandSandboxMode,
  RunAgentResult,
  SubagentDefinition,
  SubagentTurnUsage,
  TurnUsage
} from '@fizz/contracts/types'
import type { SkillInfo } from '@fizz/skills'
import { historyEvidence, type AdoptCommandRequest, type HistoryEvidence } from '@fizz/tools'
import { historyTools } from '@fizz/mcp/history'

// 这两个形状下沉到了 contracts（@fizz/acp 的 acp.ts 也要用），这里转出保持原公开 API 不变
export type { AgentConfirmInput, RunAgentResult } from '@fizz/contracts/types'

export interface RunAgentOptions {
  /** 同会话完整原文，只供证据回溯；模型请求仍使用 history。 */
  evidenceHistory?: AgentChatMessage[]
  /** 仅由会话宿主开启，独立助手、定时任务不默认获得回溯工具。 */
  historyMcp?: boolean
  /**
   * 这一轮的作用域：绑定工作区的会话，或跨项目的全局会话（助手）。
   *
   * 运行时内部统一解析成 `AgentWorkspace`（global 的 `path` 为空串），
   * 所以调用方不再需要为了复用运行时伪造一个空工作区。
   */
  scope: AgentScope
  /**
   * 工作区后端（本地 / 远端）。不传 = 按 `workspace.path` 现建本地后端（行为与从前一致）。
   * 远端工作区由服务端注入 SSH 后端。
   */
  workspaceBackend?: WorkspaceBackend
  /** 本轮输出 token 上限；后台长任务用它收紧剩余预算。 */
  maxOutputTokens?: number
  history: AgentChatMessage[]
  model: AiModelConfig
  skills: SkillInfo[]
  permissionMode?: AiPermissionMode
  /**
   * 内置 Agent 的思考强度（AI SDK 顶层 `reasoning`）。缺省 = 不传，跟随模型默认；
   * 只有服务端按会话解析到非空档位时才传。
   */
  reasoningEffort?: AiReasoningEffort
  /**
   * 运行中实时读取权限档（优先于 `permissionMode`）。
   *
   * 工具集一轮建一次，静态 `permissionMode` 会把权限快照死在整轮里 —— 用户在一轮
   * 中途切换权限（确认 ↔ 完全访问）时下一轮才生效。传本 getter，闸门就**每次工具
   * 调用现取**，中途切换立刻生效。server 传 `() => run.permissionMode`（改档端点在
   * 运行中改的就是这个字段）。不传 = 退回静态快照（行为与从前一致）。
   */
  getPermissionMode?: () => AiPermissionMode
  /**
    * 命令沙箱开关（设置 → AI → 偏好，默认 `off`）。开启后 `run_command`（前台与后台）经平台
   * 沙箱执行，只允许写工作区与临时目录；拿不到后端时**命令不执行**（fail closed）。
   * 只作用于本地工作区。
   */
  sandboxMode?: CommandSandboxMode
  /**
   * 装配这一轮的静态部分（系统提示词 + 工具集）。
   *
   * 不传 = `assembleStandard`（内置文件 / 联网工具 + 工作区版提示词）。
   * 传了就必须自己给出完整的 `instructions` 与 `plugins` —— 运行时**只做挂载**，
   * 不会偷偷再挂一份工作区工具。
   *
   * 这是**唯一**的装配入口：不再有「传个 setup 对象就绕开审批壳 / 钩子 / 提示词渲染」
   * 的旁路，助手与主会话走同一条管线。
   */
  assemble?: (deps: AgentAssemblyDeps) => AgentAssembly | Promise<AgentAssembly>
  /**
    * confirm 模式下执行破坏性操作（run_command）前的请示。
   *
   * ⚠️ **不传就等于 full**：`buildAgentTools` 里 `needConfirm = 权限是 confirm && 有回调`，
   * 所以调用方必须真的提供一个会等待用户的回调（桌面端走 IPC、服务端走 SSE+POST、
   * CLI 走 readline），否则「确认模式」只是名义上的。
   */
  requestConfirm?: (req: AgentConfirmInput) => Promise<boolean>
  /**
    * 命令停止表（toolCallId → 只停那一条 run_command 的 stop）。调用方创建
   * （server 挂在 run 上：`run.commandStops`），runAgent 往里面登记 / 注销；
   * `POST /api/chat/command/stop` 与服务端外部的停止按钮命中它。不传 = 没有
   * 单条停止能力（与从前逐字节一致）。
   */
  commandStops?: Map<string, () => void>
  /**
   * 单条命令 / 子智能体转后台控制表（toolCallId → detach()）。server 挂在 run 上，
   * `POST /api/chat/command/detach` 命中它。不传 = 没有转后台能力。
   */
  commandDetaches?: Map<string, () => Promise<{ id: string } | null>>
  /**
   * 本地工作区前台命令超时 / 手动转后台时的进程接管通道（见 `@fizz/tools` 的
   * `onAdoptCommand`）。server 注入：把仍在跑的进程登记成后台任务；不传 = 超时即杀。
   */
  onAdoptCommand?: (req: AdoptCommandRequest) => Promise<{ id: string }>
  /** 统一任务桥接：子智能体 + 后台命令共用任务登记表与 `task_*` 工具族 */
  taskBridge?: AgentTaskBridge
  /**
    * 后台命令登记：`run_command` 带 `runInBackground` 时调它，拿到任务 id。
   *
   * 由 server 注入（它持有任务登记表，也知道这条命令属于哪个会话）；不传 = 不提供
   * 后台执行（工具会如实回绝）。进程归登记表持有，本轮的 signal / 超时都打不到它。
   */
  onBackgroundCommand?: (req: {
    command: string
    cwd: string
    title: string
    /** 发起这条命令的工具调用 id（宿主可用作后台任务 id，与子智能体一致） */
    toolCallId?: string
    /** 本次该用的沙箱档（含提权结果）；不传 = 调用方按自己的偏好解析 */
    sandboxMode?: SandboxMode
  }) => Promise<{ id: string }>
  signal?: AbortSignal
  /**
   * 运行中插话（steer）的收件箱轮询：每个迭代边界（一次 LLM 调用 + 其工具执行完成）
   * 调一次，返回一条就消费一条（调用方自行 shift）。返回 null = 没有插话。
   *
   * 消费到的插话会作为一条 user 消息追加进下一步的 messages（`prepareStep` 的返回值），
   * 模型因此接着干活；广播出去的那条与落盘历史保持用户原话。
   * 只有内置后端会传（ACP 是外部 agent，协议给不了插话）。
   */
  pollSteer?: () => Promise<AgentChatMessage | null>
  hasPendingSteer?: () => boolean
  loopGuard?: LoopGuardSettings
  /**
   * 附件读取策略：统一以内联 base64 发送，读取失败时附一行说明。
   * server 注入 `createAttachmentResolver`；容器使用宿主已内联的 data URL。
   */
  resolveAttachment?: ResolveAttachment
  /**
   * 额外注入的工具（工具名 → VercelTool），合并进 `buildAgentTools` 之上。
   * 用来挂 transport 无关但与用户交互挂钩的工具 —— 最典型的是
   * `ask`（server 端用它把提问推成本地 SSE 通道）。
   * 桌面端这里传空，它自己用 `buildAgentTools` + `buildAskFollowupTool`。
   */
  extraTools?: Record<string, unknown>
  /**
   * 额外挂载的插件（`@fizz/plugin` 的 Plugin）。
   *
   * 与 `extraTools` 的分工：`extraTools` 是「一批现成工具」的旧通道（transport 相关、
   * 与用户交互挂钩的），`plugins` 是「带生命周期、可注册工具 / 提示词 / 钩子」的新通道。
   * 两者最终都进同一个工具注册表，同名冲突按 priority 规则处理（见 `@fizz/plugin`）。
   * 挂载顺序：内置文件工具 → extraTools → plugins → web_fetch / screenshot。
   */
  plugins?: MountedPlugin[]
  /**
   * 模型请求失败后的自动重试次数（**0 = 不限制**，一直重试）。缺省 = `DEFAULT_MAX_RETRIES`。
   *
   * 只对**可重试的这一次请求**生效（网络中断 / 上游空响应，见 ./retry）。重来方式看有没有
   * 断点：
   * - 已经跑完若干步（工具执行过、走到了步边界）→ **断点续跑**：从失败的那一步接着发请求，
   *   已完成的工具不会重跑，所以这种情况也照样重试；
   * - 没有断点（第一步就失败）→ 整轮重来，但因为会重复文件写入 / 命令等副作用，**执行过
   *   工具的尝试不重试**。
   */
  maxRetries?: number
  /**
   * 同一批 tool-call 最多同时执行几个（1 = 串行）。
   * 缺省 = `DEFAULT_TOOL_CALL_CONCURRENCY`；服务端把设置页里的偏好按轮传进来。
   */
  toolCallConcurrency?: number
  /** 只读诊断坐标，不进入模型消息。 */
  traceTarget?: import('@fizz/contracts').AgentTraceTarget
  /** 每条流事件（已经转成桌面端同款的 AgentStreamEvent） */
  onEvent?: (event: AgentStreamEvent) => void
  /**
   * 这个模型的**上下文窗口**（token，见 `AiModelEntry.contextWindow`）。
   *
   * 由调用方按「会话选中的模型」解析好传进来（contracts 的 `resolveContextWindow`）——
   * 本包不碰领域配置。不传 = 默认 200k（`DEFAULT_CONTEXT_WINDOW`）。
   */
  contextWindow?: number
  /**
   * 运行中**现取**的窗口，优先于 {@link contextWindow}。
   *
   * 给「用户在模型面板里调上下文窗口后立即生效」用：服务端把一条 run 的活窗口放在
   * getter 后面，压缩触发线 / 目标 / `context-usage.size` 都在用到的那一刻现取 —— 下一个
   * 工具步骤边界就按新窗口判断，不必等这一轮结束后下一轮才生效。
   *
   * 不传时行为完全同以前（用静态 `contextWindow`，再退回默认 200k）。
   */
  getContextWindow?: () => number
  /** 追加在系统提示词末尾的调用方专属说明。 */
  extraPrompt?: string
  /**
   * 覆盖本轮的最大步数（工具循环上限）。缺省 = `MAX_STEPS`。
   * 子智能体调用方可用它收紧单任务步数。
   */
  maxSteps?: number
  /**
   * 触发压缩的窗口占用百分比（50..95，缺省 80）。由设置页偏好按轮传入。
   */
  compactionThreshold?: number
  /** 压缩后的目标占窗口比例，默认 65%，且不会超过触发阈值。 */
  compactionTarget?: number
  /** 摘要生成 token 上限，默认 2048。 */
  compactionMaxOutputTokens?: number
  /** 压缩后估算安全余量，默认 1024。 */
  compactionSafetyMargin?: number
  /**
   * 子智能体空闲看门狗（毫秒）：父 agent 派活后多久没有任何子智能体事件就中止整轮；
   * 0 = 关闭。缺省 120000（设置 → 子智能体）。
   */
  subagentIdleTimeoutMs?: number
  /**
   * 本轮是否已经压缩过、且不该再压（断点续跑时从外部带上）。普通调用不需要传。
   * 运行中的「压过之后能不能再压」由 `compactedTo` 判，不走这个开关。
   */
  compactedThisTurn?: boolean
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}


/**
 * 一次尝试里「重发同一条请求通常能成功」的错误：网络中断 **或** 上游返回了空响应
 * （`runAgent` 按 `finishReason === 'other'` + 零内容合成，见 ./retry 的两条判定）。
 */
function isRetryableAttemptError(err: unknown): boolean {
  return isRetryableNetworkError(err) || isEmptyStreamOutputError(err)
}

/**
 * 一次尝试「整体失败」时抛出的错误：`message` 是给用户看的那一句，另标一个可重试位。
 *
 * 为什么自己造一条而不是复用 `isEmptyStreamOutputError` 的文案匹配：流内已经报过错时，
 * 文案是上游原文（形如 `AI_APICallError: concurrency reached, current: 11, limit: 10`），
 * 既不含 `finishReason "other"`
 * 也不带 `isRetryable` —— 但性质与「静默空响应」完全一样：**同一条请求重发通常就有内容**。
 * 把这件事标在位上是同一个判定的两种写法，比匹配文案稳（文案一改就静默失效）。
 * `isRetryableNetworkError` 认这个位（APICallError 也用它）。
 */
function attemptFailure(message: string): Error {
  const err = new Error(message)
  ;(err as Error & { isRetryable?: boolean }).isRetryable = true
  return err
}

/**
 * 一次尝试发给引擎的消息数组（AI SDK 的 `ModelMessage[]`）。
 *
 * 单独起个名字是为了让「断点续跑」的缓存有准确的类型：它存的就是边界那一刻的**完整**
 * 消息数组（历史 + 本轮已完成步骤的 assistant / tool 消息），下次尝试原样发出去。
 */
type EngineMessages = Parameters<typeof runEngine>[0]['messages']

/**
 * 最后一步是否**钉成纯文本**（`toolChoice: 'none'`）。
 *
 * 开着时，剩余步数只剩 1 的那一步不允许再调工具，模型只能把结论写出来 —— 用户至少能
 * 拿到「做完了什么 / 还差什么」，而不是「工具卡都跑完了，然后没有下文」。
 *
 * ⚠️ 这是唯一需要为兼容性关掉的地方：极个别第三方兼容网关不认 `tool_choice: "none"`
 * 会直接 400。关掉它只是退回老行为（模型可能再调一次工具然后被硬停），提醒照旧生效。
 */
const FORCE_FINAL_TEXT_STEP = true

/**
 * 相邻两个输出增量的间隔超过这么久，就认为模型**没在吐字**（工具执行、等审批、
 * 网络空窗），这一段不计入生成窗口。
 *
 * 为什么是 1 秒：正常流式下一帧是几十毫秒级（思考 / 工具入参增量同频，见
 * `INPUT_DELTA_FLUSH_MS`），慢模型单 token 也就几百毫秒；而一次工具执行、一条
 * run_command 命令、一次审批等待都是秒级起步。1s 既留得住慢模型的真实吐字间隔，
 * 又能把工具空窗整段剔掉。
 */
const TPS_IDLE_GAP_MS = 1000

/**
 * TPS 的**生成窗口**（毫秒）：只累计「有输出增量」的时间片。
 *
 * 为什么不能拿「首字 → 结束」的墙钟当分母：那一整段里夹着工具执行、等审批的网络空窗。
 * 一轮十几次工具调用的轮次光工具就几十秒，全算进分母会把速度压到个位数 ——
 * 那个数字既不反映模型吐字快慢，也没法在轮次之间横向比较（工具越多越"慢"）。
 */
export interface TurnGenClock {
  /** 已累计的生成毫秒数 */
  genMs: number
  /** 上一个输出增量的时刻（null = 本轮还没出过字） */
  lastAt: number | null
}

export function createTurnGenClock(): TurnGenClock {
  return { genMs: 0, lastAt: null }
}

/**
 * 记一个输出增量：只有「距上一帧足够近」的那段间隔才计入生成时间。
 *
 * - 第一帧只记时刻 —— 首字延迟（TTFT）本来就不该进分母；
 * - 空窗（间隔 > `idleGapMs`）整段丢弃，下一帧从零重新起算。
 *
 * 于是累计值 ≈ 「模型真正在吐 token 的总时长」。跨尝试（重试 / 断点续跑）共用同一个
 * clock 就是整轮的窗口 —— 分子也是跨尝试累加的，两边口径一致。
 */
export function markTurnOutputDelta(
  clock: TurnGenClock,
  now: number,
  idleGapMs: number = TPS_IDLE_GAP_MS
): void {
  const prev = clock.lastAt
  clock.lastAt = now
  if (prev === null) return
  const gap = now - prev
  // `gap <= 0` 是时钟回拨 / 同一毫秒两帧：不计，但不能负着累
  if (gap > 0 && gap <= idleGapMs) clock.genMs += gap
}

/**
 * 这个事件算不算「模型在吐 token」—— 只认模型自己生成的增量。
 *
 * 刻意排除的几类：
 * - `tool-result` / `tool-output-delta`：**工具自己**在产出（run_command 的 stdout 能流几十秒），
 *   它不是模型的生成速度，计进去分母就又被工具时长污染；
 * - `file-part` / `subagent-*`：不是本轮主模型吐的字（子智能体的 token
 *   单独记在 `TurnUsage.subagents`，不并进父的 outputTokens），分子没有它们，分母也不能有；
 * - 空串增量：上游常先发一帧 `delta: ''` 占位（`tool-call-delta` 的「开始流式生成」
 *   那一帧也只有 id 没有内容），它不是内容，认了会把窗口撑大。
 *
 * 完整 `tool-call` 也算一帧：有的上游不发增量，那时它是模型吐过字的唯一证据。
 */
export function isOutputDelta(event: AgentStreamEvent): boolean {
  switch (event.type) {
    case 'text-delta':
    case 'reasoning-delta':
      return event.delta.trim() !== ''
    case 'tool-call-delta':
      return event.inputTextDelta !== ''
    case 'tool-call':
      return true
    default:
      return false
  }
}

/**
 * 把原始用量 + 计时折成对外展示的统计（TPS = 整轮输出 tokens ÷ 生成窗口）。
 *
 * `contextTokens` 是**本轮最后一次请求**的上下文大小（pi 的 `calculateContextTokens` =
 * 最后一步上游上报的 `input + output`），见 `TurnUsage.contextTokens` 的说明
 * （整轮累计的 `inputTokens` 不能当上下文大小用）。
 *
 * `genMs` 由 `TurnGenClock` 累加得来（不是墙钟）—— 见那边的注释。
 */
export function buildTurnUsage(
  raw: RawUsage,
  startedAt: number,
  /** 本轮累计的生成窗口（毫秒），见 `TurnGenClock` */
  genMs: number,
  contextTokens?: number,
  /** 本轮的派活用量（subagent）；没有派过活 = undefined，字段整个不出现 */
  subagents?: Record<string, SubagentTurnUsage>
): TurnUsage {
  const endedAt = Date.now()
  const durationMs = Math.max(0, endedAt - startedAt)
  /**
   * `genMs` 为 0 = 一次间隔都没采到（上游把整段攒成一帧下发，或只吐了一个 chunk）。
   * 这时没有「吐字速度」可言：退回整轮耗时当分母，至少不会算出几万 tok/s 的天文数字。
   * 正常流式轮次 `genMs` 一定 > 0，走不到这条路。
   */
  const windowMs = genMs > 0 ? genMs : Math.max(1, durationMs)
  const tps =
    raw.outputTokens > 0 ? Math.round((raw.outputTokens / (windowMs / 1000)) * 10) / 10 : 0
  return {
    ...raw,
    ...(contextTokens !== undefined ? { contextTokens } : {}),
    durationMs,
    tps,
    ...(subagents ? { subagents } : {})
  }
}

/**
 * 工具**入参增量**的节流阈值：攒够这么多字符、或距上次下发超过这么久才发一帧。
 *
 * 写文件这类调用入参数 KB 起，上游会把它拆成成百上千个 `tool-call-delta`，
 * 比正文的 text-delta 还密（provider 至少会对正文做一次聚合）—— 每帧都要入帧日志
 * （`chat-run.ts` 的 `frames`）、走一趟 SSE、触发一次 React 更新，不攒一下会白白
 * 吃掉带宽和主线程。60ms 是「肉眼仍觉得是连续的」下限。
 */
const INPUT_DELTA_FLUSH_CHARS = 240
const INPUT_DELTA_FLUSH_MS = 60

/**
 * 这一轮「在哪儿干活」的身份。
 *
 * - `workspace`：绑定某个工作区的会话（Agent / 子智能体 / 定时任务会话）；
 * - `global`：跨项目的全局会话（终端助手）—— 没有工作区根，
 *   不该为了复用运行时去伪造一个 `path: ''` 的工作区对象。
 */
export type AgentScope =
  | { kind: 'workspace'; workspace: AgentWorkspace }
  | { kind: 'global'; id: string; name: string }

/** 把作用域解析成运行期统一的 `AgentWorkspace` 形状（global 的 path 恒为空串） */
export function resolveScopeWorkspace(scope: AgentScope): AgentWorkspace {
  if (scope.kind === 'workspace') return scope.workspace
  return { id: scope.id, name: scope.name, path: '', createdAt: 0, updatedAt: 0 }
}

/**
 * 子智能体（subagent）的装配参数。
 *
 * 能力声明的一部分：只有 profile 显式给出，运行时才会挂派活工具、才会为子 run 解析模型。
 */
export interface AgentSubagentOptions {
  ids: SubagentId[]
  /** 用户自定义的子智能体（内置三个在代码里，不在这里） */
  defs?: SubagentDefinition[]
  /** 用户对内置子智能体的覆盖（名称 / 用途 / 指令 / 工具白名单） */
  overrides?: Partial<Record<SubagentId, SubagentDefinition>>
  /**
   * **每个**子智能体各自的模型（调用方已解析好：内置的来自
   * `SubagentSettings.models[id]`，自定义的来自定义里的 `modelConfigId/modelId`）。
   * 缺省 = 全局 `model` → 父会话模型。
   */
  perIdModels?: Record<string, AiModelConfig>
  /** 子智能体专用模型（完整配置：含明文 key / baseURL）。缺省 = 沿用父会话模型 */
  model?: AiModelConfig
  /** 设置页给的子智能体步数上限（按 id）。缺省 = 各子智能体的规格默认值 */
  maxSteps?: Partial<Record<SubagentId, number>>
  /** 本轮用户消息里的图片附件（读图子智能体的输入；缺省 = 只能读工作区里的图片） */
  images?: SubagentImageSources
}

/**
 * 装配一轮要用的输入：`runAgent` 把 scope + 选项汇总好，交给 `assemble`。
 *
 * 这里是**装配侧**的唯一入口：凡是不属于「循环怎么跑」的东西（工具、提示词、审批回调、
 * 事件出口）都从这里进，不要再散回 `RunAgentOptions`。
 */
export interface AgentAssemblyDeps {
  workspace: AgentWorkspace
  /** 工作区后端（见 RunAgentOptions.workspaceBackend）；不传 = 本地 */
  workspaceBackend?: WorkspaceBackend
  skills?: SkillInfo[]
  permissionMode?: AiPermissionMode
  /**
   * 运行中实时读取权限档（优先于 `permissionMode`）。工具集一轮建一次，静态档会把权限
   * 快照死在整轮里；传 getter 则闸门**每次工具调用现取**，用户中途切档立刻生效。
   */
  getPermissionMode?: () => AiPermissionMode
  /** 命令沙箱开关（见 `RunAgentOptions.sandboxMode`） */
  sandboxMode?: CommandSandboxMode
  requestConfirm?: (req: AgentConfirmInput) => Promise<boolean>
  /** 流事件出口：工具输出增量经它直出（不与入参增量的缓冲混用） */
  onEvent?: (event: AgentStreamEvent) => void
  /** 命令停止表（见 RunAgentOptions.commandStops） */
  commandStops?: Map<string, () => void>
  /** 转后台控制表（见 RunAgentOptions.commandDetaches） */
  commandDetaches?: Map<string, () => Promise<{ id: string } | null>>
  /** 前台命令转后台接管（见 RunAgentOptions.onAdoptCommand） */
  onAdoptCommand?: (req: AdoptCommandRequest) => Promise<{ id: string }>
  /** 统一任务桥接（见 RunAgentOptions.taskBridge） */
  taskBridge?: AgentTaskBridge
  /** 后台命令登记（见 RunAgentOptions.onBackgroundCommand） */
  onBackgroundCommand?: (req: {
    command: string
    cwd: string
    title: string
    /** 发起这条命令的工具调用 id（宿主可用作后台任务 id，与子智能体一致） */
    toolCallId?: string
    /** 本次该用的沙箱档（含提权结果）；不传 = 调用方按自己的偏好解析 */
    sandboxMode?: SandboxMode
  }) => Promise<{ id: string }>
  extraTools?: Record<string, unknown>
  /** 调用方额外挂的插件（浏览器 / MCP 桥接 / 磁盘插件等），按数组顺序挂载 */
  plugins?: MountedPlugin[]
  /** 追加在系统提示词末尾的调用方专属说明 */
  extraPrompt?: string
  /** 系统提示词身份模式（缺省 coding；协作模式替换为协调者提示词） */
  promptMode?: AgentPromptMode
  /** 当前会话的证据源（供 historyTools 读取压缩前原文与本轮工具过程；由 runAgent 现取） */
  evidence?: () => readonly HistoryEvidence[]
  historyUsage?: HistoryReceipt
  /**
   * 本轮的工具步数预算。宿主执行硬限制，临近上限的提示由时间感知插件在步骤边界注入，
   * 不再往系统提示词里追加预算正文。
   */
  maxSteps?: number
  /** 子智能体能力；不传 = 一个派活工具都不挂 */
  subagents?: AgentSubagentOptions
}

/**
 * 装配产物：运行时只认它。
 *
 * 两种写法必须走同一条挂载管线（`mountAssembly`）：
 * - 标准会话：`assembleStandard(deps)`；
 * - 自定义装配：自己给 `instructions` + `plugins`（必要时再给 `filterTools`）。
 */
export interface AgentAssembly {
  /** 系统提示词正文（插件仍可通过 `ctx.prompt` 追加段落） */
  instructions: string
  /** 工具插件：一个插件 = 一项能力，按数组顺序挂进本轮 context */
  plugins?: MountedPlugin[]
  /** 挂载后对最终工具集做一次过滤（调用方的工具白名单） */
  filterTools?: (tools: Record<string, unknown>) => Record<string, unknown>
  /**
   * 能力声明：运行时据此决定**循环层**行为。
   * 工具型能力（浏览器 / MCP / 项目工具）不在这里 —— 它们在不在，看 `plugins` 产出的工具集。
   */
  capabilities?: {
    /** 子智能体（派活工具 + 独立子 run）；缺省 = 一个都不挂 */
    subagents?: AgentSubagentOptions
  }
}

/**
 * 标准装配：内置文件 / 命令工具 → extraTools → 调用方插件 → web_fetch。
 *
 * 只产出 `AgentAssembly`，**不建 Context、不挂载、不套钩子** —— 挂载与审批/钩子壳
 * 统一由 `runAgent` 的 `mountAssembly` 做。这样标准会话与自定义 profile
 * 走的是同一条管线，不会出现「一部分工具受插件钩子管辖、另一部分不受」。
 *
 * 上下文估算要用它：系统提示词与工具 schema 每轮都要发出去，却不在 `messages` 里，
 * `runAgent` 得拿到这两样才能把「本轮实际请求多大」算准（见 `estimateBaseTokens`）。
 */

export function assembleStandard(deps: AgentAssemblyDeps): AgentAssembly {
  const stopHooks = deps.commandStops
    ? {
        onStart: (id: string, stop: () => void) => deps.commandStops!.set(id, stop),
        onEnd: (id: string) => deps.commandStops!.delete(id)
      }
    : {}

  /**
   * 挂载顺序与改造前**逐一对齐**（工具键序稳定，提示词正文才稳定）：
   *   文件工具 → extraTools → 调用方插件 → web_fetch
   */
  const plugins: MountedPlugin[] = [
    {
      plugin: fileToolsPlugin(deps.workspace.path, {
        // 三种模式原样透传（readonly 不能被吞成 full）
        permissionMode: deps.permissionMode ?? 'full',
        // 运行中活取权限档（用户在整轮中途切档时，闸门立刻按新档裁决）
        ...(deps.getPermissionMode ? { getPermissionMode: deps.getPermissionMode } : {}),
        // 命令沙箱开关（不传 = 不隔离）
        ...(deps.sandboxMode ? { sandboxMode: deps.sandboxMode } : {}),
        // exactOptionalPropertyTypes 下不能传 undefined，条件展开
        ...(deps.requestConfirm ? { requestConfirm: deps.requestConfirm } : {}),
        // 单条命令停止 + 实时输出：三个回调成组注入（缺 commandStops = 都不注入）
        ...(deps.workspaceBackend ? { backend: deps.workspaceBackend } : {}),
        ...(deps.commandStops || deps.commandDetaches
          ? {
              onCommandStart: (
                id: string,
                stop: () => void,
                detach?: () => Promise<{ id: string } | null>
              ) => {
                deps.commandStops?.set(id, stop)
                if (detach) deps.commandDetaches?.set(id, detach)
              },
              onCommandEnd: (id: string) => {
                deps.commandStops?.delete(id)
                deps.commandDetaches?.delete(id)
              },
              // 实时输出**直出**：不经 emitEvent 的 pendingDelta（那是入参增量的收口逻辑）
              onCommandOutput: (id: string, stream: 'stdout' | 'stderr', delta: string) =>
                deps.onEvent?.({ type: 'tool-output-delta', toolCallId: id, stream, delta })
            }
          : {}),
        // 前台命令转后台接管：不传 = 超时即杀、无手动转后台
        ...(deps.onAdoptCommand ? { onAdoptCommand: deps.onAdoptCommand } : {}),
        // 后台执行通道：不传就没有 runInBackground（工具会如实回绝）
        ...(deps.onBackgroundCommand ? { onBackgroundCommand: deps.onBackgroundCommand } : {}),
        skills: deps.skills ?? []
      })
    },
    // 调用方注入的工具（transport 相关，如 ask）
    ...(deps.extraTools
      ? [{ plugin: rawToolsPlugin('extra-tools', deps.extraTools, { source: 'extra-tools' }) }]
      : []),
    // 调用方挂的插件（浏览器 / MCP 桥接 / 磁盘插件等）
    ...(deps.plugins ?? []),
    // web_fetch：全局只读工具，不依赖工作区（未绑定目录时也只截断、不落盘）
    { plugin: webToolsPlugin(deps.workspace.path, stopHooks, deps.workspaceBackend) }
  ]

  // 未绑定目录（path 为空）的会话：不用工作区版提示词，只告诉模型「只能对话」
  //
  // 项目规则（AGENTS.md）**不在这里拼**：注入归内置插件（`plugins/context-injection`，它自己
  // 读盘、自己决定要不要注），所以用户可以关。容器项目由
  // `container-projects/prompt.ts` 现挂同一个插件、把渲染结果带给容器。
  const base = deps.workspace.path
    ? buildAgentSystemPrompt(
        deps.workspace.path,
        deps.workspace.name,
        deps.skills ?? [],
        undefined,
        undefined,
        undefined,
        deps.promptMode
      )
    : 'You are Fizz’s conversational assistant. This session has no workspace, so you cannot read or write files or run commands. You can use web_fetch to retrieve web pages; answer questions and organize ideas based only on the conversation or fetched page content.'
  const extraPrompt = deps.extraPrompt?.trim() ? '\n\n' + deps.extraPrompt.trim() : ''

  return {
    instructions: base + extraPrompt,
    plugins,
    capabilities: {
      ...(deps.subagents ? { subagents: deps.subagents } : {})
    }
  }
}

/**
 * 挂载装配产物：**全项目唯一的工具注册 / 审批 / 钩子 / 提示词收口点**。
 *
 * 标准会话与自造 profile 都经由这里，差异只在 `assembly` 的内容 —— 不会再出现
 * 「传了 setup 就绕开钩子与审批壳」的旁路。
 */
/** 工具注册时声明的展示元数据（插件 `ctx.tools.register(..., { label, icon, pluginId })`） */
export interface ToolDisplayMeta {
  label?: string
  icon?: string
  pluginId?: string
}

async function mountAssembly(
  assembly: AgentAssembly,
  deps: AgentAssemblyDeps
): Promise<{
  instructions: string
  tools: Record<string, unknown>
  hooks: HooksService
  ctx: Context
  toolDisplay: Record<string, ToolDisplayMeta>
  /** 插件来源的工具（含展示元数据 / 审批壳），供子智能体通用透传 */
  pluginTools: Record<string, unknown>
}> {
  const ctx = createAppContext('agent-assembly')
  try {
    ctx.set('tools', new ToolsService(ctx))
    // 工作区级插件可能声明 `inject: ['models']`：给一份空注册表只为不推迟挂载。
    // 这里注册的模型**不会**进全局模型列表（模型是全局的，见 server/plugin-models.ts）。
    ctx.set('models', new ModelsService(ctx))
    ctx.set('speech', new SpeechService(ctx))
    ctx.set('tts', new TtsService(ctx))
    ctx.set('prompt', new PromptService(ctx))
    // 钩子总线挂在**这一轮的 context**（不是插件 fiber）上：监听器落在这一层，
    // 插件卸载时 disposer 随 fiber 回收。见 @fizz/plugin 的 hooks.ts 注释。
    const hooks = new HooksService(ctx)
    ctx.set('hooks', hooks)
    // 工作区根目录：插件的工具要按「相对工作区根」的路径约定解析。未绑定目录的会话
    // （path 为空）不提供 —— 声明 `inject: ['workspace']` 的插件会被推迟挂载。
    if (deps.workspace.path) {
      ctx.set(
        'workspace',
        new WorkspaceService(ctx, {
          path: deps.workspace.path,
          name: deps.workspace.name,
          ...(deps.workspace.remote ? { remote: true } : {})
        })
      )
    }
    // 界面语言：插件生成的提示词段落（项目规则说明等）要跟界面走。插件不能 import
    // `@fizz/i18n`（jiti 现场跑源码，打包后解析不到），所以由宿主交过来，见 LocaleService。
    ctx.set('locale', new LocaleService(ctx, getLanguage() === 'en' ? 'en' : 'zh'))
    ctx.set('i18n', new I18nService(ctx))
    // 历史回溯工具：压缩前原文 + 本轮已完成的工具过程。
    if (deps.evidence && deps.historyUsage) ctx.tools.registerAll(historyTools(deps.evidence, deps.historyUsage), {
      origin: 'builtin', source: 'fizz-history', priority: 1
    })

    // **逐个 try/catch**：一个插件挂载失败不该拖垮整轮对话。
    // 典型失败：注册的工具形状不对（缺 execute）、与内置工具同名并列最高 priority。
    for (const mounted of assembly.plugins ?? []) {
      try {
        await ctx.plugin(mounted.plugin, mounted.config).ready
      } catch (err) {
        const name = (mounted.plugin as { name?: string } | null)?.name ?? '匿名插件'
        agentLog('warn', `[agent] 插件挂载失败，本轮跳过：${name}`, err)
      }
    }

    // 工具展示元数据：按 toolName 索引，供事件出口写进 tool-call / tool-call-delta。
    const entries = ctx.tools.entries()
    const toolDisplay: Record<string, ToolDisplayMeta> = {}
    for (const { name, registration } of entries) {
      if (!registration.label && !registration.icon && !registration.pluginId) continue
      toolDisplay[name] = {
        ...(registration.label ? { label: registration.label } : {}),
        ...(registration.icon ? { icon: registration.icon } : {}),
        ...(registration.pluginId ? { pluginId: registration.pluginId } : {})
      }
    }

    // 审批闸门：`mutating: true` 的工具按权限模式走（readonly 拒绝 / confirm 询问 / full 放行）。
    // 内置文件工具**不经这里**（它们自己管自己的 guardWrite），所以行为与从前一致。
    let tools = wrapToolsWithApproval(entries, {
      permissionMode: deps.permissionMode ?? 'full',
      ...(deps.getPermissionMode ? { getPermissionMode: deps.getPermissionMode } : {}),
      // exactOptionalPropertyTypes 下不能传 undefined，条件展开
      ...(deps.requestConfirm ? { requestConfirm: deps.requestConfirm } : {})
    })
    // 装修饰（插件 `ctx.tools.decorate`，如给每个工具补 `intent`）：必须在
    // `estimateBaseTokens` 之前完成 —— 装配阶段就是最后的机会，否则估算与实际请求对不上。
    tools = await ctx.tools.applyDecorators(tools)
    // 钩子壳：`tool:call` 可改写入参、`tool:result` 可改写返回（没插件时原样透传）
    tools = wrapToolsWithHooks(tools, hooks)
    if (assembly.filterTools) tools = assembly.filterTools(tools)
    /**
     * 插件来源的工具：子智能体（独立 streamText、不经过插件管线）靠父轮透传获得它们。
     * 取最终工具集里的同一份对象（审批 / 装饰 / 钩子壳都保留），不按名字硬编码任何插件工具。
     *
     * 判定用「`origin === 'plugin'` 且带 `pluginId`」：插件运行时自动给注册补 pluginId；
     * 容器内联挂载的内置插件在注册时显式写 pluginId。宿主自己塞进来的 raw MCP 工具没有
     * pluginId，不跟着整包下发给子智能体（避免几十个 `mcp__*` 把子 run 的提示词撑爆）。
     */
    const pluginOriginNames = new Set(
      entries
        .filter(({ registration }) => registration.origin === 'plugin' && registration.pluginId)
        .map(({ name }) => name)
    )
    const pluginTools = Object.fromEntries(
      Object.entries(tools).filter(([name]) => pluginOriginNames.has(name))
    )

    // 提示词也走注册表：装配产出的正文是唯一一段内置内容，插件可再追加（priority 更大的排在后面）
    ctx.prompt.section('builtin', assembly.instructions, { priority: 0 })
    // 渲染完再过一遍钩子：插件可以整段改写最终正文（没插件时 hookValue 原样返回）。
    // `render()` 是异步的：插件可以用函数段在渲染时现读内容（见 `PromptService.section`）。
    const rendered = await ctx.prompt.render()
    const instructions = hooks.waterfall(HOOKS.promptRender, [rendered], hookValue) as string
    return { instructions, tools, hooks, ctx, toolDisplay, pluginTools }
  } catch (err) {
    /**
     * 挂载失败 = 这一轮起不来：context 里已经挂上的插件（定时器 / 连接 / 监听器）
     * 必须跟着卸载。`runAgent` 的 `finish` 在这条路径上不会执行（ctx 是这里建的，
     * 也由这里兜底），否则插件清理会被静默漏掉。
     */
    try {
      await ctx.dispose()
    } catch (disposeErr) {
      agentLog('error', '[agent] 装配失败后卸载 context 出错：', disposeErr)
    }
    throw err
  }
}

/** 这一轮的序号（与时间戳拼成 turnId）：轮次之间可能重叠，得有个能区分的东西 */
let turnSeq = 0

/**
 * 子智能体空闲看门狗：父 agent 派活后，多久没有**任何子智能体事件**就判定卡死。
 *
 * 60~120 秒是「模型在正常工作但还没吐字」的常见上限；慢模型 / 大仓库可调到更大，
 * 0 = 关闭。看门狗触发后中止**整轮**（子 run 没有单独的取消句柄），
 * 用户会看到一条明确的 `子智能体超时` 错误，而不是无限等待。
 * 调用方从设置页偏好传 `subagentIdleTimeoutMs`，不传按 120000 兜底。
 */
function resolveSubagentIdleTimeoutMs(raw: number | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return Math.round(raw)
  return 120_000
}

/** 跑一轮对话，把事件按顺序回调出去；返回值是这一轮的终态 */
export async function runAgent(opts: RunAgentOptions): Promise<RunAgentResult> {
  const workspace = resolveScopeWorkspace(opts.scope)
  const callContext: PluginCallContext = {
    trace: opts.traceTarget ?? currentPluginCallContext()?.trace,
    ...(workspace.path
      ? {
          workspace: {
            path: workspace.path,
            ...(workspace.name ? { name: workspace.name } : {}),
            ...(workspace.remote ? { remote: true } : {})
          }
        }
      : {}),
    language: getLanguage() === 'en' ? 'en' : 'zh'
  }
  // 全局唯一的插件运行时跨工作区共用：本轮工具 / 提示词 / 钩子调用期间经 ALS 暴露当前工作区。
  return withPluginCallContext(callContext, () => runAgentInternal(opts, callContext))
}

async function runAgentInternal(opts: RunAgentOptions, callContext: PluginCallContext): Promise<RunAgentResult> {
  // 整轮计时的起点（用量统计里的耗时 / TPS 都以它为基准）
  const startedAt = Date.now()
  const monotonicStartedAt = performance.now()
  let previousStepTiming: StepTiming | undefined
  const loopGuard = new LoopGuard(opts.loopGuard)
  /** 这一轮的 id：`turn:start` / `turn:finish` 钩子与排障日志用它串起同一轮 */
  const turnId = `turn-${startedAt.toString(36)}-${++turnSeq}`

  /**
   * 本轮自己的中止控制器：外部 signal 只做转发，看门狗也能中止。
   *
   * ⚠️ 不能直接改 `opts.signal` —— 它可能是调用方的全局控制器；看门狗只该结束这一轮。
   */
  const runAbort = new AbortController()
  const forwardAbort = () => runAbort.abort(opts.signal?.reason)
  if (opts.signal?.aborted) runAbort.abort(opts.signal.reason)
  else opts.signal?.addEventListener('abort', forwardAbort, { once: true })
  const runSignal = runAbort.signal
  /**
   * 用户中止的「可 await 信号」：看门狗让 `next()` 变成可打断的 race 之后，中止也要
   * 参与同一次 race —— 否则子智能体卡在 provider 上时，点停止还得等看门狗超时才收场。
   * resolve `null` 而不是 reject：race 的结果统一按「没拿到 chunk」处理，避免无人
   * 接管的 Promise rejection。
   */
  const abortedSignal = new Promise<null>((resolve) => {
    if (runSignal.aborted) resolve(null)
    else runSignal.addEventListener('abort', () => resolve(null), { once: true })
  })

  /**
   * 正在跑的子智能体（父侧 toolCallId → 最近一次活动）。`agent-*` 的 tool-call 到达时登记，
   * tool-result 回填时删除；子 agent 的正文 / 工具进度 / reasoning 都能续命。
   */
  const activeDelegations = new Map<string, { toolName?: string; lastAt: number }>()
  const subagentIdleTimeoutMs = resolveSubagentIdleTimeoutMs(opts.subagentIdleTimeoutMs)
  let watchdogFired: string | null = null

  /**
   * 距离「最早一个子智能体超时」还有多少毫秒；没有活动派活 / 关闭看门狗时返回 null。
   * 用 `Promise.race` 包住每次 `next()`，才能真正打断一个**卡在 provider 上、
   * 一个 chunk 都不来**的子智能体（只靠 abortSignal 时，流可能根本不响应）。
   */
  const subagentIdleRemaining = (): number | null => {
    if (subagentIdleTimeoutMs <= 0 || activeDelegations.size === 0) return null
    const now = Date.now()
    let earliest = Number.POSITIVE_INFINITY
    for (const info of activeDelegations.values()) {
      earliest = Math.min(earliest, info.lastAt + subagentIdleTimeoutMs - now)
    }
    return earliest
  }

  const fireSubagentWatchdog = (): string => {
    const now = Date.now()
    for (const [toolCallId, info] of activeDelegations) {
      if (now - info.lastAt < subagentIdleTimeoutMs) continue
      const seconds = Math.round(subagentIdleTimeoutMs / 1000)
      const label = info.toolName ?? toolCallId
      watchdogFired =
        `Subagent "${label}" made no progress for ${seconds} seconds; this turn was aborted. ` +
        'You can retry. If this happens often, assign the subagent a faster model in Settings → Subagents.'
      agentLog('error', '[subagent] ' + watchdogFired)
      // 子 run 没有单独的取消句柄，只能中止整轮；这是有意取舍：
      // 宁可给一句明确错误，也不让父 agent 无限等一个已经卡死的子智能体。
      runAbort.abort(new Error(watchdogFired))
      return watchdogFired
    }
    return ''
  }

  /**
   * 这一轮的作用域解析结果。global 会话（助手）的 `path` 为空 —— 下游的文件工具 /
   * 子目录规则 / 插件工作区服务都按「空路径 = 不提供」处理，不需要各调用方各判一次。
   */
  const workspace = resolveScopeWorkspace(opts.scope)
  /** 生效的重试上限（设置里 0 = 不限制 → Infinity） */
  const maxRetries = resolveMaxRetries(opts.maxRetries)
  /**
   * 这个模型的进阶设置（按**本轮选中的模型 id** 解析，见 `AiModelEntry.settings`）。
   * 老数据没有该项 = 工具 / 图片 / 思考全开、输出不限，行为与加这个能力之前完全一致。
   */
  const modelSettings = resolveModelSettings(opts.model.models, opts.model.model)
  /**
   * 接口风格按模型覆盖（`resolveModel` 只读 `model` 与 `apiStyle`）。
   * 其余设置是调用时参数，不能塞进配置对象（见 contracts 的 withModelApiStyle 注释）。
   */
  const effectiveModel: AiModelConfig = withModelApiStyle(opts.model)
  /**
   * 单次回复的输出上限：模型设置 > 配置上的旧字段 `maxTokens`（历史遗留，无 UI）。
   * 非法值（0 / NaN / 负数）一律当「不限制」，别让手改坏的数据把模型钉死。
   */
  const modelOutputTokens =
    modelSettings.maxOutputTokens ??
    (typeof opts.model.maxTokens === 'number' &&
    Number.isFinite(opts.model.maxTokens) &&
    opts.model.maxTokens > 0
      ? Math.floor(opts.model.maxTokens)
      : undefined)
  const maxOutputTokens = opts.maxOutputTokens !== undefined
    ? modelOutputTokens === undefined ? opts.maxOutputTokens : Math.min(modelOutputTokens, opts.maxOutputTokens)
    : modelOutputTokens
  const temperature =
    typeof opts.model.temperature === 'number' && Number.isFinite(opts.model.temperature)
      ? opts.model.temperature
      : undefined
  /**
   * **连续**失败了几次（发 retry 事件时先 +1，作为「第几次重试」）。
   *
   * ⚠️ 不是「整轮累计」：如果失败的这次尝试**产出过内容、且那份内容留得住**（能续跑，
   * 前端不清空），这里就清零（catch 里 `if (canResume && attemptProduced) retries = 0`）。
   * 语义上它衡量的是「上游连续抽了几次」，而不是「这一轮一共重试了几次」。
   *
   * 为什么必须这样（用户报的）：一轮里上游会发多次请求（多步续写，每步一次）。开头
   * 网络抖动用掉几次重试、随后某步正常产出，再往后撞上限流 —— 若按整轮累计，`retries`
   * 早已顶到 `maxRetries`，最后一次机会都没有，只能直接报错。而那段「正常产出」恰好
   * 证明上游是好的，后面的失败是新的一段故障，理应重新给足次数。
   */
  let retries = 0
  /**
   * 这一轮是否**已经真实执行过工具**（发出过 tool-call）。
   *
   * 它决定「重来」能不能做：**整轮重来**会把工具再执行一遍（重复文件写入 / 命令）；有断点
   * 时改走断点续跑就没这个问题。与桌面端文案「只重试请求本身，不重复已执行过的工具」一致。
   */
  let toolExecuted = false
  /**
   * 这一轮是否**已经消费过插话**（steer）。消费过就不再自动重试：重试 = 从头再跑
   * 一轮，会把已经注入用户可见的插话弄丢，也会把服务端按注入边界记下的切片位置
   * 打穿（parts 被清空重建，边界 index 全部失效）。
   */
  let steered = false
  /**
   * **断点续跑**的起点：上一次尝试在最后一步边界留下的完整消息（含已完成的工具调用与
   * 原样结果）。非 null = 下一次尝试从这里接着发请求 —— 不重跑已完成的步骤、不会重复
   * 文件写入 / 命令，也就没有「整轮重来」的副作用，因此**执行过工具也可以重试**。
   *
   * 只在「还有下一步」时被 `onStepBoundary` 写入，所以第一步就失败的尝试它是 null，
   * 那时仍然退回整轮重来（也是唯一能走的路）。
   */
  let resumeMessages: EngineMessages | null = null
  /** 续跑起点之前已完成的步数：从总步数预算里扣掉，续跑不会把 `MAX_STEPS` 翻倍 */
  let resumeSteps = 0
  /**
   * 跨尝试累加的用量。续跑前那些失败的段落**token 已经烧掉了**，不累加的话 finish 帧
   * 报出来的 token 只算最后一段（用户看到的数会比实际少一大截）。
   */
  let carriedUsage: RawUsage | null = null
  /**
   * 整轮的**生成窗口**计时器（TPS 的分母，见 `TurnGenClock`）：只累计「有输出增量」
   * 的时间片，工具执行 / 等审批的空窗不算。
   *
   * 跨尝试共用一个 clock —— 续跑时分子（token）是累加的，窗口也必须是整轮的，
   * 否则 TPS = 累计 token ÷ 最后一段时长，虚高好几倍。
   */
  const turnGenClock = createTurnGenClock()

  /** 攒着的入参增量（null = 没有）。攒够阈值才下发，见 INPUT_DELTA_FLUSH_* */
  let pendingDelta: { toolCallId: string; toolName?: string; text: string } | null = null
  /**
   * 每个 toolCallId 的**完整入参文本**（增量一路拼起来）。
   *
   * 只服务「步骤标题」：插件 `tool:annotate` 钩子靠它从半截 JSON 里抠出标题，
   * 完整 `tool-call` 到达时用它再算一次（有的上游不保证顺序）。
   * 收口后立刻删，别让长会话把整轮入参留到最后。
   */
  const inputTexts = new Map<string, string>()
  /**
   * 每个 toolCallId 的**步骤标题**（插件 `tool:annotate` 的结果）。
   *
   * 审批卡要用：确认请求从工具层发起时只带 `toolCallId`，标题由这里按 id 补上
   * （见 `assemblyDeps.requestConfirm` 的包装）。工具结果到达后删掉。
   */
  const callLabels = new Map<string, string>()
  /**
   * 问插件「这一步要标注什么」（`tool:annotate`）。
   *
   * 同步：它在每个增量帧上都会被调一次；插件抛错只当没标注（标题是装饰，
   * 不该让一整轮对话跟着失败）。返回值今天只有 `label` 会被消费。
   */
  const annotate = (info: ToolAnnotationInput): ToolAnnotation => {
    try {
      const out = agentSetup.hooks.waterfall<ToolAnnotation>(
        HOOKS.toolAnnotate,
        [info],
        () => ({})
      )
      return out && typeof out === 'object' ? out : {}
    } catch {
      return {}
    }
  }
  /** 插件工具声明的展示元数据 → 事件字段（没声明就什么都不加） */
  const toolDisplayFields = (
    toolName?: string
  ): { toolLabel?: string; toolIcon?: string; toolPluginId?: string } => {
    const meta = toolName ? agentSetup.toolDisplay[toolName] : undefined
    if (!meta) return {}
    return {
      ...(meta.label ? { toolLabel: meta.label } : {}),
      ...(meta.icon ? { toolIcon: meta.icon } : {}),
      ...(meta.pluginId ? { toolPluginId: meta.pluginId } : {})
    }
  }
  /**
   * 这一轮的派活统计（subagent 用量 + 钩子错误）。**每轮一个对象**：轮次之间可能重叠
   * （队列里排着下一轮 + steer 插话），模块级会把 A 轮的账记到 B 轮头上。
   */
  const stats = makeDelegationStats()
  /**
   * 本次尝试建的派活工具集的收尾函数（父轮走到尽头 / 重试换一份之前调用）。
   *
   * 默认前台子智能体由工具调用自身等待/中止；显式后台子智能体已移交任务表并存活过本轮。
   * 这一格保留为幂等空操作，兼容装配层统一调用。
   */
  let settleDelegations: (() => Promise<void>) | null = null
  /** 上一次下发入参增量的时刻（节流的时间基准） */
  let lastDeltaFlushAt = 0

  /** 把攒着的入参增量冲出去 */
  const flushDelta = (): void => {
    if (!pendingDelta) return
    const { toolCallId, toolName, text } = pendingDelta
    pendingDelta = null
    lastDeltaFlushAt = Date.now()
    // 标题用**整段**入参算（不是这一帧的增量）：插件从半截 JSON 里抠字段，
    // 拿到「从头开始的累积文本」才认得出来。
    const { label } = annotate({
      toolCallId,
      toolName: toolName ?? '',
      inputText: inputTexts.get(toolCallId) ?? text,
      phase: 'streaming'
    })
    if (label) callLabels.set(toolCallId, label)
    opts.onEvent?.({
      type: 'tool-call-delta',
      toolCallId,
      ...(toolName ? { toolName } : {}),
      inputTextDelta: text,
      ...(label ? { label } : {}),
      ...toolDisplayFields(toolName)
    })
  }

  /**
   * 整轮的**唯一返回出口**（四个 return 点都走它：收尾 / 中止 / 异常 / 打日志）。除了
   * 拼返回值，还负责把派活过程里记下的错误与用量打出来 —— 那些错误只记录、不冒泡，
   * 不打出来就是「派活行为莫名不对但日志一片干净」（对齐仓库「不许静默失败」的价值观）。
   *
   * 它同时是**唯一的收尾动作**：广播 `turn:finish` 并卸载本轮自建的 turn context
   * （所以它是异步的）。调用点一律 `return finish(...)` 直接交出去，由 async 函数 flatten。
   *
   * `stats` 是**这一轮**的派活统计（不是模块级）：轮次之间可能重叠（队列里排着下一轮 +
   * steer 插话），模块级会把 A 轮的用量与错误记到 B 轮头上。
   */
  let contextMeasurement: TurnUsage['contextMeasurement']
  const finish = async (
    finishReason: RunAgentResult['finishReason'],
    usage?: TurnUsage,
    error?: string,
    stop?: AgentStopInfo
  ): Promise<RunAgentResult> => {
    if (usage && contextMeasurement) usage.contextMeasurement = contextMeasurement
    opts.signal?.removeEventListener('abort', forwardAbort)
    if (stats.hookErrors.length > 0) {
      const detail = stats.hookErrors.map((e) => '  ' + e.where + ': ' + e.message).join('\n')
      agentLog(
        'error',
        '[subagent] delegation 钩子出错 ' + stats.hookErrors.length + ' 处（派活可能行为异常）:\n' + detail
      )
    }
    if (Object.keys(stats.subagents).length > 0) {
      const lines = Object.entries(stats.subagents)
        .map(([id, s]) => id + ' ' + s.calls + ' 次共 ' + s.totalTokens + ' tok')
        .join('，')
      agentLog('info', '[subagent] 派活汇总：' + lines)
    }
    // 一轮收尾：先广播 `turn:finish`（插件据此记账 / 落状态），再卸载本轮的 context。
    // 顺序不能反 —— 卸载会把监听器一起摘掉，之后就没人收得到这个事件了。
    try {
      agentSetup.hooks.emit(HOOKS.turnFinish, {
        turnId,
        finishReason,
        ...(usage ? { usage } : {})
      } satisfies TurnFinishPayload)
    } catch (err) {
      agentLog('error', '[plugin] turn:finish 钩子出错：', err)
    }
    try {
      await agentSetup.ctx.dispose()
    } catch (err) {
      agentLog('error', '[plugin] 本轮 context 卸载失败：', err)
    }
    return {
      finishReason,
      ...(error ? { error } : {}),
      ...(usage ? { usage } : {}),
      ...stop
    }
  }


  /**
   * 这一轮所有事件的下发出口：**任何非 delta 事件之前先把攒着的增量冲干净**。
   *
   * 顺序不能乱 —— 同一个 toolCallId 的 delta 必须全部排在它自己的完整 `tool-call`
   * / `tool-result` 之前，否则前端会把「已经收口的 input」又用旧增量盖回去。
   * finish / error / retry 同样走这里，所以不存在「攒着没发出去」的尾巴。
   */
  const historyUsage: HistoryReceipt | undefined = opts.historyMcp ? {
    scope: 'builtin', status: 'used', queries: 0, characters: 0, sources: [],
  } : undefined
  const liveEvidence: AgentChatMessage = {
    id: `live-${turnId}`, role: 'assistant', createdAt: Date.now(), parts: []
  }
  const evidenceCalls = new Map<string, Extract<AgentChatMessage['parts'][number], { type: 'tool-call' }>>()
  const emitEvent = (event: AgentStreamEvent): void => {
    // 原始工具结果只在会话内存中保留引用，供证据回溯。
    if (event.type === 'tool-call') {
      const part: Extract<AgentChatMessage['parts'][number], { type: 'tool-call' }> = {
        type: 'tool-call', toolCallId: event.toolCallId, toolName: event.toolName, input: event.input
      }
      evidenceCalls.set(event.toolCallId, part)
      liveEvidence.parts.push(part)
    } else if (event.type === 'tool-result') {
      const part = evidenceCalls.get(event.toolCallId)
      if (part) { part.output = event.output; part.isError = event.isError }
      // 这一格只服务「还在跑 / 等审批」的阶段；结果到了就不再需要
      callLabels.delete(event.toolCallId)
    }
    /**
     * 模型设置里关掉「思考」= 思考内容**不往客户端发**（因此也不会被落进历史）。
     * 上游照常生成（不碰 provider 参数：各家关闭思考的字段各不相同，写错就是静默失效），
     * 我们只在下发口把它挡掉 —— 与 `AiModelSettings.reasoning` 的语义一致。
     */
    if (event.type === 'reasoning-delta' && !modelSettings.reasoning) return
    if (event.type === 'tool-call') {
      // 标题只能从**流式入参**里抠：注入字段在校验阶段就被摘掉了（工具 / MCP 拿到干净入参），
      // 完整 `event.input` 里已经没有它。所以上游不发 `tool-input-delta` 时这里没有标题，
      // 界面退回工具名。
      const inputText = inputTexts.get(event.toolCallId) ?? ''
      inputTexts.delete(event.toolCallId)
      const { label } = annotate({
        toolCallId: event.toolCallId,
        toolName: event.toolName,
        inputText,
        phase: 'settled'
      })
      if (label) callLabels.set(event.toolCallId, label)
      flushDelta()
      const display = toolDisplayFields(event.toolName)
      opts.onEvent?.({ ...event, ...(label ? { label } : {}), ...display })
      return
    }
    if (event.type !== 'tool-call-delta') {
      flushDelta()
      opts.onEvent?.(event.type === 'finish' && historyUsage?.queries ? { ...event, historyReceipt: historyUsage } : event)
      return
    }
    // 换了工具：上一个的尾巴先结掉（不同 id 的增量不能拼在一起）
    if (pendingDelta && pendingDelta.toolCallId !== event.toolCallId) flushDelta()
    const toolName = pendingDelta?.toolName ?? event.toolName
    pendingDelta = {
      toolCallId: event.toolCallId,
      ...(toolName ? { toolName } : {}),
      text: (pendingDelta?.text ?? '') + event.inputTextDelta
    }
    // 累积整段（标题要用）；切换 id 时上面已经 flush 过旧的那一格
    inputTexts.set(event.toolCallId, (inputTexts.get(event.toolCallId) ?? '') + event.inputTextDelta)
    const now = Date.now()
    if (
      pendingDelta.text.length >= INPUT_DELTA_FLUSH_CHARS ||
      now - lastDeltaFlushAt >= INPUT_DELTA_FLUSH_MS
    ) {
      flushDelta()
    }
  }

  /**
   * finish 帧上的「这一轮工作了多久」。
   *
   * 有 `usage` 时它自带 `durationMs`（**别再重复给**，两个数会打架），没有时单独给一个
   * 裸耗时 —— **被中止 / 出错的那一轮常常一个 usage chunk 都没收到**（用户点停止时模型
   * 可能正卡在思考或工具执行里），可「已经工作了 3 分 12 秒」仍然是用户想看的信息：
   * 缺了这个数，折叠条抬头只能退回「思考 ×5 · 工具调用 ×5」的计数摘要
   * （见 `packages/agent-kit/.../message-parts.tsx` 的 `durationMs`）。
   */
  const finishTiming = (
    usage?: TurnUsage
  ): { usage?: TurnUsage; durationMs?: number } =>
    usage ? { usage: { ...usage, ...(contextMeasurement ? { contextMeasurement } : {}) } }
      : { durationMs: Math.max(0, Date.now() - startedAt) }

  /**
   * 静态部分（系统提示词 + 工具集）整轮只建一次：它们同时是**上下文估算**的输入
   * （见 `estimateBaseTokens`），重建不会变，但每次尝试重算会白跑一遍 schema 序列化。
   */
  // 根文档（AGENTS.md）与子目录规则都由内置插件处理：前者走 `prompt.section` 的函数段，
  // 后者挂在 `tool:result` 上（见 `plugins/context-injection`）。运行时这里只提供坐标与证据。
  /**
   * 装配输入：运行时把 scope / 权限通道 / 事件出口 / 行为开关汇总成这一份，
   * 再交给调用方的 `assemble`（或标准装配）。装配函数是**纯函数**，不碰 context。
   */
  const evidence = () => historyEvidence([...(opts.evidenceHistory ?? opts.history), liveEvidence])
  const assemblyDeps: AgentAssemblyDeps = {
    workspace,
    ...(opts.workspaceBackend ? { workspaceBackend: opts.workspaceBackend } : {}),
    skills: opts.skills,
    ...(opts.permissionMode ? { permissionMode: opts.permissionMode } : {}),
    ...(opts.getPermissionMode ? { getPermissionMode: opts.getPermissionMode } : {}),
    ...(opts.sandboxMode ? { sandboxMode: opts.sandboxMode } : {}),
    ...(opts.requestConfirm
      ? {
          // 审批卡标题：工具层只报 toolCallId，标题由插件 `tool:annotate` 那一路算好后在这里补。
          // 插件停用 / 上游没给入参增量时就没有 label，卡片退回通用文案。
          requestConfirm: (req: AgentConfirmInput) => {
            const label = callLabels.get(req.toolCallId)
            // 已有 label（助手那条链会先写「SSH 主机 · 根目录」）就往后追加，不覆盖
            const merged = label ? (req.label ? `${req.label} · ${label}` : label) : req.label
            return opts.requestConfirm!({ ...req, ...(merged ? { label: merged } : {}) })
          }
        }
      : {}),
    ...(opts.commandStops ? { commandStops: opts.commandStops } : {}),
    ...(opts.commandDetaches ? { commandDetaches: opts.commandDetaches } : {}),
    ...(opts.onAdoptCommand ? { onAdoptCommand: opts.onAdoptCommand } : {}),
    ...(opts.taskBridge ? { taskBridge: opts.taskBridge } : {}),
    ...(opts.onBackgroundCommand ? { onBackgroundCommand: opts.onBackgroundCommand } : {}),
    onEvent: (event) => emitEvent(event),
    ...(opts.extraTools ? { extraTools: opts.extraTools } : {}),
    ...(opts.plugins ? { plugins: opts.plugins } : {}),
    ...(opts.extraPrompt ? { extraPrompt: opts.extraPrompt } : {}),
    historyUsage,
    evidence,
    // 预算只报**总量**：续跑时本次尝试的剩余会变，那部分由边界提醒现算（见 onStepBoundary）
    maxSteps: opts.maxSteps ?? MAX_STEPS
  }
  const assembly = opts.assemble ? await opts.assemble(assemblyDeps) : assembleStandard(assemblyDeps)
  /** 挂载后的静态部分：`hooks` / `ctx` 恒存在（由本轮自建，收尾统一卸载） */
  const agentSetup = await mountAssembly(assembly, assemblyDeps)
  /** 这一轮声明的子智能体能力（没有 = 一个派活工具都不挂） */
  const subagentCaps = assembly.capabilities?.subagents
  /**
   * 工具调用开关关掉时**一个工具都不下发**（`AiModelSettings.toolCall`）。
   *
   * 闸放在这里而不是装配函数里：所有 profile 的装配产物都要过这一关。提示词里补一句
   * 能力限制 —— 否则系统提示词还在教模型怎么用工具，它只能输出假的工具调用文本。
   *
   * 工具 schema 的**装修饰**（如 `intent`）由插件在 `mountAssembly` 里做完了，所以这里
   * 直接拿到的就是最终工具集；估算 `estimateBaseTokens` 也就把装饰字段算进去了。
   */
  const toolsForModel = modelSettings.toolCall ? agentSetup.tools : {}
  const setupForModel = modelSettings.toolCall
    ? agentSetup
    : {
        ...agentSetup,
        instructions:
          agentSetup.instructions +
          '\n\n[Capability limitation] Tool calling is disabled for this model. Do not attempt to call tools or output tool-call JSON. ' +
          'Answer using only the conversation. If file access or command execution is needed, ask the user to switch to a model with tool calling enabled.',
        tools: toolsForModel
      }
  const baseTokens = await estimateBaseTokens(setupForModel.instructions, toolsForModel)
  const environmentDigest = await contextEnvironmentDigest(
    effectiveModel,
    `${setupForModel.instructions}\n${JSON.stringify(subagentCaps ?? null)}`,
    toolsForModel
  )

  // `turn:start`：静态部分（提示词 / 工具集）已定稿、即将发第一次请求。
  // 放在这里而不是更早，是为了让插件看到的本轮提示词就是最终那一份。
  agentSetup.hooks.emit(HOOKS.turnStart, {
    turnId,
    workspaceId: workspace.id,
    workspaceName: workspace.name
  } satisfies TurnStartPayload)

  /**
   * 本轮最近一次成功压缩后的估算占用（含 base）；undefined = 本轮还没压过。**跨重试保持**。
   *
   * 两条都要靠它：
   * - 重发用的 messages 已经是压缩后的，不能因为「估算超阈值」再压一遍（摘要刚注入就再压
   *   一次 = 拿摘要去压摘要，只会丢信息）；
   * - 但压缩**把占用压回了触发线以下**、之后又涨上去，必须允许压第二次 —— 以前一轮只压一次，
   *   长任务里压缩完继续涨到 90% 以上就再也没人管（用户报的）。
   *
   * 压完仍在触发线以上（尾部最后一步自己就超了）时不再压：再切也是同一个切点。
   */
  let compactedTo: number | undefined = opts.compactedThisTurn ? Number.POSITIVE_INFINITY : undefined
  /**
   * `compactedTo` 是按**压缩当时**的窗口估出来的抑制状态。运行中图改窗口后，新窗口的
   * 触发线更低、尾部预算更小，旧抑制不再适用 —— 记着那次压缩对应的窗口值，变了就作废，
   * 否则「调低窗口立即生效」会被卡死（60k 的旧占用永远比不过 40k 窗口的 32k 触发线）。
   * undefined = 本轮还没压过 / 抑制已作废。
   */
  let compactedAtWindow: number | undefined = undefined
  /** 首步失败没有续跑断点，但成功压缩后的输入仍必须跨重试保留。 */
  let compactedInput: EngineMessages | null = null
  let userMessageIds: string[] = []

  // 重试循环：每一次「尝试」要么是完整的一轮（建 Agent → 建流 → 消费流），要么是
  // **断点续跑**（上一次已经跑完若干步 → 从那份消息接着发）。
  // 重来条件：可重试的这一次请求（网络中断 / 上游空响应）、未到次数上限，
  // 并且 —— 要么有断点（续跑不重跑工具），要么压根没执行过工具（整轮重来才不会重复副作用）。
  for (;;) {
    contextMeasurement = undefined
    /**
     * 这次尝试**首个内容事件**的时刻（判「上游回了个空响应」还是「吐了半截才失败」用）、
     * 模型上报的原始用量、本轮上下文估算。
     *
     * TPS 的分母不用它 —— 那个是轮级的 `turnGenClock`（只累计有输出增量的时间片）。
     * **每次尝试各算一份**：放到 try 外面是为了 catch（异常 / 中止）分支里也能把已产出的
     * token 补推出去 —— 路由侧只在 finish 事件带 usage 时才落盘（见 chat/route.ts 的 onEvent）。
     */
    let firstOutputAt: number | null = null
    /**
     * 这一次尝试里**流内已经报过分**的错误文案（引擎把上游 / AI SDK 的 error part 转成的
     * `error` 事件）。null = 没报过。
     *
     * 只在「一个内容都没产出」时攒着、不当场下发 —— 那种尝试收尾时还会合成一条
     * 「上游返回空响应」，两条 `⚠️ ` 各挂一颗「重新加载」，同一个故障被说了两遍。
     * 见流循环里的 error 分支与收尾处的失败判定。
     */
    let attemptError: string | null = null
    /**
     * 这一次尝试**是否已经产出了实质内容**（正文 / 思考有字，或已发出工具调用）。
     *
     * 命中就把 `retries` 清零 —— 上游已经正常工作了，之后若再失败属于**新的一段**故障，
     * 不该继续吃开头几次抖动消耗掉的额度（见 `retries` 的注释）。
     *
     * ⚠️ 判据只认「带内容的事件」：`finish` / `usage` 这类收尾事件**不算**。空响应尝试
     * 也会收到 `finish`，拿它当产出就等于给「上游永远回空」开了无限重试（次数永远不涨）。
     */
    let attemptProduced = false
    /**
     * 这条错误是不是**已经下发给前端**了。有产出时不攒着、当场下发，收尾处就不能再说一遍
     * （重试用尽时的终态分支用它去重）。
     */
    let errorSent = false
    let rawUsage: RawUsage | null = null
    /** 本轮**最后一次请求**的上下文大小（见 `TurnUsage.contextTokens`） */
    let contextTokens: number | undefined
    let requestContext: { messages: EngineMessages; used: number } | undefined
    try {
      // ⚠️ 构造 Agent 也要放进 try：`resolveModel` 会因为「模型配置不对」这类问题抛错，
      // 放在外面会让整轮**一个事件都不发**（前端只能干等，日志里也看不到原因）
      // 子智能体（subagent）：每次尝试都现建，和父 agent 同一节奏；不启用时 undefined，
      // 不挂 `agents` 也不传 `delegation`。
      // 工具调用关掉的模型也不挂子智能体 —— 派活本身就是一个工具，下发了也用不了。
      /**
       * 窗口按「用到的那一刻」取值：用户在轮中调低窗口后，下一个步骤边界的压缩判定
       * 和 `context-usage.size` 立刻跟着变（见 `getContextWindow` 的选项说明）。
       */
      const windowOf = (): number =>
        opts.getContextWindow?.() ?? opts.contextWindow ?? defaultContextWindowFromEnv()
      // compactedThisTurn=true 时抑制状态来自上一轮 / 上一条 run，按本轮起始窗口锚定；
      // 否则等本轮真压过一次再记（见 runCompaction 里对 compactedAtWindow 的赋值）。
      if (compactedTo !== undefined && compactedAtWindow === undefined) {
        compactedAtWindow = windowOf()
      }
      /** 本次尝试的**起点**：有断点就接着上一次失败的那一步，没断点才按老路走。 */
      /**
       * 内联附件（base64）的**整轮**预算：主历史的组装与运行中插话共用一份，
       * 同一张图跨多次组装只扣一次（见 `createInlineBudget`）。
       * 每次「尝试」各建一份 —— 重试是从全量历史重新起跑。
       */
      const inlineBudget = createInlineBudget()
      let messages: EngineMessages
      if (resumeMessages) {
        messages = resumeMessages
      } else if (compactedInput) {
        messages = [...compactedInput]
      } else {
        const groups = await toModelMessageGroups(opts.history, {
          resolveAttachment: opts.resolveAttachment,
          inlineBudget,
          allowImages: modelSettings.imageInput
        })
        messages = groups.flat()
        userMessageIds = modelUserMessageIds(opts.history, groups)
      }
      /**
       * 兜底值（估算）：一轮里**连一个 usage 都没收到**（立刻中止 / 上游直接失败）时，
       * 圆环至少还有个数。真正显示的值在收尾时用上游 usage 覆盖。
       */
      contextTokens = baseTokens + estimateMessagesTokens(messages)

      /** 本轮还能不能再压一次（判据见 `compactedTo`） */
      const mayCompactAgain = (): boolean => {
        const window = windowOf()
        if (compactedTo !== undefined && compactedAtWindow !== window) {
          // 运行中图改了窗口：旧抑制是按旧窗口算的，作废，按新窗口从头判一次
          compactedTo = undefined
        }
        return compactedTo === undefined || compactedTo < compactionThresholdTokens(window, opts.compactionThreshold)
      }
      /**
       * 跑一次上下文压缩：摘要逐帧推给前端（与思考同一套折叠块），压缩后的消息 =
       * 一条带框题的 user 摘要消息 + 原样保留的尾部。失败返回 undefined，保持原上下文。
       *
       * 框题必须写清「这是压缩摘要、不是新任务」，否则模型会把它当用户新指令、
       * 丢掉原本在做的事（与运行中插话踩过同一个坑，见 onStepBoundary 的 steer 框题）。
       */
      const runCompaction = async (input: EngineMessages): Promise<EngineMessages | undefined> => {
        if (!mayCompactAgain()) return undefined
        // 这次压缩按同一个窗口值算：摘要请求是异步的，滑块途中再改也不能让预算与锚点错配
        const compactionWindow = windowOf()
        let started = false
        const result: CompactResult | undefined = await compactContext({
          model: resolveModel(effectiveModel) as unknown as Parameters<typeof compactContext>[0]['model'],
          messages: input,
          // 保留下来的尾部自己不能把窗口又顶回触发线上
          maxTailTokens: compactionTailBudget(
            compactionWindow,
            opts.compactionTarget,
            baseTokens,
            opts.compactionMaxOutputTokens,
            opts.compactionSafetyMargin,
            opts.compactionThreshold
          ),
          maxContextTokens: compactionTargetTokens(compactionWindow, opts.compactionTarget, opts.compactionThreshold),
          baseTokens,
          ...(opts.compactionMaxOutputTokens !== undefined ? { maxOutputTokens: opts.compactionMaxOutputTokens } : {}),
          ...(opts.compactionSafetyMargin !== undefined ? { safetyMarginTokens: opts.compactionSafetyMargin } : {}),
          userMessageIds,
          signal: runSignal,
          /**
           * 摘要请求一发出就先推一帧空的 delta（带 before）：前端据此立刻立起「正在压缩」块，
           * 消息底部那行「正在思考…」随之撤掉 —— 不必等摘要的第一个字
           * （思考型模型的首字要等十几秒，那期间底部一直转着「正在思考」，用户报的）。
           */
          onStart: (before) => {
            started = true
            emitEvent({ type: 'compaction-delta', delta: '', before })
          },
          onDelta: (delta) => emitEvent({ type: 'compaction-delta', delta }),
          onFailure: (message) => emitEvent({ type: 'error', message })
        })
        if (!result) {
          if (started) emitEvent({ type: 'compaction-abort' })
          return undefined
        }
        compactedInput = [compactionSummaryMessage(result.text), ...result.kept]
        compactedTo = baseTokens + estimateMessagesTokens(compactedInput)
        compactedAtWindow = compactionWindow
        emitEvent({
          type: 'compaction-end',
          after: result.afterTokens,
          retainedFrom: result.retainedFrom,
          ...(result.compactedThrough ? { compactedThrough: result.compactedThrough } : {}),
          ...(result.tailBudgetMet !== undefined ? { tailBudgetMet: result.tailBudgetMet } : {})
        })
        return [...compactedInput]
      }

      /** 开始前判断：用已有的真值 / 估算数，达到窗口阈值就先压缩再发第一次请求 */
      if (
        !resumeMessages &&
        shouldCompact(contextTokens, windowOf(), opts.compactionThreshold)
      ) {
        const compacted = await runCompaction(messages)
        if (compacted) {
          messages = compacted
          contextTokens = baseTokens + estimateMessagesTokens(messages)
        }
      }

      /**
       * 子智能体：每个 id 一个 `agent-<id>` 工具，`execute` 里跑一条独立的子 run
       * （见 `subagents.ts`）。不启用时是空对象 —— 与没有这个能力时逐字节一致。
       */
      const delegation =
        modelSettings.toolCall &&
        ((subagentCaps?.ids.length ?? 0) > 0 || Boolean(opts.taskBridge))
          ? buildDelegationTools(subagentCaps?.ids ?? [], {
              loopGuard: opts.loopGuard,
              workspacePath: workspace.path,
              workspaceName: workspace.name,
              ...(opts.workspaceBackend ? { backend: opts.workspaceBackend } : {}),
              model: effectiveModel,
              // 子智能体用全部工具，但权限 / 沙箱 / 审批沿用父轮（不是另开一条通道）
              ...(opts.permissionMode ? { permissionMode: opts.permissionMode } : {}),
              ...(opts.getPermissionMode ? { getPermissionMode: opts.getPermissionMode } : {}),
              ...(opts.sandboxMode ? { sandboxMode: opts.sandboxMode } : {}),
              ...(opts.requestConfirm ? { requestConfirm: opts.requestConfirm } : {}),
              ...(opts.skills ? { skills: opts.skills } : {}),
              ...(subagentCaps?.model
                ? { subagentModel: withModelApiStyle(subagentCaps?.model) }
                : {}),
              ...(subagentCaps?.maxSteps ? { maxSteps: subagentCaps?.maxSteps } : {}),
              ...(subagentCaps?.defs ? { definitions: subagentCaps?.defs } : {}),
              ...(subagentCaps?.overrides ? { overrides: subagentCaps?.overrides } : {}),
              ...(subagentCaps?.perIdModels
                ? {
                    perIdModels: Object.fromEntries(
                      Object.entries(subagentCaps?.perIdModels).map(([id, config]) => [
                        id,
                        withModelApiStyle(config)
                      ])
                    )
                  }
                : {}),
              ...(subagentCaps?.images ? { images: subagentCaps?.images } : {}),
              // 父轮装配出的插件工具通用透传给子 run（不按插件工具名硬编码）
              ...(Object.keys(agentSetup.pluginTools).length
                ? { pluginTools: agentSetup.pluginTools }
                : {}),
              /**
               * 子 run 的事件**不经过父流**（它是工具里自己起的流），所以看门狗的心跳
               * 必须在这里刷新 —— 否则一个跑了 3 分钟但一直在吐字的子智能体会被当成卡死。
               */
              emit: (event: AgentStreamEvent) => {
                if (
                  (event.type === 'subagent-start' ||
                    event.type === 'subagent-event' ||
                    event.type === 'subagent-end') &&
                  event.toolCallId
                ) {
                  const info = activeDelegations.get(event.toolCallId)
                  if (info) info.lastAt = Date.now()
                  /**
                   * 派活的 `tool-result` 来得早（只是一个 taskId），所以「这个子智能体结束了吗」
                   * 只能看 `subagent-end` —— 在这里注销，看门狗才盯得住后台跑着的那一段。
                   */
                  if (event.type === 'subagent-end') activeDelegations.delete(event.toolCallId)
                }
                // 子 run 的工具调用也补上展示元数据 / 插件归属（父轮出口不认嵌套事件）
                if (event.type === 'subagent-event' && event.event.type === 'tool-call') {
                  emitEvent({
                    ...event,
                    event: {
                      ...event.event,
                      ...toolDisplayFields(event.event.toolName)
                    }
                  })
                  return
                }
                emitEvent(event)
              },
              signal: runSignal,
              /**
                * 单条停止：派活卡上的停止钮与 `run_command` 走**同一张表**、
               * 同一个 `POST /api/chat/command/stop` —— 停一个子智能体不必废掉整轮。
               */
              ...(opts.commandStops ? { commandStops: opts.commandStops } : {}),
              ...(opts.commandDetaches ? { commandDetaches: opts.commandDetaches } : {}),
              ...(opts.onAdoptCommand ? { onAdoptCommand: opts.onAdoptCommand } : {}),
              ...(opts.onBackgroundCommand ? { onBackgroundCommand: opts.onBackgroundCommand } : {}),
              ...(opts.taskBridge ? { taskBridge: opts.taskBridge } : {}),
              stats
            })
          : null
      // 每次 attempt 覆盖收尾函数：重试 / 收尾时要把这一批后台派活掐掉（见上面的注释）
      settleDelegations = delegation?.settle ?? null

      type EngineInput = Parameters<typeof runEngine>[0]
      const engineTools = { ...toolsForModel, ...(delegation?.tools ?? {}) } as EngineInput['tools']
      /** 进入本次尝试时整轮已完成的步数（续跑时非 0）：checkpoint 的基数，见那里 */
      const stepsAtAttemptStart = resumeSteps
      /** 本次尝试的步数预算（续跑会扣掉已跑的，见下面的 `maxSteps`） */
      const attemptBudget = Math.max(1, (opts.maxSteps ?? MAX_STEPS) - resumeSteps)
      /**
       * 有没有工具可「禁」：`tool_choice: 'none'` 在**一个工具都没下发**时是非法请求
       * （OpenAI 明确报 tool_choice is only allowed when tools are specified）。
       * 关掉工具调用的模型走不到末步钉住这条路。
       */
      const hasTools = Object.keys(engineTools).length > 0
      /** 末步是否已经被钉成纯文本（撞没撞上限的判据之一，见 `finished.steps` 那一段） */
      let forcedWrapUp = false

      const engine = runEngine({
        model: resolveModel(effectiveModel) as unknown as EngineInput['model'],
        system: setupForModel.instructions,
        messages,
        tools: engineTools,
        // 续跑会新建一个引擎，步数预算要扣掉已经跑完的：否则每续跑一次都是一份完整的
        // `MAX_STEPS`，一个反复失败的轮次能把步数上限放大很多倍
        maxSteps: attemptBudget,
        loopGuard,
        hasPendingSteer: opts.hasPendingSteer,
        abortSignal: runSignal,
        toolCallConcurrency: resolveToolCallConcurrency(opts.toolCallConcurrency),
        ...(maxOutputTokens !== undefined ||
          temperature !== undefined ||
          opts.reasoningEffort !== undefined
          ? {
              modelSettings: {
                ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
                ...(temperature !== undefined ? { temperature } : {}),
                ...(opts.reasoningEffort !== undefined
                  ? { reasoningEffort: opts.reasoningEffort }
                  : {})
              }
            }
          : {}),
        /**
         * 工具步骤边界（下一次请求之前）。这里是唯一能安全介入的位置：
         * 1. 推一帧 `context-usage`，让圆环在一轮之内也走；
         * 2. 插件步骤上下文（时间 / 临近上限的预算）进消息尾部；最后一步由宿主钉成纯文本；
         * 3. 消费一条运行中插话，追加成 user 消息。
         *
         * ⚠️ 不再需要 `isFinal` 判断 —— `prepareStep` 只在「还有下一步」时被调用。
         */
        onStepBoundary: async ({ messages: current, stepNumber, measurement, previousStep }) => {
          if (previousStep) previousStepTiming = previousStep
          let next = current
          /**
           * 记下断点：这一步已经跑完（`current` 里含它的 assistant 消息与工具结果），
           * 下一次请求万一失败，下次尝试就从这个**完整**的消息数组接着发 —— 已完成的部分
           * 不重跑，也就没有「整轮重来」的重复副作用。
           *
           * 存的是返回给引擎的 `next`（可能被插话 / 预算提醒改过），不是入参
           * `current`：续跑要接的是**实际发出去的那份上下文**。
           *
           * 顺带决定这一步要不要**钉成纯文本**（`toolChoice: 'none'`）：剩余步数只够这一步
           * 时，与其让模型再发起一批工具调用、然后被 `stepCountIs` 硬停（用户拿到一个
           * 「工具跑完但没下文」的空回复），不如强制它把结论写出来。
           */
          const checkpoint = (value: EngineMessages) => {
            // 只在前缀未改写时保留上次测量的校准差额；前缀变了就用新数组重新估算。
            const old = requestContext
            const retained = old && value.length >= old.messages.length &&
              contextMessagesDigest(value.slice(0, old.messages.length)) === contextMessagesDigest(old.messages)
            const used = retained
              ? old.used + estimateMessagesTokens(value.slice(old.messages.length))
              : baseTokens + estimateMessagesTokens(value)
            requestContext = { messages: [...value], used }
            // `prepareStep` 也会在首个请求前以 stepNumber=0 调用；只有已完成至少一步时，
            // 当前消息才是可安全续跑的检查点，原始输入不能让半截首轮输出误标为 resume。
            if (stepNumber > 0) {
              // 浅拷贝避免引擎后续原地修改消息数组，破坏边界快照。
              resumeMessages = [...value]
              // 续跑会新建引擎，stepNumber 从 0 重新数，所以加上本次尝试的步数基数。
              resumeSteps = stepsAtAttemptStart + stepNumber
            }
            const forceFinal =
              FORCE_FINAL_TEXT_STEP &&
              hasTools &&
              stepBudgetRemaining({
                maxSteps: attemptBudget,
                used: stepNumber
              }) <= 1
            if (forceFinal) forcedWrapUp = true
            return {
              messages: value,
              ...(forceFinal ? { toolChoice: 'none' as const } : {})
            }
          }
          /**
           * 显示与判据用**同一个数**：`真值 + 本步新增的估算`，没有真值才全量估算。
           * 两条腿互相兜底 —— 估算漏了某种 part 形状时真实值兜住，真实值过期时
           * （第一步）估算兜住。
           */
          const estimatedAll = baseTokens + estimateMessagesTokens(next)
          const measuredTokens = measuredContextTokens(measurement?.usage)
          const priorMeasurement = opts.history.findLast((m) => m.role === 'assistant' && m.usage?.contextMeasurement)?.usage?.contextMeasurement
          const priorTokens = stepNumber === 0
            ? reuseContextMeasurement(next, environmentDigest, priorMeasurement) : undefined
          const realWithTail = measuredTokens !== undefined && measurement &&
            contextMessagesDigest(measurement.messages) === contextMessagesDigest(next)
            ? measuredTokens + estimateMessagesTokens(measurement.toolMessages)
            : priorTokens ?? 0
          const baseline = requestContext
          const calibrated = baseline && next.length >= baseline.messages.length &&
            contextMessagesDigest(next.slice(0, baseline.messages.length)) === contextMessagesDigest(baseline.messages)
            ? baseline.used + estimateMessagesTokens(next.slice(baseline.messages.length)) : estimatedAll
          const observedContextTokens = contextUsed(realWithTail, calibrated)
          requestContext = { messages: [...next], used: observedContextTokens }
          contextTokens = observedContextTokens
          emitEvent({
            type: 'context-usage',
            used: observedContextTokens,
            size: windowOf(),
            base: baseTokens
          })
          /**
           * 轮中自动压缩：步边界发现占用到了触发线，就把切点之前的历史换成摘要。
           * 一轮里可以压多次 —— 前提是上一次压缩把占用压回了触发线以下、或窗口变过（见 `compactedTo`）。
           *
           * 必须在 `checkpoint(next)` 之前 —— 续跑断点记的要是压缩后的消息，
           * 否则下一次重试会把已经压掉的旧历史又拉回来。
           */
          if (
            shouldCompact(observedContextTokens, windowOf(), opts.compactionThreshold)
          ) {
            const compacted = await runCompaction(next)
            if (compacted) {
              next = compacted
              contextTokens = baseTokens + estimateMessagesTokens(next)
              // 前缀已经改写：校准基线换成压缩后的这份，下一步的占用 = 这个数 + 新增尾巴的估算
              // （不换的话下一步只能退回全量估算）
              requestContext = { messages: [...next], used: contextTokens }
              emitEvent({
                type: 'context-usage',
                used: contextTokens,
                size: windowOf(),
                base: baseTokens
              })
            }
          }
          // 插件只返回文本，不接触完整历史；无插件 = 无注入，预算硬闸仍独立生效。
          // 在压缩之后、checkpoint 之前挂：续跑带实际发出的内容，合成 user 消息不作压缩轮边界。
          const stepInfo: StepContextInput = {
            usedSteps: stepsAtAttemptStart + stepNumber,
            maxSteps: opts.maxSteps ?? MAX_STEPS,
            elapsedMs: Math.max(0, performance.now() - monotonicStartedAt),
            ...(previousStepTiming ? { previousStep: previousStepTiming } : {})
          }
          const stepText = agentSetup.hooks.waterfall(HOOKS.stepContext, [stepInfo], () => '')
          next = applyStepContext(next, stepText)

          const steer = (await opts.pollSteer?.()) ?? null
          if (!steer) return checkpoint(next)
          loopGuard.reset()
          steered = true
          // 先广播再注入：服务端据此记下「parts 到此为止」的切片边界。
          opts.onEvent?.({ type: 'user-injected', message: steer })
          const steerText = steer.parts
            .filter((p) => p.type === 'text')
            .map((p) => p.text)
            .join('\n')
            .trim()
          /**
           * 插话带的附件：这里是 **ModelMessage** 的 part 形状（与 `toModelMessages`
           * 产出的那条路一致）。写错形状**不会报错**，附件会被静默丢掉。
           */
          const allSteerFiles = steer.parts.flatMap((p) =>
            p.type === 'file' ? [{ mediaType: p.mediaType, url: p.url, name: p.name }] : []
          )
          // 模型不收图片：插话里的图片同样摘掉，并在框题里明说（与 toModelMessages 同口径）
          const steerFiles = modelSettings.imageInput
            ? allSteerFiles
            : allSteerFiles.filter((f) => !f.mediaType.startsWith('image/'))
          const omittedSteerImages = allSteerFiles.length - steerFiles.length
          // 只带附件、没写文字的插话：框题里补一句，免得模型看到一条空的「插话」正文
          const steerBody =
            [
              steerText,
              omittedSteerImages > 0
                ? `(${omittedSteerImages} image(s) omitted because image input is disabled for the current model.)`
                : ''
            ]
              .filter(Boolean)
              .join('\n') ||
            (steerFiles.length
              ? '(This follow-up contains attachments but no text.)'
              : '(This follow-up has no sendable content.)')
          /**
           * 附件的投递与主历史同一套（`attachmentParts`）：没有公网地址时同样走内联字节，
           * 预算与主历史共用一份 —— 插话带的大图不会绕过整轮上限。
           */
          const steerAttachments = await attachmentParts(steerFiles, {
            resolveAttachment: opts.resolveAttachment,
            budget: inlineBudget,
            // 插话会与完整历史一起进入下一次请求，历史已发过的同 URL 附件不再重复内联。
            omitCounted: true
          })
          // 形状由 `attachmentParts` 统一产出（FilePart），这里只负责拼成一条消息
          const steerContent: unknown[] = [...steerAttachments.parts]
          for (const note of steerAttachments.notes) {
            steerContent.push({ type: 'text', text: note })
          }
          /**
           * ⚠️ 注入给模型的文本必须**带框**：插话是一条普通 user 消息，而模型天然把
           * 「最后一条 user 消息」当成当前任务 —— 原样发的话，用户一句问话就会把整轮
           * 任务接管过去。框里点明「这是运行中插话、不是新任务」，末尾再禁掉复述
           * （不写这句时模型每轮续跑都会先客套 + 照抄插话原文）。
           *
           * 只改**模型上下文**：`user-injected` 广播出去的那条与落盘历史都保持用户原话。
           */
          steerContent.push({
            type: 'text',
            text:
              `[User follow-up while the task is running]\n${steerBody}\n` +
              '(This is a follow-up during the current task, not a new task. Incorporate it into the ongoing work: answer it if needed or adjust direction, while continuing the original task. Do not restart from scratch or abandon the original task. ' +
              'Do not begin your reply by repeating or quoting the follow-up or this heading; the user has already seen it. Continue working directly and mention it briefly at most.)'
          })
          next = [
            ...next,
            { role: 'user', content: steerContent } as unknown as EngineInput['messages'][number]
          ]
          userMessageIds.push(steer.id)
          // 插话后的上下文也记下来（`steered` 会让这一轮不再自动重试，这里是防御性的）
          return checkpoint(next)
        }
      })
      /**
       * ⚠️ 不能直接 `for await`：看门狗需要在「一个事件都不来」时打断等待，
       * 而 for-await 会一直挂在 `next()` 上。手动拿迭代器，每次 `next()` 与
       * 「子智能体剩余空闲时间」赛跑。
       */
      const streamIterator = engine.events[Symbol.asyncIterator]()
      let pendingChunk = streamIterator.next()
      for (;;) {
        if (runSignal.aborted) {
          void pendingChunk.catch(() => undefined)
          break
        }
        const idleRemaining = subagentIdleRemaining()
        let idleTimer: ReturnType<typeof setTimeout> | null = null
        let idleTimedOut = false
        let chunkResult: IteratorResult<AgentStreamEvent> | null = null
        try {
          chunkResult =
            idleRemaining === null
              ? await pendingChunk
              : await Promise.race([
                  pendingChunk,
                  abortedSignal,
                  new Promise<null>((resolve) => {
                    idleTimer = setTimeout(() => {
                      idleTimedOut = true
                      resolve(null)
                    }, Math.max(0, idleRemaining))
                  })
                ])
        } finally {
          if (idleTimer) clearTimeout(idleTimer)
        }
        // 中止优先于看门狗：两个 race 同时落地时按「用户主动停止」收场，别报成超时。
        if (runSignal.aborted) {
          void pendingChunk.catch(() => undefined)
          break
        }
        if (idleTimedOut) {
          /**
           * 定时器到点只是「父流这段时间没事件」，不等于子智能体卡死 —— 子 run 的事件不走
           * 父流，它可能正在正常吐字。真正的判定在 `fireSubagentWatchdog` 里（按每个
           * 子智能体各自的 `lastAt` 算），没判超时就继续等。
           */
          if (!fireSubagentWatchdog()) continue
          void pendingChunk.catch(() => undefined)
          void Promise.resolve(streamIterator.return?.()).catch(() => undefined)
          break
        }
        if (!chunkResult || chunkResult.done) break
        const event = chunkResult.value
        pendingChunk = streamIterator.next()
        /**
         * 流内 `error` = **这次请求失败了**（引擎把上游 / AI SDK 的 error part 原样转出来，
         * 典型是上游限流 / 断网，如 `AI_APICallError: concurrency reached, current: 11, limit: 10`）。
         * 主循环已关掉 AI SDK 自己的重试（`engine.ts` 的 `maxRetries: 0`），所以这里是
         * **第一次**失败的原话，不会再包一层 `Failed after 3 attempts. Last error: …`。
         *
         * ⚠️ 一个内容都没产出的尝试里**不能当场把它下发**：这种尝试收尾时 `finishReason`
         * 会停在 `other`、首字时刻仍是 null，于是还会合成一条「上游返回空响应」——
         * 两条 `⚠️ ` 各挂一颗「重新加载」，同一个故障被说了两遍。
         * 所以先攒进 `attemptError`，收尾时按一次失败统一处理（文案优先用上游原文）。
         *
         * 已经产出过内容的**当场下发**（让用户知道后半截为什么停了），但同样记进
         * `attemptError`：这一轮其实**没跑完**（典型是模型要多步续写时，下一步请求撞上
         * 并发上限 / 断网，AI SDK 自己重试到顶）。收尾必须按失败处理，不能报成
         * `done` —— 否则半截回复被当成完整回答落盘，只剩一句不知所以的 `⚠️ `。
         */
        if (event.type === 'error') {
          attemptError = event.message
          if (firstOutputAt === null) {
            // 已攒着的工具入参增量要冲出去（`emitEvent` 平时负责这步，这里绕过了它）
            flushDelta()
            continue
          }
          errorSent = true
        }
        /**
         * 记下「这次尝试产出了实质内容」（只判一次）。真正拿它清零重试计数的是 catch 里的
         * 重试分支 —— 那里才知道这份产出**留不留得住**（能不能续跑）。
         *
         * 正文 / 思考判空串：上游常常先发一个 `delta: ''` 的占位，那不是「回复了内容」，
         * 认它会让「空响应 + 空增量」的故障无限重试。
         */
        if (
          !attemptProduced &&
          (event.type === 'tool-call' ||
            ((event.type === 'text-delta' || event.type === 'reasoning-delta') &&
              event.delta.trim() !== ''))
        ) {
          attemptProduced = true
        }
        if (event.type === 'tool-call') {
          toolExecuted = true
          // 派活工具：从这一刻开始盯它，直到对应的 tool-result 回来
          if (event.toolName.startsWith('agent-')) {
            activeDelegations.set(event.toolCallId, {
              toolName: event.toolName,
              lastAt: Date.now()
            })
          }
        }
        /**
         * 前台派活的 tool-result 在子 run 结束后才到，后台派活的 tool-result 是立即句柄。
         * 这里都不能提前摘除 watchdog 登记：真正的收工信号是 `subagent-end`（在 emit 包装里注销）。
         */
        if (
          event.type === 'tool-result' &&
          activeDelegations.has(event.toolCallId) &&
          !activeDelegations.get(event.toolCallId)?.toolName?.startsWith('agent-')
        ) {
          activeDelegations.delete(event.toolCallId)
        }
        // 子智能体的任何动静都算「它还活着」（看门狗判的是「完全没动静」）
        if (
          event.type === 'subagent-start' ||
          event.type === 'subagent-event' ||
          event.type === 'subagent-end'
        ) {
          const info = activeDelegations.get(event.toolCallId)
          if (info) info.lastAt = Date.now()
        }
        const now = Date.now()
        // 首字（正文 / 思考 / 工具参数都算）：这次尝试「产出过内容」的判据
        // （收尾时用它区分「上游回了个空响应」和「吐了半截失败」）
        if (firstOutputAt === null && event.type !== 'error') firstOutputAt = now
        /**
         * 生成窗口：**只累计有输出增量的时间片**（见 `TurnGenClock`）。
         * 工具执行 / 等审批的空窗会被 `TPS_IDLE_GAP_MS` 整段丢弃，不再把 TPS 拽低。
         */
        if (isOutputDelta(event)) markTurnOutputDelta(turnGenClock, now)
        emitEvent(event)
      }
      /**
       * ⚠️ 手动迭代 + `break` **不会**自动关掉生成器（只有 `for await` 会）。
       * 不显式 `return()` 的话，引擎的 `finally` 不跑、`engine.done` 永远不 resolve ——
       * 用户点停止后整轮就挂在这里。生成器已经跑完时 return() 是空操作。
       */
      await Promise.resolve(streamIterator.return?.()).catch(() => undefined)
      // 收尾：流跑完 / 被中止都会 resolve（引擎在 finally 里收尾，不会悬挂）
      const finished = await engine.done
      const measured = finished.contextMeasurement
      const measuredTokens = measuredContextTokens(measured?.usage)
      contextMeasurement = measured && measuredTokens !== undefined
        ? {
            environment: environmentDigest,
            messages: contextMessagesDigest(measured.messages),
            usedTokens: measuredTokens + estimateMessagesTokens(measured.toolMessages)
          }
        : undefined
      /**
       * 流结束 = 不会再有下一步，后台还跑着的派活已经没人领结论了：先收尾（它会发
       * `subagent-end`，派活卡才落得下来）。已经领过的是空操作；这一步放在拼收尾
       * 原因之前，是为了让中止的那批在 `turn:finish` 之前就把卡片收干净。
       */
      await settleDelegations?.()
      /**
       * 这次尝试的收尾失败。两种形状走同一条路：
       *
       * - 流里已经报过错（`attemptError`）—— 典型是 AI SDK 自己的 3 次重试全失败。
       *   **产出过内容也算失败**：多步续写时「下一步请求」撞上限流 / 断网，正文只吐了半截，
       *   报成 `done` 会把半截回复当成完整回答落盘（用户看到「说一半就没了」还查不出原因）。
       * - 上游静默回了个空响应（`finishReason` 归到 `other`，首字时刻仍为 null）。这条
       *   必须带「无产出」限定：有工具调用的轮次最后一步也常归到 `other`。
       *
       * 抛出去交给统一的收场（`catch` 里的重试判定 + 只报一条错误）。文案优先用上游原文：
       * 有流内错误时**别再拼一条**「上游返回空响应」—— 那正是提示重复的来源。
       * 中止不算 —— 那是用户主动停。
       */
      /**
       * 上游已上报的用量：**失败的尝试也要收下**。下面马上就要 throw，`finished` 出了 try
       * 就取不到了，而断点续跑要靠这份 usage 累加（失败那几段白烧的 token 也得显示）。
       */
      if (!rawUsage) {
        rawUsage = normalizeUsage(finished.totalUsage)
      }
      if (
        !runSignal.aborted &&
        (attemptError !== null || (firstOutputAt === null && finished.finishReason === 'other'))
      ) {
        throw attemptFailure(
          attemptError ?? '上游返回空响应（finishReason "other"，整轮没有任何内容）'
        )
      }
      // 续跑前那几段白烧的 token 一并计入（finish 帧只报最后一段的话，用户看到的数会少一截）
      rawUsage = mergeRawUsage(carriedUsage, rawUsage)
      // 与步骤边界完全同口径。部分 usage 只用于计费，不得把圆环覆盖成输出 token 数。
      const finalMeasuredTokens = measuredContextTokens(finished.lastStepUsage)
      const baseline = requestContext
      const finalEstimate = measured && baseline && measured.messages.length >= baseline.messages.length &&
        contextMessagesDigest(measured.messages.slice(0, baseline.messages.length)) === contextMessagesDigest(baseline.messages)
        ? baseline.used + estimateMessagesTokens(measured.messages.slice(baseline.messages.length))
        : measured ? baseTokens + estimateMessagesTokens(measured.messages) : contextTokens
      contextTokens = contextMeasurement?.usedTokens ?? (measured ? finalEstimate : finalMeasuredTokens ?? finalEstimate)
      if (!contextMeasurement && measured && contextTokens !== undefined) {
        contextMeasurement = {
          environment: environmentDigest,
          messages: contextMessagesDigest(measured.messages),
          usedTokens: contextTokens,
          estimated: true
        }
      }
      // 看门狗中止：不是用户主动停止，必须明确告诉用户原因，不能走 aborted 静默收场。
      if (watchdogFired) {
        const usage = rawUsage
          ? buildTurnUsage(rawUsage, startedAt, turnGenClock.genMs, contextTokens, stats.subagents)
          : undefined
        emitEvent({ type: 'error', message: watchdogFired })
        emitEvent({ type: 'finish', finishReason: 'error', ...finishTiming(usage) })
        return finish('error', usage, watchdogFired)
      }
      // 手动 break 出来的收尾：与 catch 里的中止分支同一语义，不算错误。
      // 没 abort 就说明 fullStream 是自然流尽的，走下面的正常返回。
      if (runSignal.aborted) {
        const usage = rawUsage
          ? buildTurnUsage(rawUsage, startedAt, turnGenClock.genMs, contextTokens, stats.subagents)
          : undefined
        emitEvent({ type: 'finish', finishReason: 'aborted', ...finishTiming(usage) })
        return finish('aborted', usage)
      }
      const usage = rawUsage
        ? buildTurnUsage(rawUsage, startedAt, turnGenClock.genMs, contextTokens, stats.subagents)
        : undefined
      /**
       * 撞没撞步数上限 —— **只看步数不够，也不能只看 `finishReason`**：
       *
       * - `forcedWrapUp`：最后一步被我们钉成了纯文本（`toolChoice: 'none'`）。这种情况
       *   `finishReason` 会是 `'stop'`（模型正常吐完字），但它是被闸停的 —— 模型本来
       *   还想继续，只是没机会了。
       * - `finished.steps >= attemptBudget && finishReason === 'tool-calls'`：没钉住
       *   （关掉了 `FORCE_FINAL_TEXT_STEP`，或网关不认 `tool_choice`）时由
       *   `stepCountIs` 硬停，特征是最后一步仍然是「工具调用」。
       *
       * 步数用**整轮累计**（续跑前那几段也算），用户看到的是「这一轮一共跑了多少步」。
       */
      const hitStepLimit =
        !runSignal.aborted &&
        (forcedWrapUp || (finished.steps >= attemptBudget && finished.finishReason === 'tool-calls'))
      const stop = finished.loopStop
        ? { ...finished.loopStop, steps: stepsAtAttemptStart + finished.steps }
        : hitStepLimit
        ? { stopReason: 'max-steps' as const, steps: stepsAtAttemptStart + finished.steps }
        : undefined
      emitEvent({
        type: 'finish',
        finishReason: 'done',
        ...finishTiming(usage),
        ...(stop ?? {})
      })
      return finish('done', usage, undefined, stop)
    } catch (err) {
      /**
       * 出错 / 被中止也要收派活：这条路的出口（重试或收场）不会再有下一步请求，
       * 后台子智能体留着就是白烧 token、派活卡永远转圈。`settle` 内部吞掉一切，
       * 不影响下面的错误判定与重试决策。
       */
      await settleDelegations?.()
      settleDelegations = null
      // 失败尝试的用量先并进来：下面算 usage、以及「续跑时累加白烧的 token」都以它为准
      rawUsage = mergeRawUsage(carriedUsage, rawUsage)
      const message = describeError(err)
      // 异常 / 中止时也要把已经产出的 token 补推出去（见上面 rawUsage 的注释）
      const usage = rawUsage
        ? buildTurnUsage(rawUsage, startedAt, turnGenClock.genMs, contextTokens, stats.subagents)
        : undefined
      if (watchdogFired) {
        emitEvent({ type: 'error', message: watchdogFired })
        emitEvent({ type: 'finish', finishReason: 'error', ...finishTiming(usage) })
        return finish('error', usage, watchdogFired)
      }
      // 用户主动中止：不算错误（桌面端同样是 aborted 语义）
      const aborted = runSignal.aborted || /abort/i.test(message)
      if (aborted) {
        emitEvent({ type: 'finish', finishReason: 'aborted', ...finishTiming(usage) })
        return finish('aborted', usage)
      }
      /**
       * 可重试的这一次请求（网络中断 / 上游空响应）→ 退避后重来。重来的方式有两种：
       *
       * - **断点续跑**（`resumeMessages` 非空）：上一次尝试已经跑完若干步，那些步骤的
       *   assistant 消息与工具结果都在断点里，接着**失败的那一步**重新发请求即可。已完成
       *   的工具不会重跑，所以「执行过工具」不再是否决项 —— 这正是它存在的意义。
       * - **整轮重来**（没有断点，通常是第一步就失败）：老路，前端把这次尝试的输出清掉。
       *
       * 两种都发同一条 `retry` 事件，靠 `resume` 区分前端要不要清空已渲染的内容。
       */
      const canResume = resumeMessages !== null
      /**
       * 这一段失败之前**已经产出过内容、且这份内容留得住**（能续跑，前端不清空）→ 重试
       * 计数清零，重新计。
       *
       * 语义从「整轮累计」改成「连续失败次数」（用户要求）：上游既然正常吐过内容，之后
       * 撞上限流就是新的一段故障，理应重新给足 `maxRetries`。否则开头几次抖动把额度吃光，
       * 走到中途再失败时一次机会都不剩 —— 也就是「开头重试两次，后面直接报错」。
       *
       * ⚠️ 两个限定缺一不可：
       * - `canResume`：**整轮重来**会把这次尝试的输出整个清掉（前端清空、模型也当没发生），
       *   那不算「回复了内容」；拿它清零就成了「吐半截就断」的无限重试（`agent.test.ts`
       *   里那条「半截正文 + 失败 → 重跑整轮」的用例正是在钉这个上限）。
       * - `attemptProduced`：只判能续跑还不够 —— 续跑起点是上一次留下的断点，这一次请求
       *   一个字节都没吐就撞限流（并发上限一直没降下来时就是这样）若也清零，同样会无限重试。
       */
      if (canResume && attemptProduced) retries = 0
      if (
        isRetryableAttemptError(err) &&
        !steered &&
        (canResume || !toolExecuted) &&
        retries < maxRetries
      ) {
        retries += 1
        carriedUsage = rawUsage
        emitEvent({
          type: 'retry',
          attempt: retries,
          // Infinity 无法 JSON 序列化：不限制时用 null 表示
          maxRetries: Number.isFinite(maxRetries) ? maxRetries : null,
          // 失败原文一并带上：前端那条提示据此说明「为什么在重试」（限流 / 断网 / 空响应）
          message,
          ...(canResume ? { resume: true } : {})
        })
        const waited = await sleepWithSignal(retryDelayMs(retries), runSignal)
        // 退避期间用户点了停止：按中止收场，不再重试
        if (!waited) {
          emitEvent({ type: 'finish', finishReason: 'aborted', ...finishTiming(usage) })
          return finish('aborted')
        }
        continue
      }
      // 有产出的那次尝试里，这条错误已经随流下发过（见流循环的 error 分支）—— 别再补一条
      if (!errorSent) emitEvent({ type: 'error', message })
      emitEvent({ type: 'finish', finishReason: 'error', ...finishTiming(usage) })
      return finish('error', usage, message)
    }
  }
}
