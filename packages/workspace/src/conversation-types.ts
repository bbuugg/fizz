/** 会话与轮次类型：用量、待办、停止原因与 AgentConversation。 */
import type { AgentChatMessage, QueuedMessage } from './message-types'
import type {
  AcpConfigOptionsState,
  AcpContextUsage,
  AcpModesState,
  AcpPermissionMode,
  AcpThoughtLevelState
} from '@fizz/acp/session-types'
import type { BrowserSettings } from './browser-types'
import type { AgentBackend, AiReasoningEffort } from './model-settings'

/**
 * 一轮对话的用量与耗时统计。
 *
 * 每轮结束后展示在助手消息下方，并**随消息一起落盘**（刷新后仍在）。字段由服务端从
 * Pi 的 usage 采集；`tps` 也在服务端算好（= outputTokens ÷ 生成窗口秒数），
 * 免得各端各算一遍、口径还不一致。
 */
export interface TurnUsage {
  /** 输入（提示）tokens */
  inputTokens: number
  /** 输出（生成）tokens */
  outputTokens: number
  /** 总 tokens */
  totalTokens: number
  /** 其中「思考」tokens（不少模型把这部分算进 output 里） */
  reasoningTokens?: number
  /** 命中缓存的输入 tokens */
  cachedInputTokens?: number
  /**
    * 本轮结束时的上下文占用：最后一次完整单步 input + output，加其工具结果增量估算。
   *
   * 为什么要跟 `inputTokens` 分开：
   * - `inputTokens` 是上游上报的**整轮累计** —— 多步工具循环里每个 step 都把上下文重发一遍，
   *   累加起来能有真实上下文的好几倍，拿它当「上下文大小」会虚高得离谱；
    * - `contextTokens` 以最后一次完整单步 `input + output`（含系统提示词、工具 schema、
    *   缓存命中）为基线，再加请求后新增的工具结果；轮中与收尾采用同一口径。
   *
    * 缺失输入/输出计数时不视为真值，沿同版本请求基线估算新增量；无基线时全量估算。
   */
  contextTokens?: number
  /** 真实单步用量的适用范围；不匹配时必须重新估算，不能借用旧请求的测量。 */
  contextMeasurement?: {
    environment: string
    messages: string
    /** 请求 + 输出之后的完整消息占用；包含最后一批工具结果的增量估算。 */
    usedTokens: number
    /** 上游未给完整 usage 时，沿同版本请求基线加新增消息估算。 */
    estimated?: boolean
  }
  /** 整轮耗时（毫秒）：从发起到结束 */
  durationMs: number
  /**
   * 输出速度（tokens/秒）：outputTokens ÷ **生成窗口**。
   *
   * 生成窗口不是「首字 → 结束」的墙钟，而是**只累计有输出增量的时间片**：相邻两个
   * 增量间隔超过 1s 就当作模型没在吐字（工具执行 / 等审批 / 网络空窗），整段丢弃。
   * 否则一轮十几次工具调用会让分母里塞进几十秒的工具耗时，TPS 被压到个位数 ——
   * 那个数字既不反映吐字快慢，也无法在轮次之间比较。
   *
   * 分子仍是上游上报的整轮 outputTokens（**含思考与工具入参**，拿不到更细的拆分）：
   * 上游不发 `tool-call-delta` 时那部分入参没有可计的时间片，会让多步轮略偏高。
   */
  tps: number
  /**
   * 本轮**子智能体（subagent）**的用量拆分，按 subagent id 索引。
   *
   * 为什么单独一份而不是并进上面的字段：父 run 的 usage 是主模型自己上报的，
   * 把子 agent 的 token 混进去会让「主 agent 花了多少」这个数变得不可信（也解释不清
   * 为什么一轮什么都没说就烧了几万 token）。所以父的数字保持父亲报告的样子，
   * 子智能体的账单放这里，界面需要合计时自己加。
   *
   * 只有真的派过活才有；没启用子智能体 / 一次都没派 = `undefined`。
   */
  subagents?: Record<string, SubagentTurnUsage>
}

/** 单个子智能体（subagent）在本轮的累计用量 */
export interface SubagentTurnUsage {
  /** 派活次数（一次派活 = 主模型调用一次 `agent-<id>` 工具） */
  calls: number
  inputTokens: number
  outputTokens: number
  totalTokens: number
  reasoningTokens?: number
}

/**
 * 整个会话的累计用量（各轮 `TurnUsage` 的合计）。
 *
 * 与 `TurnUsage` 的差别：**没有耗时 / TPS** —— 那两个是单轮指标，
 * 跨轮累计没有意义（总耗时 ≠ 各轮耗时之和，各轮之间还有排队 / 等审批的间隙）。
 * 这里只累计 token 数，供侧栏 / 会话头部展示「这个会话一共烧了多少 token」。
 *
 * `subagents` 是子智能体（subagent）的拆分累计，与 `TurnUsage.subagents` 同口径 ——
 * 父的字段仍然是父自己上报的数，不吞子智能体的账单（见那边的注释）。
 */
export interface ConversationUsage {
  inputTokens: number
  outputTokens: number
  totalTokens: number
  reasoningTokens?: number
  cachedInputTokens?: number
  /** 按子智能体（subagent）拆分的累计用量；从没派过活就没有这个字段 */
  subagents?: Record<string, SubagentTurnUsage>
}

/** 任务状态字符串；已知状态由 UI 提供语义展示。 */
export type TodoStatus = string

/**
 * 待办清单里的一条（Agent 自己维护、边做边更新的任务项）。
 *
 * 它是**工具结果的形状**、会随消息历史一起落盘，不是独立存储；历史交接等
 * 非界面路径也用它解析待办快照，界面渲染归提供工具的插件前端。
 */
export interface TodoItem {
  /** 要做的事（一句话、可执行；顺序即执行顺序） */
  content: string
  status: TodoStatus
  priority?: string
}

/**
 * 这一轮**为什么停** —— 只回答「是不是被预算截断的」，其余原因仍看 `finishReason`
 * （`done` / `error` / `aborted`）。
 *
 * 为什么单独一个字段、而不是把 `finishReason` 分叉出一个值：`finishReason` 是
 * 「这一轮怎么结束的」的总开关，前端渲染、系统通知、队列 worker、`conversation:finished`
 * 全都在按那三档判 —— 改它的取值域会牵连一整片，而这里要补的只是「被截断」这一条附加信息。
 *
 * 步数上限、工具循环、流式正文循环均属于宿主截断。
 */
export type AgentStopReason = 'max-steps' | 'tool-loop' | 'text-loop'

export interface AgentStopInfo {
  stopReason: AgentStopReason
  steps: number
  loop?: LoopStopInfo
}

/** 只存展示所需的计数和工具名，参数与输出留在原始工具记录中。 */
export interface LoopStopInfo {
  count: number
  tools: string[]
}


/** 每个外部 Agent 的独立续接点。pending 表示投递结果不确定，下次必须新建原生会话。 */
export interface ConversationAcpBinding {
  agentId: string
  sessionId?: string
  coveredThrough?: string
  pending?: boolean
  modes?: AcpModesState
  thoughtLevel?: AcpThoughtLevelState
  /** 该 Agent 的通用配置意图；切回后与模式 / 思考档一起恢复。 */
  options?: AcpConfigOptionsState
  modelId?: string
}

/** 仅约束新建请求的客户端预分配地址，不限制历史会话的 ID。 */
export function isLocalConversationId(id: unknown): boolean {
  return typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)
}

export interface AgentConversation {
  id: string
  /** 所属工作区 id */
  workspaceId: string
  /** 标题（默认由首条用户消息截断生成，可重命名） */
  title: string
  /** 该会话的完整消息历史 */
  messages: AgentChatMessage[]
  /** 新会话与已恢复的旧 ACP 会话使用本地统一时间线；缺省的旧 ACP 需先回放一次。 */
  unifiedTimeline?: true
  acpBindings?: ConversationAcpBinding[]
  /**
   * 这个会话**用过**哪些外部 ACP agent（`AcpAgentConfig.id`，按首次使用顺序去重）。
   *
   * 与 `acpBindings` 分开：bindings 是续接点账本（只在建立原生会话 / 切走时才有），
   * 这份只服务于侧栏展示（右下角层叠图标），一轮 ACP 对话开跑就落一条，并按会话
   * 持久化 —— 列表渲染不再遍历 `messages[].agentTarget`（历史越长扫得越慢）。
   * 缺省 = 还没用过外部 agent（内置会话天然没有）。
   */
  acpAgentsUsed?: string[]
  /**
   * 该会话使用的后端与选中项 —— **按会话独立**，创建 / 选择时显式落库；
   * 不存在「跟随工作区 / 跟随默认」的回退（未绑定的会话发不了对话轮，服务端 400）。
   * `configId` 的含义由 `backend` 决定：`builtin` 下是 `AiModelConfig.id`，
   * `acp` 下是 `AcpAgentConfig.id`；空闲时可切换，原生会话分别保存在 acpBindings。
   */
  backend?: AgentBackend
  configId?: string
  /**
   * 进一步记住**用哪个上游模型**：
   * - `builtin` 下是 `AiModelConfig.models` 的一项（必选，不存在「配置默认模型」）；
   * - `acp` 下是**外部 agent 自己广告的模型值**（`AcpModelChoices.options[].value`，
   *   每轮对话前用 `session/set_config_option` 下发）；未设置 = 用 agent 自己的默认
   *   （那是 agent 侧的缺省，不是 Fizz 的设置）。
   */
  modelId?: string
  /** 内置 Agent 会话单独设置的上下文窗口；缺省 = 跟随模型窗口上限。 */
  contextWindow?: number
  /**
   * 内置 Agent 这一轮用多强的思考（缺省 = off，见 `AiReasoningEffort`）。
   * 按会话记住，切换模型不丢；ACP 会话不读这个字段（那边用 `acpThoughtLevel`）。
   */
  reasoningEffort?: AiReasoningEffort
  createdAt: number
  updatedAt: number
  /**
   * 当前 ACP 目标的 session id（兼容视图）；切换时从 acpBindings 恢复。
   * 应用时间线与外部原生历史独立，session/load 不得覆盖统一时间线。
   */
  acpSessionId?: string
  /**
   * ACP 会话的模式快照（configOptions；见 `AcpModesState`）。
   * 在 `session/new`（新建会话）与 `session/load`（打开会话）时写入，用户切换时更新 `current`。
   * 非 acp 会话 / agent 没广告档位时缺省不写。
   */
  acpModes?: AcpModesState
  /**
   * ACP 会话的思考档快照（`pi` 的 `thought_level`；见 `AcpThoughtLevelState`）。
   * 写入时机同上。非 acp 会话 / agent 没广告该选项时缺省不写。
   */
  acpThoughtLevel?: AcpThoughtLevelState
  /**
   * ACP 会话的**其它 configOptions**（`permission_mode` / `sandbox` / `multitask` 这类）。
   * 与模式 / 思考档分开存放：它们没有固定界面位置，按 agent 给的名字原样列在模型选择器
   * 的「选项」列里。`current` 同样是用户意图，每轮发送前按它下发。
   * 非 acp 会话 / agent 没广告这类选项时缺省不写。
   */
  acpOptions?: AcpConfigOptionsState
  /**
   * ACP 会话的权限答复策略（见 `AcpPermissionMode`）：缺省 `confirm`（逐次问用户），
   * `allow` = 应用层自动放行（不再弹确认卡）。按会话记住，存在 `config.json` 里。
   */
  acpPermissionMode?: AcpPermissionMode
  /**
   * ACP agent 上报的**上下文占用**（`usage_update` 的快照）。
   *
   * 落进会话配置是为了**刷新后圆环还能显示** —— acp 会话的消息在 agent 侧，刷新时的
   * `session/load` 回放里不一定带 `usage_update`，只靠消息上的 `contextUsage` 一刷新就没了。
   */
  acpContextUsage?: AcpContextUsage
  /**
   * 这个会话**允许使用的 MCP server**（`McpServerConfig.id` 的清单，可多选）。
   *
   * - 缺省 / 空数组 = **一个都不用**（存量会话天然落在这里，无需数据迁移）；
   * - 只有列在这里的 server 才会被接进这一轮的工具集（见 `app/api/chat/route.ts`）；
   * - 会话内改选立刻持久化（`setConversationTarget`），刷新 / 重进都在。
   *
   * 注意：MCP 的「启停」已上移到**会话级**，配置项本身没有总开关了
   * （见 McpTab：配了就是可被选，全局不再有 enabled 概念）。
   */
  mcpServerIds?: string[]
  /**
   * 这个会话的浏览器偏好（总开关）：**按会话独立**，缺省 = 关
   * （`DEFAULT_BROWSER_SETTINGS`，没有「全局默认」那一层了）。
   *
   * 开关关掉 = 这一轮不挂内置 `browser_*` 工具、也不追加提示词里的浏览器说明；
   * 会话挂了带浏览器工具的外部 MCP（如 `playwright-mcp`）时，内置的 `browser_*` 会整组
   * 让位给外部（见 `apps/server/src/server/chat-turn.ts`），不需要用户手动二选一。
   */
  browserSettings?: BrowserSettings
  /**
   * 协作开关（按会话）：打开后该会话可把任务派给终端 CLI agent worker。
   * 内置 Agent 挂 `worker_*` 工具；外部 ACP Agent 通过内置 `fizz-workers` MCP 获得同一组工具。
   * 缺省 = 关。
   */
  collaborationEnabled?: boolean
  /**
   * 待发送队列：会话进行中用户继续发的消息排在这里，本轮正常结束由泵**依次自动发出**。
   *
    * - 顺序即发送顺序（排序以操作意图增量提交，见 `POST /api/conversations/:id/queue`）；
    * - 每条都在前端生成 id（删除 / 编辑 / 排序都认它），服务端按 id 管理并持久化；
   * - 缺省 / 空数组 = 没有排队消息（存量会话天然落在这里，无需数据迁移）。
   *
    * 附件引用随队列项一起持久化；MCP、模型等仍在真正发出一轮时才取会话的当前设置 ——
    * 排队时记下的东西会被之后的选择污染。这是有意为之（入队时刻的上下文对用户没有意义）。
   */
  queuedMessages?: QueuedMessage[]
  /** 服务端队列泵的用户暂停开关；缺省为 false，队列自动运行。 */
  queuePaused?: boolean
  /** 服务端自动发送失败后的停链原因；显式继续后清除。 */
  queuePausedReason?: 'failed'
  /** 已由服务端启动的队列项 ID；防旧客户端整表同步时把已发消息重新放回队列。 */
  queueDispatchedIds?: string[]
  /**
   * 「有尚未查看的内容」（缺省 = 已看过）。
   *
   * 定时任务新建会话、以及任意会话的一轮结束时设为 true（含失败 / 中止）。
   * 侧栏据此显示红点；客户端仅在会话内容已装载且确实显示在前台时清掉
   * （`useConversationSeenWatcher` → `POST /api/conversations/:id/seen`）。
   * 后台窗口 / 其它面板不能仅凭 activeConversationId 自动清除。
   *
   * 用布尔而不是「已读时间戳」：既不需要按时间排序，也不需要显示「何时读过」。
   * 存量会话没有这个字段 = 已看过，**无需数据迁移**。
   */
  unseen?: boolean
  /** 产生未查看内容的轮次；已读确认带上它，防迟到请求清掉下一轮的红点。缺省兼容定时任务新建与旧数据。 */
  unseenRunId?: string
  /**
   * 归档时间（毫秒；**缺省 = 未归档**）。
   *
   * 归档 = 「从项目树里收进已归档区」，不是删除：会话与消息原封不动，随时能取回
   * （`setConversationArchived` 取消归档即清掉这个字段）。用时间戳而不是布尔，
   * 是因为归档区按它倒序排（先归档的会话通常更旧），且悬停能显示归档于何时。
   *
   * 存量会话天然没有这个字段 = 全部未归档，**无需数据迁移**。
   */
  archivedAt?: number
  /**
   * 置顶时间（毫秒；**缺省 = 未置顶**）。
   *
   * 置顶 = 「把它钉在侧栏时间线最上面」，不是归档 / 收藏：会话照常参与搜索，点开照常
   * 续聊，取消置顶即回到按更新时间排队的位置（`setConversationPinned` 清掉这个字段）。
   * 用时间戳而不是布尔，是因为**置顶区按它倒序排**（刚钉的排最前），布尔就只剩字典序。
   *
   * 排序口径：先置顶时间倒序、再更新时间倒序（见 `sidebar-conversations.ts`）。
   * 存量会话天然没有这个字段 = 全部未置顶，**无需数据迁移**。
   */
  pinnedAt?: number
  totalUsage?: ConversationUsage
  /**
   * 分叉来源（「从此签出」的产物，见 `forkConversation`）。
   *
   * 侧栏据此显示「分支自 xxx」；分叉本身只是一次带截取历史的复制（历史到
   * `upToMessageId` 含该条为止），原会话一字不动 —— 之后两个会话各自独立，
   * 类似 `git checkout -b`。内置会话才有意义（ACP 的上下文在 agent 侧，签不了）。
   */
  forkedFrom?: { conversationId: string; upToMessageId: string; createdAt: number }
}
