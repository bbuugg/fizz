/** 定时任务（TaskTrigger）与运行记录类型。 */
import type { AgentBackend, AiPermissionMode, AiReasoningEffort } from './model-settings'
import type { BrowserSettings } from './browser-types'

// ============================================================================
// 定时任务

/** 命令 / 脚本的永久执行记录；存于工作区 .fizz/trigger-runs，与任务规则的生命周期独立。 */
export interface TriggerRunRecord {
  id: string
  triggerId: string
  triggerName: string
  workspaceId: string
  source: 'manual' | 'schedule'
  startedAt: number
  finishedAt?: number
  status: 'running' | 'done' | 'failed' | 'canceled' | 'timeout' | 'interrupted'
  action: Exclude<TaskTriggerAction, { type: 'conversation' }>
  cwd: string
  command?: string
  exitCode?: number | null
  reason?: string
  error?: string
  logBytes: number
  logTruncated: boolean
}

export interface TriggerRunLog {
  at: number
  stream: 'stdout' | 'stderr' | 'system'
  text: string
}

export type TriggerRunSummary = Pick<TriggerRunRecord,
  'id' | 'triggerId' | 'triggerName' | 'workspaceId' | 'source' | 'startedAt' | 'finishedAt' | 'status'>

export interface TriggerRunPage {
  runs: TriggerRunSummary[]
  nextCursor?: string
}

export interface TriggerRunLogPage {
  run: TriggerRunRecord
  logs: TriggerRunLog[]
  /** 下一页 JSONL 字节偏移；列表不携带日志。 */
  nextOffset: number
  hasMore: boolean
}
// ============================================================================
//
// 定时任务与「工作区 + 会话」**并列**但**不共用**：它只是一条「什么时候该起一个会话」的
// 规则，落盘在 `CoreData.taskTriggers`，派发时仍然是普通会话（agent 跑在宿主机上）。

/**
 * 一条「什么时候执行动作」的规则 —— 定时任务。
 *
 * 为什么要有它：会话原本**只能由人发起**，人一离开浏览器，agent 就只会等、不会动。
 * 定时任务补上的是「自己会跑起来」的那一半。
 *
 * 到点后由服务端自带的调度器（`apps/server/src/server/scheduler.ts`，进程内 cron）
 * 调度：cron 轮询到点 / at 定时器到点。
 * 对话动作创建真实会话；命令 / 脚本由宿主后台任务执行，均不起容器任务。
 *
 * 只有 `cron` 与 `at` 两种来源；`manual` / `webhook` 已退场，老记录里的残留字段
 * （如 `slug`）不再写入也不再读取。
 */
export interface TaskTrigger {
  id: string
  /**
   * 绑定的工作区（`AgentWorkspace.id`）。
   *
   * **必填**：定时任务触发时会在这个工作区里起会话、写文件，归属必须在保存时明确。
   */
  workspaceId: string
  /** 展示名 */
  name: string
  /** 定时表达式：分 时 日 月 周（5 段，空格分隔）。由调度器按 cron 轮询调度 */
  cron?: string
  /** 一次性触发时刻（毫秒时间戳）；过了就禁用。与 `cron` 二选一 */
  at?: number
  /** 触发时交给 agent 的模板（需求原文 + 可选的模型绑定） */
  template: TaskTriggerTemplate
  /** 缺省仍是旧版的对话动作，不改变已有模板语义。 */
  action?: TaskTriggerAction
  /** 最近一次宿主后台执行；进程重启后日志可能已回收。 */
  lastBackgroundTaskId?: string
  /** 是否启用；关掉后调度器不再触发它，但记录保留 */
  enabled: boolean
  createdAt: number
  /** 上一次实际触发的时刻；null = 还没触发过（界面据此显示「等待首次触发」） */
  lastTriggeredAt?: number
  /** 上一次触发起出来的**会话** id，便于回看这一轮跑成什么样 */
  lastConversationId?: string
  /**
   * **每一轮**触发起出来的会话 id（最新在前，去重，不截断）。
   *
   * 与 `lastConversationId` 的区别：那个只留最后一条，是「上次跑成什么样」的快捷入口；
   * 这个要回答「它一共跑过几次、每次跑出来什么」—— 定时任务管理页据此列出全部历史会话，
   * 点一条直接打开。
   *
   * 保留**全部**（不设上限）：这是用户能回看自己任务的唯一索引，砍掉就永久找不回来了。
   * 会话本身被删掉时这里不清理（删会话是另一端的事），界面按现存会话过滤，
   * 找不到的显示「已被删除」。
   *
   * 存量任务没有这个字段 = 没记录过历史（只有 `lastConversationId` 那一条可看）。
   */
  conversationIds?: string[]
}

/** 自动化执行动作。命令 / 脚本必须由用户明确授权为完全访问。 */
export type TaskTriggerAction =
  | { type: 'conversation' }
  | { type: 'command'; command: string; timeoutMs: number; authorized: true }
  | {
      type: 'script'
      path: string
      interpreter: 'bash' | 'python' | 'node' | 'powershell'
      args: string[]
      timeoutMs: number
      authorized: true
    }

/**
 * 定时任务的「交给 agent 什么」模板。
 *
 * 历史上这里曾有 `permission` / `agentConfigId` / `baseBranch`（容器任务时代），已停用：
 * 老记录里的残留字段会被忽略。
 */
export interface TaskTriggerTemplate {
  /** 需求原文 —— 触发时作为用户消息发给 agent */
  prompt?: string
  /**
   * 触发会话的工具权限档（缺省 = `full`）。
   *
   * ⚠️ 无人值守语义：`confirm` 档要靠用户点「允许」才放行写操作，而定时任务跑的时候
   * 旁边通常没人 —— `guardWrite` 等不到答复就会**按拒绝处理**，任务会「什么都没干、
   * 也没报错」地结束。所以表单里选 `confirm` 会给出警告，调度器**不会**替用户改档。
   * `readonly` 适合「只看一眼、汇报状态」的任务。
   *
   * ⚠️ `acp` 后端没有「只读档」这套工具级语义，它的等价物是会话上的
   * `acpPermissionMode`：调度器按**这一档**推出来 —— `full` → `allow`（自动放行 agent
   * 发来的权限请求），其余 → `confirm`（等不到人答复，按 fail-closed 拒绝）。
   */
  permissionMode?: AiPermissionMode

  /**
   * 触发会话用哪个后端：`builtin`（内置模型，缺省）或 `acp`（外部 Agent）。
   *
   * 与手动新建会话同义 —— 选模型时选的就是「哪个后端 + 哪个配置」，所以它和下面那对
   * `configId` / `modelId` 是**一起**决定「拿什么跑这一轮」的。存量记录没有这个字段 =
   * `builtin`（那时只支持内置模型）。
   */
  backend?: AgentBackend

  /**
   * 触发会话用哪份配置，语义随 `backend` 变：
   * - `builtin`：`AiModelConfig.id`，且**必须**与 `modelId` 一起给出（选模型时就是
   *   「配置 · 模型」一对）：缺了就是没选，调度器会拒跑并报一句人话，
   *   **不存在**「回退到清单第一份可用配置」的隐式兜底；
   * - `acp`：`AcpAgentConfig.id`（外部 agent）。会话建好后**锁定**，与手动会话一样
   *   不能换 agent（要换就改这条定时任务、让它下次触发新建会话）。
   */
  configId?: string
  /**
   * 进一步记住用哪个上游模型：
   * - `builtin`：该配置下选中的模型（`AiModelConfig.models` 的一项，必选）；
   * - `acp`：agent 自己广告的模型值（`AcpAgentConfig.models[].value`，可省 ——
   *   省 = 用 agent 自己的默认，与手动会话的「跟随 agent 默认」同一套语义）。
   *   这个值在 agent 升级后可能失效：调度器发现它不在 agent 当前广告的清单里时
   *   **只打一行警告并按 agent 默认跑**，不拒跑（模型是可选绑定，不是用户配置被删）。
   */
  modelId?: string
  /**
   * 内置 Agent 这一轮用多强的思考（缺省 = off，见 `AiReasoningEffort`）。
   *
   * 与 `AgentConversation.reasoningEffort` **同一个字段、同一套语义**：调度器建会话时
   * 原样落到会话上，之后每轮由 `chat-turn` 读会话上那一档 —— 定时任务与手动会话走的是
   * 同一条装配路径，不该有第二套「思考强度」。
   *
   * 外部 Agent（ACP）**不读**它：思考档由 agent 的 `thought_level` 配置提供，
   * 所以表单里那颗滑块只在目标是内置模型时出现，切到 ACP 时也不会写这个字段。
   */
  reasoningEffort?: AiReasoningEffort
  /**
   * 触发时会话挂上哪些 MCP server（`McpServerConfig.id` 的列表）。
   *
   * 与会话级 `AgentConversation.mcpServerIds` 同义 —— 触发跑的就是普通会话，这里只是
   * 把「选哪几个 MCP」预先记在定时任务上。空 / 缺省 = 一个都不挂。已被删除的 id 由
   * 运行链路（chat-turn）按现存配置剔掉，不会连不存在的 server。
   */
  mcpServerIds?: string[]
  /**
   * 触发会话的浏览器工具偏好（开关），**缺省 = 关**（`DEFAULT_BROWSER_SETTINGS`）。
   *
   * 为什么定时任务也需要它：`browser_*` 工具跑在**服务端**（用服务端那台机器的
   * 内置 headless shell），不依赖用户面前的窗口 —— 无人值守的任务照样能开网页、
   * 抓数据。触发时原样落到会话的 `AgentConversation.browserSettings` 上，
   * 之后走的是与手动会话完全相同的那条装配路径（`chat-turn.ts`）。
   */
  browserSettings?: BrowserSettings
}

/**
 * 新建 / 更新定时任务的入参（`POST /api/task-triggers`）。
 *
 * 与存储形状 `TaskTrigger` 分开，是因为 `id` / `createdAt` 由服务端给，
 * `lastTriggeredAt` 等回执字段由调度器写 —— 客户端都不该带。
 */
export interface TaskTriggerInput {
  /** 带 id = 更新那条；不带 = 新建 */
  id?: string
  /** 绑定的工作区（必填：定时任务必须落在某个项目里） */
  workspaceId: string
  name: string
  cron?: string
  at?: number
  template?: TaskTriggerTemplate
  action?: TaskTriggerAction
  enabled?: boolean
}
