/**
 * 对话 slice 的类型真源：每会话的「对话现场」（`ConvSlice`）、草稿 ACP 档位，
 * 以及整块 `ConversationSlice`（store 上暴露的字段与方法签名）。纯类型，运行时零成本。
 */
import type {
  AgentBackend,
  AgentChatMessage,
  AgentConfirmRequest,
  AgentConversation,
  AiPermissionMode,
  AiReasoningEffort,
  AskFollowupRequest,
  ChatStreamFrame,
  ConversationHistoryResult,
  UploadFileRef,
} from "@fizz/contracts/agent-api";
import type {
  AcpConfigOptionState,
  AcpModesState,
  AcpPermissionMode,
  AcpThoughtLevelState,
  AskFollowupAnswer,
  CommandSandboxMode,
  AgentTarget,
  ConversationSubagentEvent,
  ConversationSubagentSettledEvent,
  QueuedMessage,
} from "@fizz/contracts/types";
import { type BrowserSettings } from "@fizz/contracts";
import type { LiveTpsState } from "../../../live-tps";

export type { QueuedMessage };

/**
 * 一轮要用哪个模型 / 后端。`configId` = 内置模型配置 id 或 ACP agent id。
 *
 * 单独提出来是因为它有两个消费方：`ConversationSlice.chatTarget`（单份现场）与
 * `ScopedSettings`（按会话派生）。两处形状必须完全一致，否则 composer 的 pill
 * 在「焦点标签」与「非焦点标签」之间会显示成两种东西。
 */
export type ChatTarget = AgentTarget;

/**
 * 某个会话「自己的现场」：模型 / 思考强度 / MCP / 浏览器偏好。
 *
 * ⚠️ 它**不是 store 上的一块状态**，而是从会话清单里那条**当场派生**的视图
 * （`scopedSettingsOf`）：`persist*` 一律「先乐观改清单项、再发请求」，所以「刚改完
 * 还没发出去」的中间态本来就在清单里，派生出来就是最新的。
 *
 * 视图层一律走 `scopedSettingsOf(conversationId)`：分屏时两个标签各取各的，谁也不会
 * 因为「谁是焦点」看到对方的值。
 */
export type AcpDraftScope = string | { conversationId: string };

export interface ScopedSettings {
  acpOverrides?: QueuedMessage['acpOverrides'];
  chatTarget: ChatTarget | null;
  reasoningEffort: AiReasoningEffort | null;
  /** 内置会话的显式窗口覆盖；null = 跟随模型上限。 */
  contextWindow?: number | null;
  mcpServerIds: string[];
  /** 会话没设过时是 `null`（界面按常量默认 `DEFAULT_BROWSER_SETTINGS` 显示：关），与字段本身语义一致 */
  browserSettings: BrowserSettings | null;
  /** 会话协作开关；null = 未设（关） */
  collaborationEnabled?: boolean | null;
}

// ---------------------------------------------------------------------------
// 每会话一份的「对话现场」（slice）
// ---------------------------------------------------------------------------

/**
 * 一个会话的**全部本地对话现场**。
 *
 * 以前这些全是全局单份（消息列表 / streaming / 当前轮 / 审批卡 / 提问表 / 队列 /
 * 装载标记 / 加载代次），隐含「一个标签页同一时刻只盯一轮」的假设：切走会话时
 * 消息列表被清空，在途 SSE 帧写到找不到的占位消息上被**静默丢弃**，切回来既没有
 * 半截现场、也不重新接回 —— 看起来像「断开了」。现在每个会话各留一份：切走时
 * 帧继续落在它自己的 slice 上，切回来就是最新直播；A 后台跑、B 发消息互不打架，
 * 停止钮 / 审批卡 / 队列都各归各的会话。
 *
 * 内存有界：淘汰策略见 `pruneSlices`（保留在跑的 + 最近看过的几个，其余现场丢弃
 * —— 历史真源在服务端，重新打开走装载链路再拉一遍）。
 */
export interface ConvSlice {
  messages: AgentChatMessage[];
  /** Server-verified history window cursor; local to this in-memory conversation slice. */
  historyCursor?: string | null;
  historyStart?: number;
  historyTotal?: number;
  /** 游标覆盖的最后一条消息；不把后续乐观消息误当成已同步历史。 */
  historyEndId?: string | null;
  historyLoadingOlder?: boolean;
  /** 运行中跨 Agent 的预选。入队时随消息保存，普通发送时由 startTurn 在启动锁内应用。 */
  nextAgentTarget?: ChatTarget;
  /** 回复期间的选择与正在运行的 ACP 会话隔离。 */
  nextAcp?: DraftAcpState | null;
  /** ACP 换模型后的配置同步现场，只在内存中按会话隔离。 */
  acpConfigLoading?: boolean;
  acpConfigError?: string | null;
  /** 这个会话正在流式（本地订着一轮，帧在往 `messages` 里追加） */
  streaming: boolean;
  /** 发送前正在检查 ACP 会话或等待恢复；只在内存中按会话隔离，尚未消费草稿。 */
  preparingSend: boolean;
  /**
   * 正在**回放现场**：断线重连后，服务端从帧日志头部把这一轮重放一遍，客户端先把
   * 这一轮的 parts 清空再逐帧重建（见 `attachRun` 的重接循环）。
   *
   * 只在重连时短暂为真，`replay-end` 帧（服务端在回放末尾补的那条，见 contracts 的
   * `ChatStreamFrameType`）到达即撤。
   *
   * 它存在的唯一理由：回放期间内容高度**先塌后长**，而 `streaming` 为真时滚动跟随走
   * 的是库的 spring 平滑动画 —— 于是用户看到「消息列表像在重新加载，一直从顶部往下滚」
   * （实测反馈）。`MessageList` 用它把回放期间的跟随降级成瞬时贴底。
   */
  replaying: boolean;
  /**
   * 这一会话当前轮的 requestId / controller / 占位助手消息 id（停止钮用；null = 没有在跑的轮）。
   *
   * `assistantId` 是**断线重接**的关键：连接断了之后要接着往同一条占位消息上回放，
   * 没有它就分不清哪条是「这一轮的占位」，只能再 push 一条空的。
   */
  request: {
    id: string;
    controller: AbortController;
    assistantId: string;
  } | null;
  /** 最近收到 end 的轮次，仅存内存；防止 SSE 收尾后迟到的同轮运行广播触发恢复。 */
  lastFinishedRequestId: string | null;
  /** 已通过权威正文装载的未查看轮次；仅内存，列表 WS 不能替代正文同步。 */
  loadedUnseenRunId?: string | null;
  /** confirm 模式下等用户答复的审批（按到达顺序；同一时刻服务端只放一条） */
  pendingConfirms: AgentConfirmRequest[];
  /** 在等的 ask 提问（按 toolCallId 索引，供工具卡片渲染提问表单） */
  followupRequests: Record<string, AskFollowupRequest>;
  /** 待发送队列：会话进行中用户继续发消息时先排这里，本轮结束依次执行 */
  queuedMessages: QueuedMessage[];
  /**
   * 已插入、还没生效的插话（steer）：POST 成功即入列，agent 在边界消费时随
   * `user-injected` 事件出列（转入会话流）。用户可在此撤回（DELETE steer）。
   * 只在**发送方**这个端有 —— 收件箱是 run 内存态，别的端要等消费事件才看得到。
   */
  pendingSteers: AgentChatMessage[];
  /**
   * 队列链为什么停了：上一轮**失败**时不自动发下一条（防坏配置把整个队列烧完），
   * 这里记 `'failed'`，队列头部据此显示「上轮失败，队列已暂停」+ 一键继续 / 清空。
   * 成功开轮、手动发队列、清空队列时复位为 null。null = 没有暂停。
   */
  queuePausedReason: "failed" | null;
  /**
   * 队列自动发送的**用户开关**（与「因失败暂停」的 `queuePausedReason` 不是一回事）：
   * true = 一轮自然结束后不再自动顶下一条，队列停在原地等用户点启动。
   *
   * 落 localStorage（`saveQueuePaused`）：刷新页面不该把用户亲手按下的暂停弄丢，
   * 否则下一次收场就把攒着的需求全发出去。
   */
  queuePaused: boolean;
  /** 历史装载中（打开会话后拉存档 / acp 回放的窗口）：消息区此时显示装载中而不是旧列表 */
  loading: boolean;
  /** 恢复请求的实际阶段；仅内存现场，不持久化。所有恢复入口共用它作为操作锁。 */
  recoveryPhase: "checking" | "restoring" | "syncing" | null;
  /**
   * 正在删消息（「仅本条」/「本条及其后」/ 编辑重发里的那一步）。
   *
   * 消息区据此挂「正在删除…」的提示并暂时不收点击：删除要动服务端消息、随后整体回拉
   * 历史，中途再叠一次编辑 / 删除，两边的回拉会互相盖。用户报过「删的时候什么都没有、
   * 还能继续点别的消息」。
   */
  deleting: boolean;
  /** 历史装载失败（内置 拉存档 / acp session/load 回放）：由消息列表展示错误 + 重试 */
  error: string | null;
  /**
   * 模型请求正在重试：显示「第 N 次重试」的**单条**提示（每次重试自替换，屏幕上只留最新一条）。
   * null = 当前没在重试。属于「通知」不是消息 part（不落盘，见 handleFrame）。
   */
  retryNotice: {
    attempt: number;
    maxRetries: number | null;
    /** `true` = 断点续跑（已渲染的内容没被清空，只回滚了失败那一步） */
    resume?: boolean;
    /**
     * 这次尝试失败的**原因原文**（服务端 `retry.message`）。有它就显示成次数后的问号
     * tooltip：用户能立刻判断是被上游限流（该降并发）还是断网（等着就行）。
     * 缺省 = 服务端没给原因，不渲染问号图标。
     */
    message?: string;
  } | null;
  /**
   * 连接断了但服务端那轮还在跑：正在自动重接（第几次）。null = 连接正常 / 没在重接。
   * 属于「通知」不是消息 part（不落盘，见 `attachRun` 的断线重接循环）。
   */
  reconnectNotice: { attempt: number } | null;
  /**
   * 有一轮在客户端看是「断线失败」的，但服务端很可能在断线期间把它跑完并落盘了
   * （run 的生命周期不挂在客户端连接上）。这里记下 `baseCount` = **这一轮开跑前**
   * 本地有多少条消息，作为对账基准：之后拉服务端权威历史，比它长且末位是助手消息
   * 就说明这一轮真落盘了，用权威历史盖掉本地那条「网络错误」。
   *
   * 场景：手机息屏 / 电脑休眠，SSE 在睡梦里断了，醒来时那一轮早就跑完 —— 服务端
   * 有完整回复，客户端却只能显示网络错误。以前必须刷新页面才看得到内容。
   * null = 没有待对账的断线轮次。
   */
  droppedRound: { baseCount: number } | null;
  /**
   * 消息加载的代次。`runRound` 开跑会 +1：作废在途的 `loadMessages`，防止
   * 「上一轮收流后的权威快照」把**下一轮刚开始的本地消息**盖掉。
   */
  loadGen: number;
  /**
   * 「切换会话 / 消息装载完成」的信号：自增时 ChatPanel 让消息区**同帧同步**落底
   * （见 ai-elements/conversation.tsx 的 resetKey）。流式追加、每轮结束后的历史
   * 刷新都不碰它，免得把正在翻历史的用户拽到底部。
   */
  scrollResetSeq: number;
  /**
   * 本轮**实时估算**的输出速度（tok/s）：流式期间每来一帧内容增量就更新（见
   * `shared/lib/live-tps.ts`），轮次结束 / 停止 / 断线时清空。
   *
   * 与消息上的 `usage.tps`（服务端真值，轮末才到）是两回事：这里分子是**按字符估算**
   * 的 token，只用来在圆环旁给一个滚动中的大概速度，结束后一切以 `usage.tps` 为准。
   * null = 没有在跑的轮 / 还没出过字。
   */
  liveTps: LiveTpsState | null;
  /** 最近一次被打开 / 触碰的时刻（淘汰排序用） */
  touchedAt: number;
}

/**
 * 「开始新对话」页选中的 ACP agent 的档位快照（还没建会话，见 `ConversationSlice.draftAcp`）。
 *
 * 生命周期：选中 agent → `probeDraftAcp` 拿候选档位 → 用户挑 → 发送时建会话 →
 * 把 `mode` / `thought` 下发给这个会话 → 清空。
 */
export interface DraftAcpState {
  agentId: string;
  /** 能力取决于具体模型；缺省表示 agent 默认模型。仅为内存草稿，不落盘。 */
  modelId?: string;
  /** 探针在跑（pill 上转圈） */
  loading: boolean;
  /** 探针失败的原因（agent 起不来 / 超时）；pill 退化成「默认档」 */
  error: string | null;
  /** configOptions 中的模式快照，没广告则 null */
  modes: AcpModesState | null;
  /** agent 广告的思考档；没广告则 null */
  thoughtLevel: AcpThoughtLevelState | null;
  /**
   * agent 广告的**其它配置项**（permission mode / sandbox / multitask 这类）。
   * 探测前为空数组；界面按它决定要不要画「选项」列。
   */
  options: AcpConfigOptionState[];
  /** 用户选中的模式 id；null = 跟随 agent 默认 */
  mode: string | null;
  /** 用户选中的思考档；null = 跟随 agent 默认 */
  thought: string | null;
  /**
   * 用户在草稿页改过的**其它配置项**（`configId → 值`）。
   *
   * 只记改过的项：没动过的项建会话后跟随 agent 自己的默认，不替它写一遍。
   * 建会话成功后逐项下发（与 `mode` / `thought` 同一条路径）。
   */
  optionValues: Record<string, string | boolean>;
  /**
   * 用户选中的「权限」档（`null` = 缺省 `confirm`，每次询问）。
   *
   * 它不像模式 / 思考档那样要等探测：会话上那份 `acpPermissionMode` 存的是我们自己的
   * 策略，agent 一发问就用得到。草稿页也必须能选 —— 否则用户在「开始新对话」页选了
   * ACP agent，权限 pill 要等发出第一条消息（建出会话）才出现。建会话时随创建请求下发。
   */
  permissionMode: AcpPermissionMode | null;
}

/** 未发送对话的现场按标签隔离；storageScope 是可跨刷新恢复的草稿地址，不是标签身份。 */
export interface ConversationDraft {
  workspaceId: string | null;
  settings: ScopedSettings;
  acp: DraftAcpState | null;
  creating: boolean;
  storageScope: string;
}

export interface ConversationSlice {
  // ---------- 状态 ----------
  slices: Record<string, ConvSlice>;
  activeWorkspaceId: string | null;
  activeConversationId: string | null;
  /**
   * 「开始新对话」页那一份**待定选择**（模型 / 思考强度 / MCP / 浏览器偏好）。
   *
   * 草稿页还没有会话，这四项只活在内存里；发出第一条消息时 `newConversation` 把它们
   * 随会话一起落库、并并进会话清单项，之后每次读取都从清单派生（见 `scopedSettingsOf`），
   * 这份草稿不再参与。
   *
   * ⚠️ 这**不是**「焦点会话的现场」。历史上这四项是 store 上的四个裸字段，语义就是
   * 「焦点会话的现场」—— `openConversation` 每开一个会话都按那个会话重写一遍。单标签
   * 时看不出问题（焦点即视图），分屏时就一起变：点一下标签，两个 composer 的模型 pill、
   * MCP、浏览器开关跟着同步（用户报过）。现在会话的现场只有一份真源（会话清单项），
   * 这一份只兼容无标签的旧入口；多标签视图使用 conversationDrafts[tabKey].settings。
   */
  draftSettings: ScopedSettings;
  conversationDrafts: Record<string, ConversationDraft>;
  createConversationDraft: (tabKey: string, storageScope?: string) => void;
  dropConversationDraft: (tabKey: string) => void;
  selectDraftWorkspace: (tabKey: string, workspaceId: string | null) => void;
  /**
   * 「开始新对话」页选中的 ACP agent 的**档位快照**（还没有会话，所以不能挂在会话上）。
   *
   * 为什么需要：ACP 的模式 / 思考档是 agent 在 `session/new` 应答里广告的，平时存在
   * `conversation.acpModes` / `acpThoughtLevel` 上 —— 新任务页没有会话，那排 pill 就没数据。
   * 选中 agent 时先探一次（`probeAcpCapabilities`，一次性会话、问完收掉），候选档位与用户的
   * 选择临时放这里；会话建好后立刻把选中的档位下发（`setAcpAgentMode` / `setAcpThoughtLevel`），
   * 然后清空。`null` = 当前没选 ACP。
   */
  draftAcp: DraftAcpState | null;
  /** 正在跑一轮对话的会话 id 集合（侧栏转圈按会话跟踪；与当前打开哪个无关） */
  runningConversations: Record<string, true>;
  /**
   * 「用户明确要空态」的标记：`openConversation(null)`（点「新建会话」、删掉当前会话后
   * 落空态）置位，打开具体会话时清掉。
   *
   * 「恢复会话」的 effect 只看 `activeConversationId` 是不是空的 —— 跨工作区点
   * 「新建会话」时它正好是空的（刚清），effect 立刻按兜底逻辑把该工作区**最新一条会话**
   * 打开，表现出来就是「点新建会话却进了某个旧会话」。用它把「用户主动要空态」和
   * 「还没恢复过」区分开。
   */
  blankIntent: boolean;
  /** 切换命令执行权限（存本地；正在跑的那一轮也立刻按新档裁决，见 `setPermissionMode`） */
  permissionMode: AiPermissionMode;
  /** 命令沙箱开关（off / workspace-write；显式开启，下一轮生效） */
  sandboxMode: CommandSandboxMode;
  /** confirm 审批超时（分钟；0 = 不超时）。随每轮请求带给服务端 */
  confirmTimeoutMin: number;
  /** 超时转后台后的任务硬上限（分钟）。服务端从偏好表读，不随请求传 */
  backgroundHardTimeoutMin: number;
  /** 模型请求自动重试次数（0 = 不限制）。随每轮请求带给服务端 */
  maxRetries: number;
  /** 同一批工具调用的并发上限（1 = 串行）。随每轮请求带给服务端 */
  toolCallConcurrency: number;
  /** 一轮最多跑多少步（工具轮）。随每轮请求带给服务端 */
  maxSteps: number;
  /** 上下文压缩阈值（窗口百分比，50..95）。随每轮请求带给服务端 */
  compactionThreshold: number;
  /** 压缩后上下文目标占窗口比例（20..80）。 */
  compactionTarget: number;
  /** 摘要生成 token 上限。 */
  compactionMaxOutputTokens: number;
  /** 压缩后估算安全余量。 */
  compactionSafetyMargin: number;
  /** 子智能体空闲看门狗（秒；0 = 关闭）。服务端从偏好表读 */
  subagentIdleTimeoutSec: number;
  /** 插件界面渲染 / 动作回调超时（秒）。服务端从偏好表读 */
  pluginUiTimeoutSec: number;
  /** 插件 RPC 调用超时（秒）。服务端从偏好表读 */
  pluginRpcTimeoutSec: number;

  // ---------- slice 读写 ----------
  readSlice: (conversationId: string | null) => ConvSlice;
  writeSlice: (
    conversationId: string,
    patch: (s: ConvSlice) => ConvSlice,
  ) => void;
  dropSlice: (conversationId: string) => void;
  /** 现场淘汰：在跑的必留，其余按 touchedAt 留最新的 SLICE_KEEP 个 */
  pruneSlices: (keepId: string | null) => void;
  /** 断开连接 / 登出时清一切本地现场（slice + 队列持久化） */
  clearAllLocalState: () => void;

  // ---------- 会话 ----------
  markRunning: (conversationId: string, running: boolean) => void;
  persistTarget: (
    conversationId: string,
    target: {
      backend: AgentBackend;
      configId?: string;
      modelId?: string;
    } | null,
    contextWindow?: number,
  ) => void;
  /**
   * 取某个会话「自己的现场」（模型 / 思考强度 / MCP / 浏览器偏好）。
   *
   * - `null`（新对话页）→ `draftSettings`（还没有会话，那份待定选择只活在内存里）；
   * - 会话 → 从**会话清单项**派生（`persist*` 先乐观改清单，中间态因此也读得到）；
   *   清单里还没有它（刚建出来、清单没刷到）时退回 `draftSettings` —— 那正是建它用的选择。
   *
   * 分屏时视图层必须走这里。别指望有一份「当前会话的现场」可读：那样的字段已经不存在了。
   */
  scopedSettingsOf: (conversationId: string | null, draftTabKey?: string) => ScopedSettings;
  /**
   * 切换本轮的模型 / 后端。
   *
   * `scope`（第三个「作用域」参数全 store 统一）：
   * - 不传 = 旧行为，作用于 `activeConversationId`，没有会话就写草稿态；
   * - `null` = 明确「新对话页」，只写 `draftSettings`，不落任何会话；
   * - 会话 id = 作用于**那个会话**（乐观改写它的清单项 + 落盘）。
   *
   * 没有 `scope` 的话，分屏里在 B 标签选模型会把 A（焦点）会话的待发目标一起改掉。
   */
  setChatTarget: (target: ChatTarget | null, scope?: string | null, draftTabKey?: string) => void;
  /**
   * 改这个会话的思考强度（`null` = 跟随模型默认）；新任务页 = 待定选择。
   * `scope` 语义同 `setChatTarget`。
   */
  setReasoningEffort: (
    effort: AiReasoningEffort | null,
    scope?: string | null,
    draftTabKey?: string,
  ) => void;
  /** 设置会话 / 新对话草稿的实际上下文窗口；null = 恢复跟随模型上限。 */
  setContextWindow: (contextWindow: number | null, scope?: string | null, draftTabKey?: string) => void;
  /**
   * 新任务页选中 ACP agent 时探一次它的档位（模式 / 思考档）。
   *
   * 幂等：同一个 agent 已经探过（成功或失败）就直接返回，别每次点下拉都起一个进程。
   * 探针失败只写 `error`，不抛 —— 页面上退化成「默认档」，不挡用户发送。
   */
  probeDraftAcp: (agentId: string, modelId?: string, scope?: AcpDraftScope) => Promise<void>;
  /** 新任务页选模式（null = 跟随 agent 默认）；没有 draftAcp 时忽略 */
  setDraftAcpMode: (modeId: string | null, scope?: AcpDraftScope) => void;
  /** 新任务页选思考档（null = 跟随 agent 默认）；没有 draftAcp 时忽略 */
  setDraftAcpThought: (value: string | null, scope?: AcpDraftScope) => void;
  /**
   * 新任务页改**其它配置项**（permission mode / sandbox / multitask 这类）。
   * 值必须在该项的候选里，否则忽略；只记用户改过的项，建会话后逐项下发。
   */
  setDraftAcpOption: (
    configId: string,
    value: string | boolean,
    scope?: AcpDraftScope
  ) => void;
  /** 新任务页选权限答复档（null = 逐次询问）；没有 draftAcp 时忽略 */
  setDraftAcpPermissionMode: (mode: AcpPermissionMode | null, draftTabKey?: string) => void;
  /** 清掉草稿态（切回内置 agent / 建完会话后调） */
  clearDraftAcp: (draftTabKey?: string) => void;
  /**
   * 设置允许使用的 MCP server 清单（全量覆盖，空 = 全不选）。
   * 有会话立刻持久化；没有（新任务页）则按 draftTabKey 写独立草稿，随会话创建落库。
   * `scope` 语义同 `setChatTarget`。
   */
  setMcpServerIds: (ids: string[], scope?: string | null, draftTabKey?: string) => void;
  /**
   * 设置**某个会话**的浏览器偏好（总开关 / 来源）。传入的是**部分字段**，与该会话
   * 当前值合并后整体落库（服务端的 target 契约是整体对象语义）。
   * 有会话立刻持久化；没有（新任务页）则写进 `draftSettings`，随会话创建落库。
   * `scope` 语义同 `setChatTarget`。
   */
  setBrowserSettings: (
    patch: Partial<BrowserSettings>,
    scope?: string | null,
    draftTabKey?: string,
  ) => void;
  /** 设置会话协作开关（内置 Agent 挂 worker_* 工具 / ACP 注入 fizz-workers MCP）。 */
  setCollaborationEnabled: (enabled: boolean, scope?: string | null, draftTabKey?: string) => void;
  setPermissionMode: (mode: AiPermissionMode, scope?: string | null) => void;
  /** 命令沙箱开关（存本地；下一轮生效，不影响正在跑的那轮） */
  setSandboxMode: (mode: CommandSandboxMode) => void;
  /**
   * 设置**某条 ACP 会话**的权限答复策略（`confirm` = 逐次问；`allow` = 应用层自动放行）。
   * 按会话持久化到 `config.json`；没有会话时什么都不做（新任务页没有会话可绑）。
   * `scope` 语义同 `setChatTarget`。
   */
  setAcpPermissionMode: (mode: AcpPermissionMode, scope?: string | null) => void;
  setConfirmTimeoutMin: (minutes: number) => void;
  setBackgroundHardTimeoutMin: (minutes: number) => void;
  setMaxRetries: (value: number) => void;
  setToolCallConcurrency: (value: number) => void;
  setMaxSteps: (value: number) => void;
  setCompactionThreshold: (value: number) => void;
  setCompactionTarget: (value: number) => void;
  setCompactionMaxOutputTokens: (value: number) => void;
  setCompactionSafetyMargin: (value: number) => void;
  setSubagentIdleTimeoutSec: (value: number) => void;
  setPluginUiTimeoutSec: (value: number) => void;
  setPluginRpcTimeoutSec: (value: number) => void;
  loadMessages: (
    conversationId: string,
    opts?: { loadError?: boolean },
  ) => Promise<ConversationHistoryResult | null>;
  loadOlderMessages: (conversationId: string) => Promise<number>;
  handleFrame: (
    conversationId: string,
    assistantId: string,
    frame: ChatStreamFrame,
  ) => void;
  attachRun: (conversationId: string) => Promise<boolean>;
  /**
   * 重接一条进行中的对话：用户点消息区「连接中断」条上的按钮、或页面从后台回来时调。
   * 共用恢复流程补齐历史，复用现有占位与订阅；不会因重连重复追加帧。
   */
  reconnectRun: (conversationId: string) => Promise<boolean>;
  /**
   * 对账一个「断线失败」的轮次：拉服务端权威历史，它确实存下了这一轮就用它替换本地
   * 那条网络错误（页面回前台 / 网络恢复时调）。返回 true = 换回来了。
   */
  reconcileDroppedRun: (conversationId: string) => Promise<boolean>;
  /** 历史就绪后返回；直播独立继续，不等整轮结束。相同会话的并发恢复共享一次请求。 */
  loadConversation: (
    conversationId: string,
    opts?: {
      resetScroll?: boolean;
      /** 自动接入的运行广播；已收到该轮 end 时忽略。主动重载不传。 */
      remoteRequestId?: string;
    },
  ) => Promise<boolean>;
  /**
   * 把「当前会话」切到这条（顺带补装载 / 后台刷历史 / 泵队列）。
   *
   * `opts.keepScroll`：**不要**复位消息区的滚动位置。给「切标签」用 —— 那条会话的面板
   * 从来没卸载过（后台标签只是 `hidden`），用户翻到哪儿就该留在哪儿；而「从侧栏 / 通知 /
     * 深链打开一条会话」是明确的「我要看最新的」，照旧复位落底。
     * 目标为 null 时表示切回已有草稿，保留它的模型 / MCP / 思考强度 / ACP 档位。
   */
  openConversation: (
    conversationId: string | null,
    opts?: { keepScroll?: boolean },
  ) => void;
  /**
   * 给空着的草稿页补上「上次用过的模型」（只填空，不动用户已经选好的那份）。
   *
   * 由 `refresh()` 在模型 / ACP agent 清单落地后调用：刷新后直接落在草稿页
   * （关光标签 + 刷新、工作区里没有会话、首次启动）时，没有任何入口调
   * `openConversation(null)`，草稿就停在 store 初值上 —— 记着的模型明明在，
   * pill 却显示「选择模型」。清单一到就该补上。
   */
  fillDraftTarget: () => void;
  retryLoadMessages: () => void;
  /**
   * 重新加载一条 ACP 会话：空闲时用 `session/load` 整体重建消息；
   * 运行中只读历史快照并接回当前轮，不重启 agent 进程。
   *
   * 统一「重启 + 同步历史」：空闲时从干净进程恢复原 session 并补装权限扩展，
   * 配置变更和历史不完整都用本项；加载失败保留已有消息。侧栏与错误重试共享恢复锁。
   *
   * 服务端**不需要新路由**：直接复用 `GET /api/acp/agents/:id/transcript` —— 那条路由
   * 空闲时走 `session/load` 回放，运行中仅取快照；后端与新一轮发送互斥，避免误杀进程。
   *
   * 成功 `true`；缺 agent 侧会话 / 找不到工作区目录 / 回放失败 `false`（原因进 `error`）。
   */
  reloadAcpSession: (conversationId: string) => Promise<boolean>;
  /**
   * **重新加载这一条会话**（等价于「刷新页面 → 点开它」，只作用于它）。
   *
   * 两个入口都用它：消息里那条「⚠️ …」错误块下面的「重新加载」按钮，以及主区域标签
   * 右键菜单的「刷新」（对话标签走这条路，工具标签才走 `tab-reload` 的卸载重挂）。
   *
   * 与刷新、远端接手共用恢复流程；运行中合并历史并复用现有订阅，不清空直播。
   * 成功 `true`；失败 `false`（原因进 `error`，界面自己显示）。
   */
  reloadConversation: (conversationId: string) => Promise<boolean>;
  /**
   * 选中项目。`null` = **还没选**（输入框下方那颗工作区选择器）—— 只是界面上的临时
   * 状态，发送 / 新建会话时会提示先选一个项目。
   */
  selectWorkspace: (workspaceId: string | null, openNewest?: boolean) => void;
  /**
   * 建一条会话，返回新会话 id（失败 `null`，原因进 `error`）。
   *
   * `done` 是调用方给的「这次创建已经收尾」回调：**成功、失败都会调一次**，参数是
   * 新会话 id（失败为 `null`）。成功通知只表示会话已落库；ACP 档位下发仍可能在等待。
   *
   * `activate: false` 用于「发送即建会话」：调用方等首条消息落地后再激活 / 绑定标签，
   * 准备期间保持草稿的发送中状态，不能先展示空消息列表。
   */
  newConversation: (
    workspaceId?: string,
    title?: string,
    target?: {
      backend: AgentBackend;
      configId?: string;
      modelId?: string;
      acpSessionId?: string;
      mcpServerIds?: string[];
    },
    done?: (conversationId: string | null) => void,
    draftTabKey?: string,
    options?: { activate?: boolean },
  ) => Promise<string | null>;
  deleteConversation: (
    id: string,
  ) => Promise<{ ok: boolean; nextId: string | null }>;
  clearConversation: (id: string) => Promise<void>;
  /**
   * 压缩上下文：与自动压缩共用服务端逻辑，只是由人点按钮触发。
   * 流式摘要落成一条助手消息（与思考同款折叠块），结束后拉权威历史。
   */
  compactConversation: (scope?: string | null) => Promise<void>;
  /** 只删某一条消息（后面的消息保留）。`scope` 语义同 `setChatTarget` */
  deleteMessage: (messageId: string, scope?: string | null) => Promise<void>;
  deleteMessagesFrom: (
    messageId: string,
    scope?: string | null,
  ) => Promise<void>;
  /** 编辑并重发：先删掉该条及其后的消息，再当新消息发出去（返回值同 `send`） */
  resendMessage: (
    messageId: string,
    text: string,
    files?: UploadFileRef[],
    onStarted?: () => void,
    scope?: string | null,
  ) => Promise<boolean>;

  // ---------- 发一轮 ----------
  /**
   * 塞进某会话的待发送队列。`scope` 语义同 `setChatTarget`（分屏下必须指明是哪个
   * 会话的 composer 在排队，否则会排到焦点会话上）。
   */
  enqueueMessage: (
    text: string,
    files?: UploadFileRef[],
    scope?: string | null,
  ) => void;
  removeQueuedMessage: (id: string, scope?: string | null) => void;
  updateQueuedMessage: (
    id: string,
    text: string,
    scope?: string | null,
  ) => void;
  /** 拖拽排序：把 `id` 这一条挪到 `beforeId` 前面（`beforeId` 为空 = 挪到最后） */
  moveQueuedMessage: (
    id: string,
    beforeId: string | null,
    scope?: string | null,
  ) => void;
  /** ↑↓ 按钮微调：`id` 这一条在队列里相对挪 `delta` 位（-1 = 更早发出） */
  moveQueuedMessageBy: (id: string, delta: number, scope?: string | null) => void;
  /**
   * 发送队列里的一条（行上的 ➤）：**本轮在跑 = 插话**（递服务端收件箱，下一个工具
   * 步骤边界停下当前步骤后生效，成功后才移出队列）；没在跑 = 直接开新一轮。
   *
   * 返 `true` = 已提交（入了收件箱或开了新一轮）；`false` = 被拦下（没连上 / 服务端
   * 不接受），条目留在队列里，行上的转圈随之收掉。
   */
  sendQueuedMessage: (id: string, scope?: string | null) => Promise<boolean>;
  /** 清空待发送队列（含解除失败暂停标记） */
  clearQueuedMessages: (scope?: string | null) => void;
  /**
   * 会话分叉：fork **`scope` 那条会话**（不传 = 活跃会话）到某条消息（含；不传 = 完整历史），刷新列表并
   * 切到新会话。分屏时从非焦点标签点「从此签出」必须带上它，否则分叉的是焦点会话。
   * `opts.worktreeIdentifier` 给了就先在会话所属项目下建 worktree（标识即目录名
   * `<项目>/.worktree/<标识>`，也是新分支名的一部分），再把分叉挂到新工作区上。
   */
  forkConversation: (
    upToMessageId?: string,
    opts?: { worktreeIdentifier?: string; worktreeName?: string },
    scope?: string | null,
  ) => Promise<void>;
  /**
   * 队列泵：把**`scope` 那条会话**（不传 = 活跃会话）队列里的下一条顶上来开跑。
   * 分屏时非焦点标签上的「继续发送」必须带上它。
   *
   * `opts.force` = 无视用户的手动暂停（队列头部的「启动 / 立即发送」）。
   * 失败暂停（`queuePausedReason`）不靠它解除 —— 现存逻辑本来就是「泵一次即复位」。
   */
  pump: (scope?: string | null, opts?: { force?: boolean }) => Promise<void>;
  /** WS 失效通知入口：等待未确认的本地队列操作后，安全合并服务端快照。 */
  refreshConversationQueue: (conversationId: string) => Promise<void>;
  /**
   * 后台子智能体收场（服务端事件）：把终态与结论回写到已加载会话的派活卡上。
   * 会话没加载就跳过 —— 下次打开会从服务端历史拿到已回写的消息。
   */
  applySubagentSettlement: (event: ConversationSubagentSettledEvent) => void;
  /**
   * 后台子智能体过程事件（服务端事件）：轮次已结束后继续实时追加到已加载会话的
   * 派活卡过程里（子智能体页面随之更新）。会话没加载就跳过，下次打开从服务端历史读。
   */
  applySubagentEvent: (event: ConversationSubagentEvent) => void;
  /**
   * 暂停 / 恢复队列自动发送（会话级，落 localStorage）。
   * 恢复时若本会话空闲且有存量，立刻顶下一条（点「启动」就得动起来）。
   */
  setQueuePaused: (paused: boolean, scope?: string | null) => void;
  /**
   * 真正发起一轮（`true` = 确实开跑了；`false` = 没连上 / 没选模型 / 建会话失败被拦下）。
   * `onStarted` 见 `send` 的说明 —— 由它一路透传进来。
   */
  runRound: (
    text: string,
    files?: UploadFileRef[],
    onStarted?: () => void,
    /** 发到哪条会话（`null` = 新对话页 → 建新会话）。语义同 `send` 的 `scope` */
    scope?: string | null,
    /** 新对话内容发起建会话的主区域标签身份；会话建好后仅此标签可接收它 */
    sourceTabKey?: string,
  ) => Promise<boolean>;
  /**
   * 带附件时允许空正文（files 非空即可发）；流式中 → 入队，本轮结束由泵自动发出。
   *
   * 返回 `true` = 这一轮**真的开跑了**（或已入队），`false` = 被本地守卫拦下、什么都没发。
   * 调用方（输入框）据此把草稿放回去 —— 拦下时本来就弹了错误提示，再把用户写的内容
   * 吃掉就更没道理了。
   *
   * `onStarted` 在「确认要发」的那一刻（乐观消息已落本地）回调一次：**草稿区里那些
   * 一次性资源（附件、引用）应该在这里才清**，而不是在提交那一刻 —— 提交时就清等于
   * 赌这一轮一定发得出去，赌输了用户连附件都得重新传一遍。
   */
  send: (
    text: string,
    files?: UploadFileRef[],
    onStarted?: () => void,
    /**
     * 发到哪个会话。语义与 `setChatTarget` 的 `scope` 一致，但这里 `null` 表示
     * **明确没有会话**（新对话页的 composer → 建一个新会话），不会回落焦点会话。
     *
     * 分屏下这是必须的：两个标签同时可见，用户在非焦点标签里发消息不能发到焦点会话上。
     */
    scope?: string | null,
    /** 新对话内容发起建会话的主区域标签身份；不传时不做来源绑定 */
    sourceTabKey?: string,
  ) => Promise<boolean>;
  /**
   * 运行中插话：活跃会话在跑 → 递服务端收件箱（agent 下一个工具步骤边界注入）；
   * 409 / 没在跑 → 回落普通发送。只有 内置会话支持（ACP 会话上服务端 400，
   * 这里把可用性判断留给命令面板的 `available`）。
   *
   * `files` 与 `text` 至少要有一个；附件随插话一起注入当前轮（回落普通发送时也带着）。
   */
  steer: (
    text: string,
    files?: UploadFileRef[],
    onStarted?: () => void,
    scope?: string | null,
  ) => Promise<boolean>;
  /** 撤回一条还没生效的插话（removed=false = 已消费；本地照移，等 user-injected 对账） */
  removeSteer: (messageId: string, scope?: string | null) => Promise<void>;
  /**
   * 重排插话（拖拽：把 `messageId` 挪到 `beforeId` 前面；`beforeId` 为空 = 挪到最后）。
   * 与队列的 `moveQueuedMessage` 同一套语义：本地立即生效（拖拽要跟手），
   * 服务端是**尽力而为**的补写。
   */
  moveSteer: (
    messageId: string,
    beforeId: string | null,
    scope?: string | null,
  ) => void;
  /** ↑↓ 按钮微调：`messageId` 这条相对挪 `delta` 位（-1 = 更早生效） */
  moveSteerBy: (
    messageId: string,
    delta: number,
    scope?: string | null,
  ) => void;
  /**
   * 立刻把一条还没发出去的插话发出去（行的 ➤）：与队列的 `sendQueuedMessage` 同款。
   *
   * 用户停止一轮（abort）后插话已经被服务端丢弃、这一轮也不在了，所以这里是
   * **以新一轮的普通消息发出去**（文本 + 附件一起）。会话进行中忽略（跑着时那颗钮禁用）。
   */
  sendSteer: (messageId: string, scope?: string | null) => void;
  /** 停当前会话这一轮（`scope` 语义同 `setChatTarget`；分屏时传本标签的会话） */
  stop: (scope?: string | null) => Promise<void>;
  /**
   * 停止**指定会话**当前正在跑的那一轮（必传 id，不依赖「谁是当前会话」）。
   *
   * 与 `stop` 的分工：`stop` 收 `scope`（不传 = 活跃会话），用于「当前会话」的停止按钮；
   * 而批量关标签这类场景关掉的多半**不是**活动标签，那里必须用这个 id 版把 id 明确写出来。
   * 关标签守卫（`ConversationTab`）就是拿它先停会话再放行关闭。
   */
  stopConversation: (conversationId: string) => Promise<void>;
  /**
    * 只停这一条 shell（工具卡头部那颗停止钮，命令在执行时命中它）。
   * 拿当前会话在跑那轮的 requestId + 该命令的 toolCallId 打
   * `POST /api/chat/command/stop`；服务端杀进程树，工具结果收尾成「（已中止）」，
   * Agent 同一回合继续。**不动整轮**（那叫 `stop`）。
   */
  stopCommand: (toolCallId: string, scope?: string | null) => Promise<void>;
  /** 把一条正在前台等待的命令 / 子智能体转到后台；返回是否已成功移交 */
  detachCommand: (toolCallId: string, scope?: string | null) => Promise<boolean>;

  // ---------- 审批 / 提问 ----------
  /**
   * `scope` 只用于「把审批卡从哪个会话的现场撤掉」——分屏时在非焦点标签点审批，
   * 卡片必须从那个会话消失，而不是从焦点会话消失。
   */
  resolveConfirm: (
    id: string,
    approved: boolean,
    optionId?: string,
    scope?: string | null,
  ) => Promise<void>;
  resolveFollowup: (
    toolCallId: string,
    answer: AskFollowupAnswer | null,
    scope?: string | null,
  ) => Promise<void>;
}
