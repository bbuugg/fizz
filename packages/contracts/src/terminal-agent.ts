/**
 * 终端内的 CLI 智能体（Orca 式轻量集成）契约。
 *
 * 终端 PTY 是通用载体：任何 CLI agent 都跑在终端里，Fizz 通过注入的终端身份、
 * 托管 hook 回调与 OSC 7501 协议观测它的状态，并在终端标签上展示。
 */

export type TerminalAgentState = 'idle' | 'working' | 'waiting' | 'done' | 'error'

/** 一条终端内 CLI agent 的实时状态（state-ws 的 `terminalAgents` 快照域） */
export interface TerminalAgentStatus {
  signalSource?: 'hook' | 'osc' | 'idle'
  initializing?: boolean
  terminalId: string
  agentId: string
  agentName: string
  state: TerminalAgentState
  /** Hook / OSC 明确报告等待交互，不能当作输出空闲。 */
  waitingForInput?: boolean
  /** 同一终端内 CLI 退出再启动时更换，即使 agentId 相同。 */
  instanceId?: string
  prompt?: string
  tool?: string
  model?: string
  message?: string
  sessionId?: string
  conversationId?: string
  workspaceId?: string
  /** 终端里是否仍有 CLI agent 进程在运行；agent 退出回到 shell 后为 false（缺省按 true） */
  active?: boolean
  /** agent 进程退出时刻（毫秒） */
  exitedAt?: number
  updatedAt: number
}

/** 预设是协议适配身份；id 是用户配置身份，同一预设可以有多个实例。 */
export interface CliAgentConfig {
  id: string
  name: string
  description?: string
  preset?: string
  enabled: boolean
  allowDelegation: boolean
  launchMode: 'auto' | 'path' | 'custom'
  command: string
  args: string[]
  searchDirs?: string[]
  promptMode: 'arg' | 'flag' | 'template' | 'terminal-input' | 'none'
  promptFlag?: string
  completionMode: 'auto' | 'hook' | 'osc' | 'idle' | 'exit'
  idleTimeoutMs?: number
  inputDelayMs?: number
}

export interface CliAgentView extends CliAgentConfig {
  builtin: boolean
  overridden: boolean
  installed: boolean
  path?: string
  envKeys: string[]
}

export type CliAgentAction =
  | { action: 'refresh' }
  | { action: 'remove'; id: string }
  | { action: 'toggle'; id: string; enabled: boolean }
  | { action: 'files'; directory: string }
  | { action: 'save' | 'test'; config: CliAgentConfig; create?: boolean; env?: Record<string, string | null> }

export interface CliAgentActionResult {
  path?: string
  version?: string
  files?: string[]
}

/** CLI agent 目录项（GET /api/terminal/agents；`installed` / `path` 是运行时探测值） */
export interface CliAgentCatalogEntry {
  enabled?: boolean
  allowDelegation?: boolean
  id: string
  name: string
  description?: string
  command: string
  args: string[]
  resumeArgs?: string[]
  /** 是否已在本机 PATH 上检测到 */
  installed?: boolean
  path?: string
  /** 是否支持 ACP 协议（可同时接进结构化聊天） */
  acp?: boolean
}

/** 终端 hook 上报的事件体（POST /api/agent-hooks/:terminalId） */
export interface AgentHookEventInput {
  event: 'prompt' | 'working' | 'tool' | 'waiting' | 'idle' | 'done' | 'error' | 'agent-exit'
  /** agent 进程退出码（仅 agent-exit 有意义） */
  exitCode?: number
  /** 可选：让 hook 自己声明是哪一个 agent（没声明时按终端环境里的 FIZZ_AGENT_ID） */
  agentId?: string
  agentName?: string
  prompt?: string
  tool?: string
  model?: string
  message?: string
  sessionId?: string
}

/** 启动 CLI agent 终端的请求体（POST /api/terminal/agents/launch） */
export interface CliAgentLaunchInput {
  agentId: string
  workspaceId: string
  conversationId?: string
  terminalId?: string
  cwd?: string
  /** 可选首条 prompt（以命令行参数传给它） */
  prompt?: string
}
