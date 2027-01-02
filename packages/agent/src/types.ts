/** Agent 运行期类型：ask 追问、交接回执、子智能体派活、流事件与确认。 */
import type { AgentMessagePart, AgentChatMessage } from '@fizz/workspace/message-types'
import type { AgentStopReason, LoopStopInfo, TurnUsage } from '@fizz/workspace/conversation-types'
import type { SubagentId } from '@fizz/workspace/subagent-settings'
import type { HistoryReceipt } from '@fizz/mcp/history-types'
import type { AcpToolCallContent } from '@fizz/acp'
import type { SandboxMode } from '@fizz/workspace/workspace'

/** 一个选项的展示形态：纯文本，或带说明的对象 */
export interface FollowupOption {
  label: string
  description?: string
  /** ACP 枚举的协议值；不填时与 label 相同，展示标题不能代替它回传。 */
  value?: string
}

/**
 * 一道题：由主进程归一化后发给渲染端。
 *
 * `id` 由主进程补齐（模型没给就按 `q1`/`q2`... 生成），渲染端/工具结果都靠它对齐。
 * `multiSelect` 区分单选 / 多选；ACP 文本字段由 `input` 显式标注。
 */
export interface FollowupQuestion {
  id: string
  question: string
  /** 极短标签（≤12 字），作为卡片上的小标签 */
  header: string
  options: FollowupOption[]
  multiSelect: boolean
  /** 独立文本字段，不渲染选项或「其他」哨兵。 */
  input?: 'text'
  /** ACP 固定枚举为 false；未指定时沿用 ask 的自动追加规则。 */
  allowOther?: boolean
  /** ACP schema 中未列入 required 的字段可留空。 */
  optional?: boolean
}

/**
 * AI 通过 `ask` 工具向用户发起的提问表单。
 *
 * 主进程发起 → 渲染端在对话流里渲染成一张可回答的卡片（一题一区，底部统一提交）→
 * 用户作答 → IPC 回填 → 工具 resolve，**同一个 agent 回合继续往下跑**（机制同确认卡）。
 */
export interface AskFollowupRequest {
  /** 提问表单 id，回答时原样带回 */
  id: string
  /** 所属对话请求 id（中止 / 流结束时按「跳过」清理） */
  requestId: string
  /** 发起这次提问的工具调用 id —— 渲染端据此把卡片插到对话流的正确位置 */
  toolCallId: string
  /** 可选表单标题 */
  title?: string
  questions: FollowupQuestion[]
  /** 归属的终端会话（终端 AI 助手才有）：卡片被折叠挡住时用它把面板撑开 */
  sessionId?: string
}

/** 单题答案：选中项的 label 列表。
 *  `other` = 用户选了「其他」或在独立文本字段填写的内容（此时 `selected` 可能为空）。 */
export interface FollowupAnswerItem {
  id: string
  question: string
  selected: string[]
  /** 用户通过「其他」或独立文本字段自由填写的内容 */
  other?: string
}

/**
 * 用户对整张表单的回答，作为工具结果回给模型。
 */
export interface AskFollowupAnswer {
  answers: FollowupAnswerItem[]
}


/** 外部 Agent 的交接回执。仅用于展示，不属于模型历史或可重放指令。 */
export type AgentHandoff =
  | { mode: 'unconfirmed' }
  | {
      mode: 'initial' | 'incremental' | 'rebuilt'
      delivery: 'native' | 'text'
      /** 实际选入的来源消息数（含部分摘录）。 */
      messages: number
      todos?: number
      truncated?: boolean
      /** 有界的对话和状态摘录，不复制工具输入输出。 */
      preview?: string
    }


/**
 * 子智能体的运行状态。
 *
 * - `running`：还在跑（只有落到 part 上的记录会出现，事件流里没有这个值）；
 * - `done`：正常给了结论；
 * - `empty`：跑完了但一个字都没吐（步数耗尽 / 模型空转）—— 父上下文拿到的是
 *   「子智能体没有产出可用结论」那句兜底文案；
 * - `failed`：抛了异常（详情只进服务端日志，**绝不进父上下文**，见 `subagents.ts`）；
 * - `aborted`：父轮被停止 / 应用退出，子 run 跟着停（两者 signal 取或）；
 * - `background`：通过 `run_in_background` 或手动转后台进入后台任务表，父轮收尾不再中止它。
 *
 * 分这么细是因为用户要能回答「这次派活为什么没结论」：`empty` 和 `failed` 的排查方向
 * 完全不同（前者看步数与提示词，后者看日志）。
 */
export type SubagentRunStatus = 'running' | 'done' | 'empty' | 'failed' | 'aborted' | 'background'

/**
 * 一次子智能体（派活）的完整过程记录，挂在派活卡（`tool-call.delegation`）上、随消息落盘。
 *
 * `parts` 与主消息完全同构 —— 这是「attach 到子智能体看它像主任务」的全部实现基础：
 * 渲染端把 `{ role: 'assistant', parts }` 交给 `MessageParts` 就得到同一套折叠条、
 * 思考条、工具卡，不需要为子智能体再写一套 UI。
 */
export interface SubagentDelegation {
  /** 子智能体 id（内置 `explorer` / `reviewer`，或自建的 `custom-<8hex>`） */
  subagentId: SubagentId
  /**
   * 派活那一刻的**显示名**（内置是「侦察」「审查」，自建是用户起的名字）。
   *
   * 必须随消息落盘：用户删掉自定义子智能体之后，历史消息仍要显示当时的名字，
   * 而不是变成一串 `custom-1a2b3c4d`。
   */
  name?: string
  /** 派出去的任务原文（父模型写的 task） */
  task: string
  /** 子 agent 的完整过程（思考 / 工具调用 / 正文） */
  parts: AgentMessagePart[]
  status: SubagentRunStatus
  /** 已在后台运行时对应的任务 id（界面用于展示运行态 / 定位后台任务） */
  backgroundTaskId?: string
  /** 后台收场时的结论正文（过程事件也会折叠进 parts；这一格保留给任务结果 / 旧数据兜底） */
  result?: string
  startedAt: number
  /** 结束时间；`status === 'running'` 时没有 */
  endedAt?: number
}

/**
 * 后台派活（`run_in_background: true` 或手动转后台）交回父模型的**句柄**开头。
 *
 * 前台派活直接返回结论；后台派活的工具结果只是「已在后台运行 + taskId + 结论靠
 * `task_wait` 领」，结论**不在**这一格里。界面据此判断「这一格的输出不是结论」。
 *
 * 常量放契约层是因为两端都要认它：`packages/agent` 造这句话，界面判断这句话。
 */
export const DELEGATION_HANDLE_PREFIX = '[Delegated: '

/**
 * 子智能体内部的流事件（`subagent-event.event` 的形状）。
 *
 * 取 `AgentStreamEvent` 里属于「一条助手消息」的分支（正文 / 思考 / 工具调用 / 结果），
 * 再加上原生的 `request-start` / `retry` —— 子智能体和主任务长得一样，重试也能在自己的
 * 消息流里回滚失败尝试的输出；不会让子智能体的帧里再套一层派活 / finish 之类的父级语义。
 */
export type DelegationStreamEvent =
  | { type: 'text-delta'; delta: string }
  | { type: 'reasoning-delta'; delta: string }
  | { type: 'request-start' }
  | {
      type: 'retry'
      attempt: number
      maxRetries: number | null
      message?: string
      resume?: boolean
    }
  | {
      type: 'tool-output-delta'
      toolCallId: string
      stream: 'stdout' | 'stderr'
      delta: string
    }
  | {
      type: 'tool-call'
      toolCallId: string
      toolName: string
      input: unknown
      label?: string
      toolLabel?: string
      toolIcon?: string
      toolPluginId?: string
    }
  | { type: 'tool-result'; toolCallId: string; toolName: string; output: unknown; isError?: boolean }

/** Agent 流事件（形状与 AiStreamEvent 一致；reasoning-delta 为思考内容增量） */
export type AgentStreamEvent =
  | { type: 'text-delta'; delta: string }
  | { type: 'reasoning-delta'; delta: string }
  /**
   * 上下文压缩摘要的流式增量（与 reasoning-delta 同节奏：逐帧追加到同一条消息）。
   * 前端 / 服务端都把它折成 `compaction-summary` part —— 和思考唯一的区别是
   * 渲染时的图标与标题（见 PartView）。首帧带 `before`（压缩前 token），末帧由
   * 调用方另发 `compaction-end` 带 `after`，用于标题上的「节省 N」提示。
   */
  | { type: 'compaction-delta'; delta: string; before?: number }
  | {
      type: 'compaction-end'
      after: number
      retainedFrom?: string
      /** 轮内压缩锚点，落到摘要 part 的同名字段上（见 `AgentMessagePart`） */
      compactedThrough?: string
      /** 尾部是否满足本次压缩预算；false 时仍有不可安全切分的超大尾部。 */
      tailBudgetMet?: boolean
    }
  | { type: 'compaction-abort' }
  /**
   * 多模态输出：**agent 回传的图片**（外部 agent 截图 / 生成图这类）。
   *
   * 与「用户发的附件」是同一个落点 —— 折叠成 `file` part，渲染端复用同一个 `FilePartView`
   * （缩略图 + 点开大图 + 下载），不必为助手侧再造一套图片展示。
   *
   * `url` 走 `data:` URL：图片是 agent 在协议里 base64 内联回来的，我们**不为它落盘**
   * ——ACP 的消息真源在 agent 侧、本地快照只在内存（见 `acp-transcripts.ts`），
   * 落盘反而会留下「用户删了会话、图还躺在数据目录」的垃圾，且回放一次写一份。
   * `loadMediaObjectUrl` 对 `data:` 是直通，不需要走 fetch。
   */
  | { type: 'file-part'; url: string; mediaType: string; name: string }
  /**
   * 子智能体（subagent）**开跑**：父侧派活卡（`toolCallId` = 那次 `agent-<id>` 调用）
   * 从这一刻有了完整过程记录。
   *
   * 为什么不让服务端从 tool-call 的 `toolName` / `input.task` 自己推：那要解析 `agent-`
   * 前缀再拆 input，等于在两处维护同一份约定；派活方本来就知道 `subagentId` 和 task，
   * 直接说一声最省事、也不会因为父侧 input 还没收口而丢字段。
   */
  | {
      type: 'subagent-start'
      toolCallId: string
      subagentId: SubagentId
      /** 派活那一刻的显示名（自定义子智能体删掉后，历史消息仍靠它显示） */
      name?: string
      task: string
    }
  /**
   * 子智能体**过程事件**：子 run 的原始流事件（思考 / 正文 / 工具调用 / 工具结果）原样转发。
   *
   * 折叠进派活卡 `delegation.parts`（与主消息同一套 part 形状），所以子智能体能在面板里
   * 一整段铺开、跟主任务长得一模一样。从前只转正文与工具名（怕变成二级卡片树），
   * 结果是「派活卡里除了一段结论什么都没有」—— 过程不留在本地，事后也没得查。
   */
  | { type: 'subagent-event'; toolCallId: string; event: DelegationStreamEvent }
  /**
   * 子智能体**结束**：带上终态，用来区分「正常给结论」和「跑完但没吐字」。
   *
   * 没有这一帧时只能靠父侧 `tool-result` 的文案猜（`RESULT_TEXT_EMPTY` 那句话就是给
   * 模型看的，不该被界面反解析）—— 状态由派活方自己报最准。
   */
  | {
      type: 'subagent-end'
      toolCallId: string
      /** 终态（不会是 `running`） */
      status: Exclude<SubagentRunStatus, 'running'>
      /** 子 run 自己跑了多久（毫秒；拿不到就不带） */
      durationMs?: number
      /**
       * 后台任务 id：转入后台时带（`status: 'background'`），后台收场时再带一次，
       * 让派活卡在 `background → done` 后仍记得它对应哪条任务。
       */
      taskId?: string
      /**
       * 后台收场时的结论正文（旧数据 / 刷新兜底）：后台过程事件现在也逐帧推送并折叠进
       * `delegation.parts`，正常完成时正文已经在 `parts` 里，这一格仍保留给任务结果与兼容。
       */
      result?: string
    }
  | {
      /**
       * 工具**入参的流式增量**：上游一边生成入参一边发（引擎的 `tool-call-delta`
       * / `argsTextDelta`）。与 `tool-call` 的关系同 `text-delta` 之于 text part ——
       * 增量只喂渲染（卡片上能看到要写入的内容在长），收敛以完整 `tool-call` 为准。
       *
       * ⚠️ 不是所有上游都发：不发时行为与从前完全一致（只有一条完整 `tool-call`），
       * 前端不能假设「调工具必然先来一串 delta」。
       */
      type: 'tool-call-delta'
      toolCallId: string
      /** 增量帧可能不带工具名（有的上游只在完整 tool-call 里给）：给了就补上 */
      toolName?: string
      /** 工具展示适配器来源；与完整 tool-call 使用同一身份。 */
      toolAdapterId?: string
      /** ACP agent 的稳定预设身份。 */
      toolAdapterProfile?: string
      /**
       * 入参文本的增量（JSON 片段，按 toolCallId 依次拼接）。
       * **可以为空串**：上游「入参开始流式生成」的那一帧（引擎的
       * `tool-call-input-streaming-start`）只有 id + 工具名、还没有内容，
       * 用它先把卡片建出来（标题立刻是「写入文件」而不是「工具调用」）。
       */
      inputTextDelta: string
      /** 步骤标题（插件 `tool:annotate` 钩子的结果）：让卡片第一帧就有标题，而不是等入参收口 */
      label?: string
      /** 插件工具声明的展示标题 / 图标名（见 AgentMessagePart 的 toolLabel / toolIcon） */
      toolLabel?: string
      toolIcon?: string
      /** 注册该工具的插件 id（见 AgentMessagePart 的 toolPluginId） */
      toolPluginId?: string
    }
  | {
      /**
       * 工具**输出的流式增量**：命令执行期间 stdout / stderr 实时上来
       * （run_command 的实时输出）。与 `tool-call-delta` 的关系同 `text-delta`
       * 之于 text part —— 增量只喂渲染，收敛以完整 `tool-result` 为准。
       *
       * 服务端 `foldEventIntoParts` 刻意不认它（不进落盘历史）：跑完 `tool-result`
       * 已带完整输出；运行中刷新 attach 回放帧日志时它才可见（见 compactFrames 合并）。
       */
      type: 'tool-output-delta'
      toolCallId: string
      stream: 'stdout' | 'stderr'
      delta: string
    }
  | {
      type: 'tool-call'
      toolCallId: string
      toolName: string
      input: unknown
      /** UI 展示适配器来源；ACP 使用 `acp:<agent-config-id>`，缺省兼容旧事件。 */
      toolAdapterId?: string
      /** ACP agent 的稳定预设身份，用于选择该 agent 的参数字段适配器。 */
      toolAdapterProfile?: string
      /** ACP 工具种类（toolCall.kind），见 AgentMessagePart 的 tool-call */
      acpKind?: string
      /** ACP 工具展示内容（toolCall.content 收窄），见 AgentMessagePart 的 tool-call */
      acpContent?: AcpToolCallContent[]
      /** ACP 展示标题（toolCall.title），见 AgentMessagePart 的 tool-call */
      title?: string
      /** 步骤标题（见 AgentMessagePart 的 tool-call 说明）：插件给的一句话，界面拿它当卡标题 */
      label?: string
      /** 插件工具声明的展示标题 / 图标名（见 AgentMessagePart 的 toolLabel / toolIcon） */
      toolLabel?: string
      toolIcon?: string
      /** 注册该工具的插件 id（见 AgentMessagePart 的 toolPluginId） */
      toolPluginId?: string
    }
  | {
      type: 'tool-result'
      toolCallId: string
      toolName: string
      output: unknown
      isError?: boolean
    }
  | {
      /**
       * 运行中插话（steer）在某个工具步骤边界被 agent 消费时发出。
       *
       * `message` 就是这条插话（user 角色，id 形如 `u-<ts>`）：**它是会落盘的真实消息**
       * —— 服务端在 turn 收尾按注入边界把 assistant 消息切片后与它一起原子落盘，
       * 顺序即真实时序（`[assistant(前段), user, assistant(后段)]`）。前端据此把
       * live 助手消息拆成两段、把这条 user 消息插进中间，后续增量写进新段。
       * 只有 内置后端会产生这个事件（ACP 是外部 agent，协议给不了插话）。
       */
      type: 'user-injected'
      message: AgentChatMessage
    }
  /**
   * 一轮结束。
   *
   * `usage` 只有内置后端给（它从上游 finish 帧拿到 token 数）；**ACP 从不带** —— 那种轮次
   * 只给 `durationMs`（见 `AgentChatMessage.durationMs`），前端据此仍能报「已工作 N 秒」。
   * 两个字段互不替代：有 `usage` 时它自带 `durationMs`，别再重复给 `durationMs`。
   *
   * 内置后端**没有 `usage` 时也带 `durationMs`**：中止 / 出错的那一轮往往一个 usage chunk
   * 都没收到（`agent.ts` 的 `finishTiming`），耗时仍然要给 —— 否则折叠条抬头只能退回
   * 「思考 ×N · 工具调用 ×N」的计数摘要。
   */
  | {
      type: 'finish'
      finishReason: string
      handoff?: AgentHandoff
      historyReceipt?: HistoryReceipt
      usage?: TurnUsage
      durationMs?: number
      /**
       * 被预算截断时给（见 `AgentStopReason`）。**与 `finishReason` 并存**：撞上限的那一轮
       * `finishReason` 仍是 `'done'`（它不是错误、也不是用户停的），只是多了这一位。
       */
      stopReason?: AgentStopReason
      loop?: LoopStopInfo
      /** 这一轮实际跑了多少步（只有 `stopReason` 存在时给） */
      steps?: number
    }
  /** 当前请求的回滚锚点。只用于重试，不落盘；先于本次请求的所有内容增量。 */
  | { type: 'request-start' }
  | { type: 'error'; message: string }
  | {
      /**
       * 模型请求因可重试的请求错误（网络中断 / 上游空响应）失败，正在重试（第 `attempt` 次）。
       *
       * 是「通知」不是内容增量：**不落盘**、也不代表本轮结束 —— 前端据此渲染成一条
       * 自替换的重试提示（屏幕上只留最新一次），并把这一次尝试已渲染的部分输出丢掉
       * （从头再来，避免正文重复）。`maxRetries` = 生效的重试上限；`null` = 不限制
       * （设置里 0 = 不限制，用 `null` 表示是因为 `Infinity` 无法 JSON 序列化）。
       */
      type: 'retry'
      attempt: number
      maxRetries: number | null
      /**
       * 这一次尝试失败的**原因原文**（`describeError(err)`，如
       * `AI_APICallError: concurrency reached, current: 11, limit: 10`）。
       *
       * 有了它，前端那条「第 N 次重试」才能把「为什么在重试」一并说清 —— 否则用户只看到
       * 次数在涨、不知道是被限流还是断网，也就无从判断该等还是该改配置。
       * 缺省（undefined）= 拿不到原因（老服务端 / 合成错误），前端只显示次数。
       */
      message?: string
      /**
       * `true` = **断点续跑**：上一次尝试已经跑完若干步（工具调用与原样结果都在），
       * 这次不是从头再来，而是接着失败的那一步重新发请求。
       *
       * 前端**不能**清空已渲染的输出（那些内容模型是看得见的，清掉就与上下文不一致）；
       * 只回滚到最后一个**已落定**的工具结果——它之后的部分属于失败的那一步，模型会
       * 重新生成，留着就会和新的增量重复。缺省（undefined）= 整轮重来，清空重跑。
       */
      resume?: boolean
    }
  | {
      /**
       * ACP agent 上报的**上下文占用**（`session/update` 的 `usage_update`），
       * **也复用于内置 agent（内置）每个工具步骤边界的实时估算**。
       *
       * `used` = 当前躺在上下文里的 tokens；`size` = 该 agent 的上下文窗口大小。
       *
       * 两条来源、同一形状（前端圆环不必分叉）：
       * - **ACP**：agent 侧实测上报。与 `finish.usage.contextTokens` **不同源**，
       *   它是**快照**不是整轮统计（ACP 拿不到输入 / 输出 / 速度），只喂上下文圆环；
       *   ACP 里 `usage_update` 标着 UNSTABLE，并非所有 agent 都实现：不发的 agent
       *   这一帧永远不出现，前端按「有这一帧」判断即可。
       * - **内置**：`runAgent` 在每个 `onIterationComplete`（= 一次 LLM 调用 + 其工具
       *   执行完成，即工具步骤边界）用 `baseTokens + estimateMessagesTokens(ctx.messages)`
       *   估一次当前上下文，发本帧 —— 圆环因此在**一轮之内**也跟着走，而不是只在 finish
       *   时跳一下。`size` 用的是该模型的窗口。
       *   ⚠️ 这一帧是**估算**（pi 的兜底分支）：那一步的 usage 拿不到，猜先后顺序会推旧值。
       *   finish 会用上游真实 usage（`calculateContextTokens`）覆盖 `usage.contextTokens`，
       *   所以轮末数字会有一次小跳变 —— pi 也是「流式中估、结束后按真实用量」。
       */
      type: 'context-usage'
      used: number
      size: number
      /**
       * `used` 里消息之外的固定开销（系统提示词 + 工具 schema 的估算）。
       * 只在内置 agent 的帧里带。
       */
      base?: number
    }

/**
 * ACP 权限选项的性质（`session/request_permission` 里 agent 给的 kind，标准四种）。
 * 客户端不做任何语义映射，用户点了哪个就把哪个 `optionId` 原样回给 agent。
 */
export type AgentPermissionOptionKind =
  | 'allow_once'
  | 'allow_always'
  | 'reject_once'
  | 'reject_always'

/** ACP 权限选项：agent 给什么就透传什么（optionId 回传时原样带回） */
export interface AgentConfirmOption {
  optionId: string
  /** 用户可见名（agent 自己给的文案） */
  name: string
  kind: AgentPermissionOptionKind
}

/** Agent 确认模式下 run_command 执行前的主进程请示 */
export interface AgentConfirmRequest {
  /** 确认请求 id，回复时原样带回 */
  id: string
  /** 所属 Agent 对话请求 id */
  requestId: string
  toolCallId: string
  toolName: string
  /** 待执行的命令 */
  command: string
  /**
   * 这一步的**步骤标题**（一句话）：由插件 `tool:annotate` 钩子给出（内置实现
   * `plugins/tool-intent`）。审批卡把它放在标题位，用户点「允许」前先知道**为什么**。
   * 插件没给（停用 / 上游没有入参增量）就不传。
   */
  label?: string
  workspaceId?: string
  workspaceName?: string
  /**
   * ACP 的权限选项（agent 在 `session/request_permission` 里广告的原样透传）。
   * 给了它，界面就渲染这组选项让用户挑（答复带 optionId）；不给则是内置的「允许 / 拒绝」。
   */
  options?: AgentConfirmOption[]
  /**
   * 命令沙箱提权：模型申请把**这一次**命令放宽到更宽的档位。
   * 有值时审批卡要显示申请理由，用户才知道这张卡与普通「允许执行」的区别。
   */
  sandboxRequestedMode?: SandboxMode
  /** 提权理由（模型写的一句话，原样展示） */
  sandboxJustification?: string
  /**
   * 自动拒绝的到期时刻（epoch ms）。只有审批超时 > 0 时才下发；0 = 一直等，不带这个字段。
   *
   * 用**绝对时刻**而不是「还剩多少秒」：审批卡会排队（`ConfirmQueue` 一屏一项），
   * 第 2、3 张如果按收到时刻重新计时，用户看到的时间会比服务端真实剩余时间长。
   */
  expiresAt?: number
}

/**
 * Agent 确认模式下执行破坏性操作前的请示（运行方内部形状，与 `AgentConfirmRequest`
 * 的区别：不带 SSE 通道的路由字段）。
 */
export interface AgentConfirmInput {
  toolCallId: string
  toolName: string
  /** 待执行的命令 / 删除动作的描述 */
  command: string
  /** 这一步的步骤标题（插件 `tool:annotate` 给的；见 `AgentConfirmRequest.label`）；没有就不传 */
  label?: string
  /** 命令沙箱提权：目标档（`sandbox_permissions`），与理由成对 */
  sandboxRequestedMode?: SandboxMode
  /** 命令沙箱提权：申请理由（模型写的一句话） */
  sandboxJustification?: string
  /**
   * ACP 的权限选项（`session/request_permission` 里 agent 广告的原样透传）。
   * 内置工具的审批不给它 —— 界面渲染通用的「允许 / 拒绝」两颗按钮。
   */
  options?: AgentConfirmOption[]
}

/** 一轮 agent 运行的结果（内置 Pi 与 ACP 两个后端共用同一形状） */
export interface RunAgentResult {
  finishReason: 'done' | 'error' | 'aborted'
  error?: string
  /** 这一轮的用量统计（模型没上报 usage 时为 undefined） */
  usage?: TurnUsage
  /** 被单轮步数上限截断时给（见 `AgentStopReason`）；服务端据此落盘并在界面提示 */
  stopReason?: AgentStopReason
  loop?: LoopStopInfo
  /** 这一轮实际跑了多少步（只有 `stopReason` 存在时给） */
  steps?: number
}
