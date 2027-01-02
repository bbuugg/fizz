/**
 * ACP agent 配置 / 探测 / 进程诊断与 transcript 的 API DTO。
 * 类型真源在本包，前端一律 `import type` 引用（编译期擦除，不拖入协议实现）。
 */
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import type { ChatRunSummary } from '@fizz/agent'
import type { AcpModelOption, AcpAgentConfig } from './types'
import type { AcpProtocolVersion } from './protocol/types'

/** 新建 / 更新一个 ACP agent 配置（与桌面端 `AcpAgentConfig` 同一份类型） */
export type AcpAgentInput = {
  id?: string;
  name: string;
  /** 启动命令（会 spawn 成子进程，工作目录是会话所属工作区） */
  command: string;
  args?: string[];
  /**
   * 启动子进程时追加 / 覆盖的环境变量（其余继承服务端环境）。
   * 不传 = 沿用原有；传空对象 = 清空。
   */
  env?: Record<string, string>;
  /**
   * 新增时选的预设 id（`ACP_AGENT_PRESETS[].id`）。图标等「身份」信息认它，
   * 不认命令参数 —— 之后改命令 / 参数仍然是同一个 agent。不传 = 沿用原有。
   */
  preset?: string;
  /**
   * 走哪一版 ACP 协议：`v1`（stable，缺省）/ `v2`（draft）。不传 = 沿用原有，
   * 新建缺省 `v1`。v2 仍是 draft，命令要支持 `session/resume` 才能恢复既有会话。
   */
  protocolVersion?: AcpProtocolVersion;
  /** 模型清单（由模型选择器拉取并落盘；不传 = 沿用原有，空数组 = 探测过但没有模型） */
  models?: AcpModelOption[];
};

/**
 * 列表返回：与配置同形（历史上的 isDefault 已随「默认」概念移除）+ 一条**运行时探测值**。
 *
 * `imageInput`：这个 agent 收不收图片输入（`initialize` 里的
 * `agentCapabilities.promptCapabilities.image`）。它是**探测出来的、不落盘**，所以三态：
 * - `true` / `false` = 连过，agent 明确广告过；
 * - `undefined` = 还没连过（或用旧版本连的），前端的回形针按「乐观显示」处理。
 */
export type AcpAgentView = AcpAgentConfig & {
  imageInput?: boolean;
};

/**
 * `POST /api/acp/agents/:id/check` 的应答。
 *
 * 失败（起不来 / 拒绝握手）同样是 200：这次请求本身跑完了，`ok: false` + `error`
 * 才是检测结论；`agent` 里带着刚落盘的 `health`，界面直接替换那一行即可。
 */
export interface AcpAgentCheckResult {
  ok: boolean;
  /** 失败原因（成功时不带）；已压成一行并截断 */
  error?: string;
  /** 检测后的最新视图（含 health 与成功时刷新后的 models；失败时 health.detail 带命令 / 工作目录） */
  agent: AcpAgentView;
}

/** 一个常驻 ACP agent 进程（诊断用；GET /api/acp/sessions 的数组项） */
export interface AcpProcessInfo {
  agentId: string;
  conversationId: string;
  pid: number | null;
  /** agent 侧会话 id；还没建立会话时为 null */
  sessionId: string | null;
  /** 有一轮正在跑（空闲回收会跳过它） */
  running: boolean;
  /** 进程还活着（没退出 / 没被 kill） */
  alive: boolean;
  /** 距最近一次活动过了多久（毫秒） */
  idleMs: number;
  /** 这个进程从建立到现在多久（毫秒） */
  uptimeMs: number;
}

/** ACP 历史与其对应的运行态一同读取，避免把空闲全量回放当作运行中前缀再拼接。 */
export interface AcpTranscriptResult {
  messages: AgentChatMessage[];
  /** 缺省只用于兼容旧服务端；null 明确表示 messages 已包含全部完成轮次。 */
  run?: ChatRunSummary | null;
}
