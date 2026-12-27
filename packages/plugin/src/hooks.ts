/**
 * 钩子（hook）：插件**改写** Agent 行为或接收生命周期通知的地方。
 *
 * 两种形态：
 * - **waterfall（拦截改写）**：监听器签名 `(...args, next)`。范式是
 *   `const out = next(); return 改写(out)`（around 中间件：先放行、拿下游结果再加工），
 *   也可以不调 `next()` 直接返回一个值**中断链路**（后面的监听器与兜底都不再跑）。
 *   ⚠️ 框架的 `next(新值)` **不会**把新值传给下一个监听器（`waterfall` 恒以**原始 args**
 *   调用链上的下一个），所以「按入参把新值往后推」这条陆走不通 —— 想串联改写一律用
 *   around 范式。见 Context.waterfall 的实现注释。
 * - **emit（只通知）**：`turn:start` / `turn:finish` 这类生命周期事件，参数是一个对象。
 *
 * 需要 `await` 才能算出结果的钩子走 `waterfallAsync`（`tool:result` 就是）：监听器逐个被
 * await，`next()` 返回 Promise。同步钩子（`tool:call` / `prompt:render`）保持同步，
 * 因为它们处在「一行都不该变慢」的路径上（入参增量每帧、提示词每个前缀）。
 *
 * 归属（与 `ctx.tools` 完全同款，是本模块存在的理由）：`hooks` 服务由 `runAgent`
 * 建在 **turn context** 上，插件 `ctx.hooks.on(...)` 注册的监听器因此落在 turn context、
 * 能被同一轮的 `waterfall` / `emit` 看见；而 disposer 经 `bindEffect` 记在**插件 fiber** 上，
 * 插件卸载 / 下一轮重建时自动摘掉。
 *
 * ## 会话状态钩子（`conversation:*`）挂在**长驻宿主**上
 *
 * `turn:*` 是单轮内部的钩子，ACP / 容器型会话甚至没有这个 turn context；而「一轮开始 /
 * 结束 / 在等审批 / 在等回答」是**产品层面的会话状态**，必须跨后端、跨轮次存在。
 *
 * 服务端 `apps/server/src/server/conversation-hooks.ts` 订阅全局 `eventBus`，把会话状态事件
 * 分发到每个插件**全局唯一的** hooks 服务（见 `plugin-runtime.ts`）。插件要接它们，用
 * `ctx.hooks.on('conversation:finished', ...)` 或 `ctx.inject(['hooks'], ...)` 注册。
 *
 * 监听器里**不要 await 网络请求**：这条总线是同步的，通知类插件应当 fire-and-forget
 * 并在自己的 Promise 上 catch。
 */
import { EventsService } from './services/events'
import { currentContext } from './scope'
import { withDeadline } from './resilience'
import type { Dispose, Listener } from './types'

/** 钩子名（用常量，避免各处手写字符串拼错） */
export const HOOKS = {
  /** 工具调用前：参数 `(toolName, input)`，可改写成新的 input */
  toolCall: 'tool:call',
  /**
   * 工具返回后：参数 `(toolName, output, input)`，可改写成新的 output。
   *
   * ⚠️ 这条是**异步** waterfall（`waterfallAsync`）：监听器可以 await 现读文件 / 查状态
   * 再改写（如按 `read` 的路径追加子目录规则），`next()` 返回 Promise。同步监听器照常可用。
   * 拿到 `input` 是为了知道「这次调用用了什么参数」—— 钩子只在入参之后触发，但过去只传
   * `toolName` + `output`，需要按路径做事的监听器只能猜。
   */
  toolResult: 'tool:result',
  /**
   * 工具**展示标注**：参数 `ToolAnnotationInput`，返回 `ToolAnnotation`（`{}` = 不表态）。
   *
   * 入参还在流式生成时就会被调用（`inputText` 是累积的半截 JSON），所以要保持**同步、便宜**。
   * 今天只有 `label`（步骤标题）会被引擎消费；以后加字段要同时落地契约与 UI —— 钩子是通用的，
   * 能显示什么由事件 / part / 界面决定。
   */
  toolAnnotate: 'tool:annotate',
  /** 系统提示词渲染完成后：参数 `(text)`，可改写成新的正文 */
  promptRender: 'prompt:render',
  /** 一轮开始（emit，参数 `TurnStartPayload`） */
  turnStart: 'turn:start',
  /** 一轮收尾（emit，参数 `TurnFinishPayload`） */
  turnFinish: 'turn:finish',
  /** 每次模型请求前：参数 StepContextInput，waterfall 返回要放进消息尾部的文本（空串 = 不注入）。 */
  stepContext: 'step:context',
  /** 自动压缩阈值以下：异步 waterfall，返回 true 提前请求一次安全压缩。 */
  contextShouldCompact: 'context:should-compact',
  /** 安全切分后：异步 waterfall，只允许提供摘要或补充摘要指令。 */
  contextCompact: 'context:compact',
  /** 会话一轮开跑（emit，参数 `ConversationStartedPayload`） */
  conversationStarted: 'conversation:started',
  /** 会话一轮收尾（落盘之后；emit，参数 `ConversationFinishedPayload`） */
  conversationFinished: 'conversation:finished',
  /** 工具调用在等用户审批（emit，参数 `ConversationConfirmPayload`） */
  conversationConfirm: 'conversation:confirm',
  /** 审批有了答复（emit，参数 `ConversationConfirmResolvedPayload`） */
  conversationConfirmResolved: 'conversation:confirm-resolved',
  /** Agent 在等用户回答提问（emit，参数 `ConversationFollowupPayload`） */
  conversationFollowup: 'conversation:followup',
  /** 提问有了答复（emit，参数 `ConversationFollowupResolvedPayload`） */
  conversationFollowupResolved: 'conversation:followup-resolved'
} as const

export interface CompactTriggerInput {
  engine: 'native' | 'pi'
  conversationId?: string
  usedTokens: number
  contextWindow: number
  thresholdTokens: number
  phase: 'start' | 'step'
}
export type CompactTriggerListener = (input: CompactTriggerInput, next: () => Promise<boolean>) => boolean | Promise<boolean>

export interface CompactHookInput {
  engine: 'native' | 'pi'
  conversationId?: string
  reason: 'manual' | 'threshold' | 'plugin'
  /** 仅待摘要前缀的文本表示，可能含不可信输入；不含保留尾部或附件字节。 */
  history: string
  hasAttachments: boolean
  maxOutputTokens: number
  beforeTokens: number
}
export interface CompactHookResult {
  /** 提供非空摘要可代替模型；含附件时请交还宿主处理。 */
  summary?: string
  /** 交给宿主模型时追加的摘要要求。 */
  instructions?: string
}
export type CompactHookListener = (input: CompactHookInput, next: () => Promise<CompactHookResult>) => CompactHookResult | Promise<CompactHookResult>

export type HookName = (typeof HOOKS)[keyof typeof HOOKS]

/**
 * `waterfall` 的兜底：取出「被改写的主体」。约定 —— 钩子带两个及以上参数时，
 * **第 2 个**是主体（第 1 个是名字之类的标识）；只有一个参数时它就是主体。
 * 这样兜底既接得住 `fallback(name, payload)`，也接得住监听器 `next(payload)` 的单参形态。
 */
export function hookValue(...args: unknown[]): unknown {
  return args.length >= 2 ? args[1] : args[0]
}

/** `tool:call` 监听器：`next()` 拿到下游决定的入参 */
export type ToolCallListener = (toolName: string, input: unknown, next: () => unknown) => unknown
/** `tool:result` 监听器：`next()` 拿到下游决定的返回（异步钩子，`next()` 返回 Promise） */
export type ToolResultListener = (
  toolName: string,
  output: unknown,
  input: unknown,
  next: () => Promise<unknown>
) => unknown
/**
 * `tool:annotate` 的入参：一次工具调用的「展示期上下文」。
 *
 * 刻意只给**轻量**字段（每帧都会调）：不给消息历史、不给解析后的对象 —— 需要业务参数就
 * 自己从 `inputText` 里读。
 */
export interface ToolAnnotationInput {
  toolCallId: string
  toolName: string
  /** 累积的入参文本：流式期是半截 JSON，收口（`settled`）时是完整 JSON */
  inputText: string
  /** `streaming` = 每个入参增量帧；`settled` = 完整 `tool-call` 已到达 */
  phase: 'streaming' | 'settled'
}

/**
 * 展示标注的**当前字段集**。
 *
 * ⚠️ 加字段必须同时改：`AgentStreamEvent` / `AgentMessagePart` 的对应字段、落盘折叠、
 * 界面消费点。钩子本身是通用的，但「能显示什么」不能靠插件自己发明。
 */
export interface ToolAnnotation {
  /** 工具卡的步骤标题（工具名退到明细） */
  label?: string
}

/**
 * `tool:annotate` 监听器：around 范式，把下游结果合进来
 * （`return { ...next(), label: mine }`；不表态就 `return next()`）。
 * **必须同步**：它在每个入参增量帧上都会被调一次。
 */
export type ToolAnnotateListener = (
  info: ToolAnnotationInput,
  next: () => ToolAnnotation
) => ToolAnnotation
/** `prompt:render` 监听器：`next()` 拿到下游决定的正文 */
export type PromptRenderListener = (text: string, next: () => unknown) => unknown

export interface TurnStartPayload {
  turnId: string
  workspaceId: string
  workspaceName: string
}

export interface TurnFinishPayload {
  turnId: string
  finishReason: string
  usage?: unknown
}

export type TurnStartListener = (payload: TurnStartPayload) => void
export type TurnFinishListener = (payload: TurnFinishPayload) => void

/** 宿主测量墙钟耗时，插件只负责呈现；并发工具分别记账，不能相加冒充步骤耗时。 */
export interface StepTiming {
  durationMs: number
  tools: Array<{
    toolCallId: string
    toolName: string
    /** execute 入口到返回 / 抛错，包含审批和其它等待，不等于 CPU 时间。 */
    durationMs: number
    failed: boolean
  }>
}

export interface StepContextInput {
  /** 整轮已完成的步骤，续跑不会重置。 */
  usedSteps: number
  maxSteps: number
  /** 整轮经过时间，包含重试退避、压缩和等待。 */
  elapsedMs: number
  previousStep?: StepTiming
}

export type StepContextListener = (info: StepContextInput, next: () => string) => string

/**
 * 会话状态钩子的公共坐标。
 *
 * 这是**稳定的插件 API**，刻意不直接复用 contracts 的 SSE 事件类型：传输层以后加字段
 * （或者改名）不该悄悄改变插件看到的数据形状。
 */
export interface ConversationHookTarget {
  conversationId: string
  requestId: string
  title: string
  /** 会话绑定的工作区；虚拟 / 已删工作区的会话没有这两项 */
  workspaceId?: string
  workspaceName?: string
}

export interface ConversationStartedPayload extends ConversationHookTarget {
  startedAt: number
}

export interface ConversationFinishedPayload extends ConversationHookTarget {
  finishReason: string
  excerpt?: string
  error?: string
  /** 撞上单轮步数上限时是 `'max-steps'`（与界面的「已用满 N 步」同义） */
  stopReason?: string
  loop?: { count: number; tools: string[] }
  steps?: number
  finishedAt: number
}

export interface ConversationConfirmPayload extends ConversationHookTarget {
  confirm: {
    id: string
    toolCallId: string
    toolName: string
    command: string
    /** 这一步的步骤标题（插件 `tool:annotate` 给的） */
    label?: string
    options?: Array<{ optionId: string; name: string; kind: string }>
  }
}

export interface ConversationConfirmResolvedPayload extends ConversationHookTarget {
  confirmId: string
  approved: boolean
}

export interface ConversationFollowupPayload extends ConversationHookTarget {
  followup: {
    id: string
    toolCallId: string
    title?: string
    questions: Array<{
      id: string
      question: string
      header: string
      multiSelect: boolean
      options: Array<{ label: string; description?: string }>
    }>
  }
}

export interface ConversationFollowupResolvedPayload extends ConversationHookTarget {
  followupId: string
  toolCallId: string
}

export type ConversationHookPayload =
  | ConversationStartedPayload
  | ConversationFinishedPayload
  | ConversationConfirmPayload
  | ConversationConfirmResolvedPayload
  | ConversationFollowupPayload
  | ConversationFollowupResolvedPayload

export type ConversationStartedListener = (payload: ConversationStartedPayload) => void
export type ConversationFinishedListener = (payload: ConversationFinishedPayload) => void
export type ConversationConfirmListener = (payload: ConversationConfirmPayload) => void
export type ConversationConfirmResolvedListener = (
  payload: ConversationConfirmResolvedPayload
) => void
export type ConversationFollowupListener = (payload: ConversationFollowupPayload) => void
export type ConversationFollowupResolvedListener = (
  payload: ConversationFollowupResolvedPayload
) => void

/**
 * 钩子总线：`ctx.hooks` 的实体。行为完全委托给所属 Context（与 `EventsService` 同），
 * 只是服务名不同 —— 让插件能 `inject: ['hooks']` 声明依赖，也便于测试给替身。
 */
export class HooksService extends EventsService {
  /** 通知钩子不允许异常冒回会话生命周期。 */
  emit(name: string, ...args: unknown[]): void { this.emitSafe(name, ...args) }

  /** 当前登记的监听器快照（全局 runtime 投影到每轮 turn ctx 用） */
  entries(): Array<{ name: string; listener: Listener }> {
    return this.ctx.ownListeners()
  }

  on(name: string, listener: Listener): Dispose {
    const owner = currentContext() ?? this.ctx
    return super.on(name, (...args: unknown[]) => {
      const maybeNext = args.at(-1)
      const next = typeof maybeNext === 'function' ? maybeNext as () => unknown : undefined
      let called = false, result: unknown, downstreamError: unknown, downstreamFailed = false
      const once = (): unknown => {
        if (!called) {
          called = true
          try { result = next?.() } catch (error) { downstreamFailed = true; downstreamError = error }
        }
        if (downstreamFailed) throw downstreamError
        return result
      }
      const recover = (error: unknown): unknown => {
        owner.logger.warn(`插件钩子失败（${name}），保留下游结果：`, error)
        return once()
      }
      try {
        const value = listener(...(next ? [...args.slice(0, -1), once] : args))
        if (value && typeof (value as PromiseLike<unknown>).then === 'function') {
          return withDeadline(`插件 ${owner.name} 钩子 ${name}`, () => Promise.resolve(value), 5_000).catch(recover)
        }
        return value
      } catch (error) { return recover(error) }
    })
  }
  get name(): string {
    return 'hooks'
  }
}
