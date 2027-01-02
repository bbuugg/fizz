/** 服务端主动事件（/api/state WebSocket event 帧）类型。 */
import type { AgentConfirmRequest } from './types'
import type { SubagentRunStatus, DelegationStreamEvent, AskFollowupRequest } from './types'
import type { AgentStopReason, LoopStopInfo } from '@fizz/workspace/conversation-types'

// ============================================================================
// 服务端主动事件（`/api/state` WebSocket 的 `event` 帧）
// ============================================================================
//
// 与快照（`snapshot` 帧）是**两种东西**，不能互相替代：
// - 快照 = 「某个域现在的样子」。前端按 key 覆盖整份数据，连上时的 `init` 全量能自愈，
//   错过几帧无所谓（下一次推送就补上）。
// - 事件 = 「刚刚发生了什么」。**一次性**，错过就错过 —— 所以凡是「持续状态」
//   （谁在跑、有没有待办）除了走事件，还会在 `activeRuns` 快照里再落一遍（见
//   `lib/conversation-activity.ts`：事件管「立刻反应」，快照管「最终对得上」）。
//
// 走这条通道的是**对话生命周期**。原因：对话正文走 SSE，而 SSE 只发给**发起这一轮的那条
// 连接** —— 用户切到别的会话、换个标签页，就再没有人知道「有个会话在等我点头」。
// 事件是广播给所有连接的，于是任何一端都能实时更新会话状态（侧栏转圈 / 待办角标）、
// 在页面不可见时发系统通知。
//
// ⚠️ 这里**刻意不带流式正文**：一轮对话每秒几十帧文本，广播给所有连接纯属浪费带宽。
// 要看正文仍然走 SSE（`GET /api/chat/stream?requestId=` 接回现场，见 `chat-run.ts`）。

/** 每条对话事件都带的坐标：哪个会话、哪一轮、会话标题 */
interface ConversationEventBase {
  conversationId: string
  requestId: string
  /**
   * 会话标题：通知标题直接用它。
   *
   * 为什么不由前端去会话清单里查：事件到达时会话清单快照可能还没同步过来（新建的会话
   * 尤其如此），查不到就只能发一条没有标题的通知。
   */
  title: string
}

/** 一轮对话开跑（`POST /api/chat` 接受请求、建好 run 之后） */
export interface ConversationStartedEvent extends ConversationEventBase {
  type: 'conversation:started'
  startedAt: number
}

/** 一轮对话收尾（跑完 / 出错 / 被停）。服务端**落盘之后**才发，客户端收到即可去拉历史 */
export interface ConversationFinishedEvent extends ConversationEventBase {
  type: 'conversation:finished'
  finishReason: string
  /** 助手正文的第一段（服务端已截断），给通知当摘要；没有正文就没有这个字段 */
  excerpt?: string
  /** finishReason 是 error 时的原因 */
  error?: string
  /**
   * 被单轮步数上限截断（见 `AgentStopReason`）。通知文案据此换成「已用满 N 步上限」，
   * 否则用户只会收到一条像是正常跑完的摘要。
   */
  stopReason?: AgentStopReason
  loop?: LoopStopInfo
  /** 这一轮实际跑了多少步（只有 `stopReason` 存在时给） */
  steps?: number
  finishedAt: number
}

/** 待发送队列发生变化；客户端据此重读服务端权威队列。 */
export interface ConversationQueueChangedEvent {
  type: 'conversation:queue-changed'
  conversationId: string
}

/**
 * 后台子智能体已落定（完成 / 空结论 / 失败 / 被取消）。
 *
 * 后台任务活在所属轮次之后：那一刻 SSE 流已经收掉、助手消息也已落盘，所以由服务端
 * 直接回写会话消息，再广播这条事件让在线客户端同步派活卡的状态与结论。
 */
export interface ConversationSubagentSettledEvent {
  type: 'conversation:subagent-settled'
  conversationId: string
  toolCallId: string
  status: Exclude<SubagentRunStatus, 'running' | 'background'>
  /** 结论正文（正常完成时带） */
  result?: string
  taskId?: string
  durationMs?: number
  endedAt: number
}

/**
 * 后台子智能体的过程事件（轮次已落盘后继续运行的那一段）。
 *
 * 与 SSE 里的 `subagent-event` 同形：客户端折叠进派活卡 `delegation.parts`，子智能体页面
 * 实时追加过程输出。服务端同时批写进已落盘的派活卡，刷新后过程仍在。
 */
export interface ConversationSubagentEvent {
  type: 'conversation:subagent-event'
  conversationId: string
  toolCallId: string
  event: DelegationStreamEvent
}

/** 一个工具调用在等用户点头（内置工具审批与 ACP 权限共用） */
export interface ConversationConfirmEvent extends ConversationEventBase {
  type: 'conversation:confirm'
  confirm: AgentConfirmRequest
}

/** 审批有了答复（用户点的、别的标签页点的、超时自动拒的……都算） */
export interface ConversationConfirmResolvedEvent extends ConversationEventBase {
  type: 'conversation:confirm-resolved'
  confirmId: string
  approved: boolean
}

/** agent 在等用户回答一个问题（ask） */
export interface ConversationFollowupEvent extends ConversationEventBase {
  type: 'conversation:followup'
  followup: AskFollowupRequest
}

/** 提问有了答复（答复体走 HTTP 回服务端，这里只告诉各端「不用再等了」） */
export interface ConversationFollowupResolvedEvent extends ConversationEventBase {
  type: 'conversation:followup-resolved'
  followupId: string
  toolCallId: string
}

/**
 * 容器型项目里 agent 改了文件（`write` / `edit` 成功）。
 *
 * 只带 workspaceId：前端只需要知道「这个项目的文件变了、该刷预览了」，具体路径不参与
 * 决策（一次改多个文件也只刷一次）。容器内 Vite 镜像有 HMR，这个事件是给**没有 HMR 的
 * 项目**兜底的，前端按镜像的 `autoStart` 决定要不要理会。
 */
export interface ContainerFilesChangedEvent {
  type: 'container:files-changed'
  workspaceId: string
}

/**
 * 后台任务清单变了（起了 / 收场了 / 被取消了）。
 *
 * 只是一个**失效信号**：不带任务本体，收到就重新 `GET /api/background-tasks`。
 * 为什么不带：任务输出是高频的（一条 dev server 每秒几十行），把内容塞进事件等于把
 * 全局状态 WS 变成日志传输通道；而清单本身小，重拉一次比维护增量便宜得多。
 *
 * 生产方是登记表本身（`startBackgroundTask` 的启动与收场两处），所以不管是哪条路
 * 起的任务（会话里的 agent 命令、项目页的克隆），各端都能第一时间看到。
 */
export interface BackgroundTasksChangedEvent {
  type: 'backgroundTasks:changed'
}

/**
 * SSH 连接碰到一台还没信任的主机，服务端在验证阶段发出的确认请求。
 *
 * 走全局状态 WS 广播（`emitServerEvent`）到所有端，用户在对话框里点「拒绝 / 仅本次运行 /
 * 永久信任并保存」后，经 `POST /api/ssh/host-key-check` 把答复送回服务端解铃。
 *
 * 指纹只用于**展示**，权威比对在服务端用原始 host key 做；别拿这里的字段当比对真源。
 */
export interface SshHostKeyCheckEvent {
  type: 'ssh:host-key-check'
  /** 待决请求的 id，答复时原样带回 */
  id: string
  host: string
  port: number
  /** `SHA256:<base64 无填充>`，仅展示 */
  fingerprint: string
  /** 密钥算法（如 `ssh-ed25519`），仅展示 */
  algorithm: string
  /** 跳板链里标注「第 N/M 跳：user@host」，单跳为空 */
  hopLabel?: string
  /** 用户决策的截止时间（epoch ms）；超过则服务端按拒绝处理 */
  expiresAt?: number
}

/** 主机密钥确认有了答复（用户点的 / 别的标签页点的 / 超时自动拒的都算），各端据此关闭对话框 */
export interface SshHostKeyCheckResolvedEvent {
  type: 'ssh:host-key-check-resolved'
  id: string
  approved: boolean
  reason?: 'rejected' | 'timeout' | 'mismatch' | 'cancelled'
}

/**
 * 外部 Agent 经 `fizz-browser` MCP 成功执行一次浏览器工具。
 *
 * 为什么不由前端监听 SSE `tool-result` 的工具名：外部 ACP Agent（如 CodeBuddy）
 * 可能把 MCP 调用包装成 `DeferExecuteTool`，真实工具名只藏在入参里，前端按顶层
 * 工具名判定会漏掉。服务端在 `browser-mcp.ts` 真正执行成功后直接广播这条事件，
 * 前端据此自动挂出对应会话的浏览器面板（外壳仍有会话 / 开关 / 已安装三道闸）。
 */
export interface BrowserActiveEvent {
  type: 'browser:active'
  conversationId: string
}

/**
 * 插件服务端半经 `ctx.stream.emit(event, data)` 广播的事件。
 *
 * 走全局状态 WS 下发到所有端（web / desktop IPC 桥 / mobile 同一条通道），插件前端半用
 * `ctx.subscribe(event, handler)` 按 pluginId + event 过滤。事件不落盘、不重放。
 */
export interface PluginEvent {
  type: 'plugin-event'
  pluginId: string
  event: string
  data: unknown
  at: number
}

/** 全局状态 WS 上广播的瞬时事件（生产方：`lib/server/state.ts` 的 `emitServerEvent`） */
export type ServerEvent =
  | ConversationStartedEvent
  | ConversationFinishedEvent
  | ConversationQueueChangedEvent
  | ConversationSubagentEvent
  | ConversationSubagentSettledEvent
  | ConversationConfirmEvent
  | ConversationConfirmResolvedEvent
  | ConversationFollowupEvent
  | ConversationFollowupResolvedEvent
  | ContainerFilesChangedEvent
  | BackgroundTasksChangedEvent
  | SshHostKeyCheckEvent
  | SshHostKeyCheckResolvedEvent
  | BrowserActiveEvent
  | PluginEvent
