/**
 * 对话请求 / 流式帧 / 助手 / 后台任务 / 子智能体的 API DTO。
 * 类型真源在本包，前端一律 `import type` 引用（编译期擦除，不拖入 Agent 运行时）。
 */
import type { AgentBackend, AiPermissionMode, AiReasoningEffort } from '@fizz/workspace/model-settings'
import type { AgentChatMessage, QueuedMessage, UploadFileRef } from '@fizz/workspace/message-types'
import type { AgentConfirmRequest, AgentStreamEvent, AskFollowupRequest, FollowupAnswerItem } from './types'
import type { BuiltinSubagentView, SubagentSettings } from '@fizz/workspace/subagent-settings'

/** 追加一条用户消息并跑一轮（服务端负责落盘助手回复） */
export interface ChatRequest {
  /** 仅应用于本轮目标，ACP 在 prompt 前按实际能力校验并下发。 */
  acpOverrides?: QueuedMessage['acpOverrides'];
  conversationId: string;
  /** 用户这一轮说的话 */
  text: string;
  /**
   * 本轮携带的附件：先经 POST /api/uploads 上传拿到的 url。服务端把它们转成
   * file parts（排在 text part 之前）落盘并提交模型；url 必须是本服务上传接口
   * 发出的（归属校验不过 → 400，防任意 URL 注入历史）。
   */
  files?: UploadFileRef[];
  /**
   * 后端：acp = 外部 ACP agent 进程，内置 = 内置模型。会话必须显式绑定（创建 /
   * 选择时落库），服务端不再有任何「跟随工作区 / 跟随默认」的回退 —— 没带就 400。
   * ⚠️ configId 的语义随 backend 变：acp → ACP agent id；内置 → 模型配置 id。
   */
  backend?: AgentBackend;
  /** 会话显式绑定的配置 / agent id；缺失或悬空（被删了）一律 400，不再静默回退 */
  configId?: string;
  /**
   * `builtin` 下：这份模型配置里用**哪一个**上游模型（`AiModelConfig.models` 的一项）。
   * 缺失或不在清单里 → 400（不存在「配置默认模型」）。`acp` 下可省（省 = agent 自己的默认）。
   */
  modelId?: string;
  /** 后台长任务传入的剩余输出预算；普通聊天不传。 */
  maxOutputTokens?: number
  /**
   * 内置 Agent 本轮使用的上下文窗口；服务端会按模型窗口上限收敛。 */
  contextWindow?: number | null;
  /**
   * 本轮思考强度覆盖（仅 `builtin`）。缺省 = 用会话记住的 `reasoningEffort`。
   * 请求里带一份是为了避免「刚点完 pill 立刻发送」时 PATCH 还没落盘、这一轮按旧档跑。
   */
  reasoningEffort?: AiReasoningEffort | null;
  /** 命令执行权限；服务端默认 confirm（网页端不该默认裸跑命令） */
  permissionMode?: AiPermissionMode;
  /**
   * confirm 模式下等用户答复审批的最长时间（毫秒）。**0 = 不超时**（一直等）；
   * 缺省 = 服务端默认 10 分钟。每一轮请求都带上（这个偏好存在客户端）。
   */
  confirmTimeoutMs?: number;
  /**
   * 模型请求失败后的自动重试次数。**0 = 不限制**（一直重试）；缺省 = `DEFAULT_MAX_RETRIES`。
   * 可重试错误、连续失败计数与退避由 Pi 接管；仅重发当前失败请求，已完成工具不重放。
   * 每一轮请求都带上（这个偏好存在客户端）。
   */
  maxRetries?: number;
  /**
   * 子智能体模型请求失败后的自动重试次数。**0 = 不限制**；缺省 = 服务端偏好
   * `fizz.web.subagentMaxRetries`（与主 Agent 的 `maxRetries` 互相独立）。
   */
  subagentMaxRetries?: number;
  /**
   * 同一批 tool-call 最多同时执行几个（1 = 串行，缺省 = `DEFAULT_TOOL_CALL_CONCURRENCY`）。
   * 每一轮请求都带上（这个偏好存在客户端）；只影响内置 Agent 的工具执行。
   */
  toolCallConcurrency?: number;
  /**
   * 一轮对话里最多跑多少步（1 步 = 一次模型请求 + 一轮工具执行）。
   * 缺省 = `DEFAULT_MAX_STEPS`；每一轮请求都带上（这个偏好存在客户端）。
   * 只影响内置 Agent —— ACP 后端跑多久由外部 agent 自己决定。
   */
  maxSteps?: number;
  /**
   * 这一轮 user 消息的落盘 id（缺省 `u-<ts>` 自生成）。
   *
   * 两种用法：
   * - **普通发送**：客户端把它那条乐观消息的 id 递上来，服务端落盘**沿用同一个 id** ——
   *   收尾拉权威历史覆盖本地现场时消息 id 不变，React 按 id 作 key 就不会把刚跑完这一轮的
   *   子树整棵重挂载（观感是「消息列表跳一下 / 图片重走骨架」）。
   * - **插话收尾兜底**（见 `chat-turn.ts` 的 drainSteerInbox）：插话在边界没被消费、由兜底起
   *   新一轮时，服务端已经把这条消息广播给了客户端（`user-injected` 事件）—— 新一轮落盘用
   *   **同一个 id**，客户端按 id 去重才不会显示成两条。
   */
  userMessageId?: string;
  /**
   * 这一轮**助手消息**的落盘 id（缺省 `a-<ts>` 自生成），规则同 `userMessageId`：客户端
   * 生成、服务端沿用，收尾换权威历史时 id 不变 → 子树不重挂载。
   *
   * 插话把这一轮切成多段时，各段按 `assistantSliceId()` 派生（见下面那个函数）——
   * **两端必须用同一份推导**，否则插话轮次照样会重挂载。
   */
  assistantMessageId?: string;
}

/** 终端助手请求（POST /api/assistant） */
export interface AssistantSendInput {
  /**
   * 这一次会话的 **id**（客户端生成，仅作 run 注册表的键）。
   *
   * ⚠️ 服务端**不落盘、不认识它** —— 助手没有「多会话」概念，每次打开面板就是一个新会话，
   * 历史由客户端随 `history` 带上。它唯一的作用是让这一轮的 run 在共享注册表里有个键
   * （断线重接 / 审批答复都按它找）。
   */
  sessionId: string;
  /** 用户这一轮说的话 */
  text: string;
  /**
   * 客户端手上的**本地历史**（不含本轮这条 `text`）。
   *
   * 助手的历史只暂存在客户端（内存），服务端不留 —— 所以每轮都要把它带上来，
   * 服务端拼上 `text` 后直接喂给模型。这也是「服务端不落盘」的代价与前提。
   */
  history?: AgentChatMessage[];
  /**
   * 这轮用的模型(只有内置 Agent agent,没有 ACP):配置 id + 配置下的模型 id。
   * 缺省 = 服务端取「第一份带模型的配置的第一个模型」;带了但悬空 / 不在清单 → 400 人话错误。
   */
  configId?: string;
  modelId?: string;
  scope: "terminal";
  /**
   * 这一轮助手的**工具权限档**（与主会话 `ChatRequest.permissionMode` 同一套语义）。
   *
   * 缺省 `confirm` —— 助手面板是「一句话就让 agent 动手」的入口，默认裸跑不合适。
   *
   */
  permissionMode?: AiPermissionMode;
  /**
   * 模型请求失败后的自动重试次数。**0 = 不限制**（一直重试）；缺省 = `DEFAULT_MAX_RETRIES`。
   *
   * 与 `ChatRequest.maxRetries` **同一套语义、同一个客户端偏好**：助手面板也是「一轮对话」，
   * 用户把设置页调到 20 就该按 20 跑。这条字段曾经缺席，于是助手链路恒按缺省的 2 次重试
   * ——现象是「开头重试两次后，会话中途再失败就直接报错、不再重试」。
   * 可重试错误判定与重试调度由 Pi 原生会话负责。
   */
  maxRetries?: number;
  /** 工具由发起请求的客户端执行（例如向绑定的 xterm 写入终端操作）。 */
  clientTools: ClientToolSpec[];
}

/** 客户端执行工具的声明；JSON Schema 随请求发送给模型，执行仍留在客户端。 */
export interface ClientToolSpec {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  /** 标记会改变外部状态、需要走服务端权限闸的工具。 */
  mutating?: boolean;
}

export interface ClientToolResultInput {
  callId: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export interface ChatStartInfo {
  requestId: string;
  conversationId: string;
}

/**
 * 一条对话请求的摘要（`GET /api/chat/active` 用）。
 *
 * 客户端拿它判断「这个会话是不是有活在跑」：有就插一条空的助手消息占位、
 * 打开停止按钮，然后 attach 回放现场；没有就走「拉服务端落盘的权威历史」。
 */
export interface ChatRunSummary {
  requestId: string;
  conversationId: string;
  status: "running" | "finished";
  /** 这一轮开始的时刻（epoch ms） */
  startedAt: number;
  /** status === 'finished' 时的结束原因 */
  finishReason?: string;
  /**
   * 这一轮助手消息的落盘 id（发起那一轮的客户端在 `ChatRequest.assistantMessageId` 里给的那个）。
   *
   * 让「接手一条已经在跑的 run」的那个端（刷新页面后 / 另一个标签页）能用**同一个 id**
   * 建本地占位 —— 否则收尾换权威历史时 id 一变，刚回放出来的正文整棵重挂载。
   * 缺省（老客户端没传）时没有，接手方退回自生成。
   */
  assistantMessageId?: string;
}

/** `GET /api/chat/active?conversationId=` 的应答；`run: null` = 这个会话当前没在跑 */
export interface ChatActiveResult {
  run: ChatRunSummary | null;
}

/**
 * SSE 帧类型（`event:` 字段），data 统一是 `ChatStreamFrame`。
 * - `start`：服务端已接受请求，带上 requestId 与本轮用户消息（接入方先补齐提问再显示回复）
 * - `event`：一轮里的流事件，与桌面端的 `AgentStreamEvent` 完全一致
 * - `confirm`：confirm 模式下要执行破坏性操作，**等用户答复**（客户端 POST `/api/chat/confirm`）
 * - `confirm-resolved`：某次审批已有结果（本端答复、其它端答复、或超时），客户端据此撤卡片
 * - `ask-followup`：内置 Pi 后端调用 `ask` 提问，**等用户答复**（POST `/api/chat/followup`）
 * - `ask-followup-resolved`：某次提问已有结论，客户端据此撤卡片
 * - `replay-end`：这条连接的帧日志**已回放完**（紧跟在回放之后、直播之前）。
 *   它不是这一轮的一部分，**不进程日志**，只在 attach 出来的那条流里出现一次 ——
 *   客户端据此知道「现场恢复完毕」（回放期间内容先塌后长，滚动跟随要按瞬时处理）
 * - `end`：这一轮结束（服务端已落盘），客户端可以收流了
 */
export type ChatStreamFrameType =
  | "start"
  | "event"
  | "confirm"
  | "confirm-resolved"
  | "ask-followup"
  | "ask-followup-resolved"
  | "client-tool-call"
  | "client-tool-cancel"
  | "replay-end"
  | "end";

export interface ChatStreamFrame {
  type: ChatStreamFrameType;
  requestId: string;
  /** type === 'start' 时的本轮用户消息；队列 / 另一端发起时补入，按 id 去重。旧服务端可缺省。 */
  userMessage?: AgentChatMessage;
  /** type === 'event' 时有值 */
  event?: AgentStreamEvent;
  /** type === 'confirm' 时有值：待批准的请求（形状与桌面端 `agent:confirm` 一致） */
  confirm?: AgentConfirmRequest;
  /** type === 'confirm-resolved' 时：哪一次审批（对应 AgentConfirmRequest.id） */
  confirmId?: string;
  /** type === 'confirm-resolved' 时：最终是否放行 */
  approved?: boolean;
  /** type === 'ask-followup' 时有值：待回答的提问表单（形状与桌面端 `followup:request` 一致） */
  followup?: AskFollowupRequest;
  /** type === 'ask-followup-resolved' 时：哪一次提问（对应 AskFollowupRequest.id） */
  followupId?: string;
  /** type === 'client-tool-call' 时：客户端执行的调用 id、名称与入参 */
  clientToolCallId?: string;
  clientToolName?: string;
  clientToolInput?: unknown;
  /** 客户端调用的绝对截止时间（含传输/排队）；过期的调用不得再写入终端。 */
  clientToolDeadline?: number;
  /** 发起提问的工具调用 id（渲染端据此把卡片定位到对话流的正确位置） */
  toolCallId?: string;
  /** type === 'end' 时的结束原因 */
  finishReason?: string;
}

export interface AbortInput {
  requestId: string;
}

/**
 * 审批答复体。
 *
 * 只认「审批 id」不认 requestId：一次对话里可能连续弹多次（每条破坏性命令都要问一次），
 * 而且答复可能来自另一个客户端（同一个人开了两个页面）。
 *
 * `optionId`：ACP 权限请求（confirm 帧带 `options`）时用户挑中的那个选项 id ——
 * 原样回给 agent；内置工具的审批没有它，只看 `approved`。
 */
export interface ConfirmReplyInput {
  id: string;
  approved: boolean;
  optionId?: string;
}

/**
 * 单条命令停止（POST /api/chat/command/stop）。
 *
   * `toolCallId` = 这次 run_command 的 toolCallId（前端从工具卡 part 上拿）；
 * 它不是 ACP / 整轮的停止，命中就只杀那一条命令的进程树。
 */
export interface CommandStopInput {
  requestId: string;
  toolCallId: string;
}

/** 停止结果：`false` = 没命中（命令已结束 / run 已结束），幂等空成功 */
export interface CommandStopResult {
  stopped: boolean;
}

/**
 * 把一条正在前台等待的命令转到后台（POST /api/chat/command/detach）。
 *
 * 与 stop 同一张 `toolCallId` 定位；命中就登记成后台任务（默认带 30 分钟硬上限），
 * 当前 tool-call 立刻收到任务 id 并继续往下跑。
 */
export interface CommandDetachInput {
  requestId: string;
  toolCallId: string;
}

/** 转后台结果：`false` = 没命中 / 不可转（如 confirm 档、远端工作区） */
export interface CommandDetachResult {
  detached: boolean;
  taskId?: string;
}

/**
 * 运行中切换权限档（POST /api/chat/permission）。
 *
 * 工具集一轮建一次，静态权限档会把档位快照死在整轮里；这条请求改的是该 run 的**活档**
 * （`ChatRun.permissionMode`），闸门每次工具调用现取，中途切换立刻生效。只认
 * `requestId`（这一轮正在跑的 run）；run 不存在 / 已结束 = 幂等空成功。
 */
export interface PermissionSetInput {
  requestId: string;
  permissionMode: AiPermissionMode;
}

/** 结果：`false` = 没命中（run 不存在 / 已结束），幂等空成功 */
export interface PermissionSetResult {
  updated: boolean;
}

/**
 * 运行中改上下文窗口：requestId + 新的窗口（token，服务端按模型上限 clamp）。
 * `null` = 恢复模型上限（服务端按本轮模型的上限解析，避免客户端拿不到环境变量兜底值时猜）。
 */
export interface ContextWindowSetInput {
  requestId: string;
  contextWindow: number | null;
}

/** 结果：`false` = 没命中（run 不存在 / 已结束 / 非内置 Agent），幂等空成功 */
export interface ContextWindowSetResult {
  updated: boolean;
}

/**
 * 答复一次 ask 提问。
 *
 * `answer` 为空表示用户跳过（与桌面端「跳过」一致）：工具按「未作答」继续往下跑；
 * 非空则把 `FollowupAnswerItem[]` 作为工具结果回给模型。
 */
export interface FollowupReplyInput {
  /** 对应 AskFollowupRequest.id */
  id: string;
  /** 用户对整张表单的回答；null = 跳过 / 未作答 */
  answer: { answers: FollowupAnswerItem[] } | null;
}

/**
 * 运行中插话（POST /api/chat/steer）。`text` 会被 trim；`text` 与 `files` **不能同时为空**
 * （只带附件的插话是合法的 —— 与普通发送 / 队列同一条口径）；
 * 该会话没有活跃 run 时服务端回 409（客户端回落普通发送）。
 */
export interface SteerInput {
  conversationId: string;
  text: string;
  /**
   * 随插话一起注入当前轮的附件（先经 POST /api/uploads 上传拿到的 url 引用，
   * 与 `ChatRequest.files` / `QueuedMessage.files` 同形）。
   *
   * 服务端把它们与 `text` 拼成**一条** user 消息（`buildUserParts`），agent 在下一个
   * 工具步骤边界把这整条 push 进模型上下文 —— 模型当场就能看到图。
   */
  files?: UploadFileRef[];
  /** 队列项转成插话时一并出队，避免本轮收尾的服务端泵重复派发它。 */
  queuedMessageId?: string;
}

/** 插话已递进收件箱：`message` 是之后会随切片一起落盘的那条 user 消息（含 id） */
export interface SteerResult {
  ok: true;
  message: AgentChatMessage;
}

/** 移除未生效插话。DELETE 带 requeue=1 时，服务端原子退箱并恢复队列；removed=false = 已生效。 */
export interface SteerRemoveResult {
  ok: true;
  removed: boolean;
  /** 仅 requeue=1 且成功恢复时返回；沿用入队时冻结的原始目标、附件和 id。 */
  queuedMessage?: QueuedMessage;
}

/**
 * 重排还没生效的插话（PATCH /api/chat/steer）。
 *
 * `ids` 是**新顺序**；服务端仅重排现存项，未列出的并发新增项保留在尾部：
 * **整份覆盖**，数组顺序就是生效顺序（收件箱里每条都是独立的 user 消息，
 * 谁先被边界消费谁先进入上下文）。
 *
 * 只传 id、不传消息体：消息是服务端构造的（见 `SteerResult.message`），客户端只能决定顺序。
 * 收件箱是活跃 run 的内存状态 —— 没有活跃 run 回 409（与 POST / DELETE 同一套约定）。
 */
export interface SteerReorderInput {
  conversationId: string;
  ids: string[];
}

/** 后台任务状态：`running` 之外都算已结束，可以关闭 / 清空 */
export type BackgroundTaskStatus = "running" | "done" | "failed" | "canceled";

/** 日志级别：只有 error / warn 在界面上变色，其余按普通行渲染 */
export type BackgroundTaskLogLevel = "info" | "warn" | "error";

/**
 * 一条后台任务日志。
 *
 * 服务端按追加顺序保存（`at` 单调不减），**有行数上限**：超了从最老的丢 ——
 * 一个跑到一半的 `git clone` 能刷几千行进度，全留着既没意义也占内存。
 */
export interface BackgroundTaskLogLine {
  /** 毫秒时间戳（渲染端自己格式化，别让服务端传来回算） */
  at: number;
  level: BackgroundTaskLogLevel;
  text: string;
}

/**
 * 一条后台任务（服务端**进程内**登记，刷新页面不丢、重启服务即消失）。
 *
 * 目前只有 `git-clone` 一种，但字段是通用形状：以后把训练 / 批量导入 / 备份这类
 * 「耗时长、可以不等」的活儿登记进来，状态栏那一份 UI 不用改。
 */
export interface BackgroundTaskView {
  id: string;
  /**
   * 发起它的**会话** id（`Conversation.id`）。
   *
   * 有值时这条任务属于那个会话：会话里那块后台任务面板只显示自己的，删会话会连带停掉
   * 它们。没有值的任务（如 `git-clone`）不属于任何会话 —— 它由用户在项目页直接发起，
   * 只出现在状态栏那张全局清单里。
   *
   * 会话归属在登记那一刻**固定死**，之后切会话 / 改名 / 归档都不改。
   */
  sessionId?: string;
  /** 传输快照，不从日志反解析单位和百分比。 */
  transferProgress?: { done: number; total: number };
  /** 任务种类（决定图标与文案）：`git-clone` / `file-download` / `agent-command` */
  kind: string;
  /** 一行标题，如 `克隆 owner/repo` */
  title: string;
  /** 副标题：克隆目标路径这类定位信息 */
  detail?: string;
  status: BackgroundTaskStatus;
  /** 毫秒时间戳（渲染端自己算「已运行多久」，别让服务端每次重算） */
  startedAt: number;
  finishedAt?: number;
  /** 失败原因（服务端人话 / git 原话）；`canceled` 不带 */
  error?: string;
  /** 成功产物的定位信息：克隆成功时是新工作区的 id 与路径 */
  workspaceId?: string;
  path?: string;
  /** 只有「还在跑且支持取消」的任务是 true —— 界面据此决定要不要画取消按钮 */
  cancelable: boolean;
  /**
   * 最新一行日志（列表里当「实时进度行」用，如 `Receiving objects: 45%`）。
   * 完整日志走 `GET /api/background-tasks/:id` —— 列表每 2s 轮询一次，把每个任务的
   * 整份日志塞进列表等于白传大量数据，而绝大多数时候没人看。
   */
  lastLog?: string;
  /** 累计产生过多少行日志（含已被裁掉的老行）：界面据此决定要不要显示「查看日志」 */
  logCount: number;
  /** 已结束且有结果正文（详情里取 `result`） */
  hasResult?: boolean;
  /**
   * 子智能体任务是否仍附着在当前轮次上（显式转后台后为 false）。
   * 附着中的任务仍以派活卡为主，不应出现在「后台任务」清单里；缺省 = 普通任务。
   */
  attachedToTurn?: boolean;
}

/**
 * 单条任务的详情：`GET /api/background-tasks/:id` → 任务本体 + 保留的日志行。
 *
 * 日志**只在用户展开某一行时才拉**：那才是真有人要看的时候。
 */
export interface BackgroundTaskDetail {
  task: BackgroundTaskView;
  /** 保留的日志行（时间升序，最新的在最后） */
  logs: BackgroundTaskLogLine[];
  /** 任务完成后的结果正文（命令尾输出 / 子智能体结论）；没有结果时不带 */
  result?: string;
}

/** 后台任务列表（每个后台任务接口都回这个形状，前端拿回来直接整体替换） */
export interface BackgroundTasksResult {
  tasks: BackgroundTaskView[];
}

/**
 * 子智能体接口返回：用户设置 + 内置子智能体的**生效视图**。
 *
 * 内置定义的真源在 `packages/agent/src/subagents.ts`，渲染端不能依赖它；所以由服务端
 * 把「内置规格 + 用户覆盖」算好放在 `builtin` 里，设置页直接渲染 / 编辑。
 */
export type SubagentsResponse = SubagentSettingsResult;

export interface SubagentSettingsResult {
  subagents: SubagentSettings;
  /** 三个内置子智能体的生效视图（顺序即 `BUILTIN_SUBAGENT_IDS`） */
  builtin?: BuiltinSubagentView[];
}
