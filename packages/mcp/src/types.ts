/**
 * @fizz/mcp 的领域类型：MCP server 配置与工具信息。
 * 类型真源在本包，前端一律 `import type` 引用。
 */

/** MCP 的传输方式：`stdio` 本地子进程，`http` Streamable HTTP，`sse` 旧版 HTTP+SSE。 */
export type McpTransport = 'stdio' | 'http' | 'sse'

/**
 * `http` / `sse` 的鉴权方式：`none`（缺省，仅静态请求头）或 `oauth`（浏览器 OAuth 授权）。
 * token 不进配置对象，只存在服务端加密存储里；前端只看状态。
 */
export type McpAuthMode = 'none' | 'oauth'

/** 只需要「能连上」的那部分字段（探测工具清单时不必给 id）。 */
export type McpServerTarget = Pick<
  McpServerConfig,
  'name' | 'transport' | 'command' | 'args' | 'env' | 'url' | 'headers' | 'auth'
>

/**
 * MCP（Model Context Protocol）server 的配置。
 *
 * ⚠️ 这里**没有** `enabled`：是否启用是**会话级**的选择（`AgentConversation.mcpServerIds`），
 * 不是配置本身的属性。配了 = 可以被某个会话选中；某个会话选没选它，由那个会话自己决定。
 *
 * **按传输方式分两组字段**，只有对应那组会被读到：
 * - `stdio`：`command` + `args` + `env`（本地拉起的子进程）
 * - `http` / `sse`：`url` + `headers`（远端服务）
 *
 * `transport` 是**可选**的：存量配置里没有这个字段，一律当 `stdio`（用
 * `normalizeMcpTransport` 归一，别直接判 `=== 'stdio'`）。
 */
export interface McpServerConfig {
  id: string
  name: string
  /** 缺省 = `stdio`（兼容存量配置） */
  transport?: McpTransport
  /** `stdio` 专用：启动命令 */
  command?: string
  /** `stdio` 专用：启动参数 */
  args?: string[]
  /** `stdio` 专用：环境变量 */
  env?: Record<string, string>
  /** `http` / `sse` 专用：服务地址 */
  url?: string
  /** `http` / `sse` 专用：附加请求头（如 `Authorization`） */
  headers?: Record<string, string>
  /** `http` / `sse` 专用：鉴权方式；缺省 = `none`（只用 `headers`） */
  auth?: McpAuthMode
}

/** 某个 OAuth MCP server 的授权状态（服务端派生，不含任何 token / 凭据） */
export interface McpOAuthStatus {
  /** 已保存 token，且最近一次没有刷新失败 */
  authorized: boolean
  /** 已有 token 但最近一次刷新 / 调用被拒，需要用户重新授权 */
  needsReauth?: boolean
}

/** 客户端可见的 MCP server 视图：配置 + 派生的 OAuth 状态 */
export interface McpServerView extends McpServerConfig {
  oauth?: McpOAuthStatus
}

/** 待完成的 OAuth 授权（回调按 state 校验并找回 server） */
export interface McpOAuthPending {
  state: string
  redirectUrl: string
  startedAt: number
}

/** 归一化鉴权方式：老配置没有 `auth`，一律视为 `none`。 */
export function normalizeMcpAuthMode(auth?: McpAuthMode): McpAuthMode {
  return auth === 'oauth' ? 'oauth' : 'none'
}

export interface McpToolInfo {
  serverName: string
  name: string
  description?: string
}

/**
 * 归一化后的 MCP 工具结果内容块。上游 `@playwright/mcp` 的截图是 image 块，
 * 内置浏览器桥接与 hosted MCP 出口都认这一份，不各自解析 SDK 的 ContentBlock。
 */
export type McpContentPart =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'audio'; data: string; mimeType: string }
  | {
      type: 'resource'
      resource:
        | { uri: string; mimeType?: string; text: string }
        | { uri: string; mimeType?: string; blob: string }
    }
  | {
      type: 'resource-link'
      uri: string
      name?: string
      description?: string
      mimeType?: string
    }

/** 上游 MCP 工具清单里桥接层需要的那部分字段（inputSchema 原样透传，不做兼容改写）。 */
export interface McpToolDefinition {
  name: string
  title?: string
  description?: string
  inputSchema: Record<string, unknown>
  annotations?: {
    title?: string
    readOnlyHint?: boolean
    destructiveHint?: boolean
    idempotentHint?: boolean
    openWorldHint?: boolean
  }
}

export interface McpToolCallResult {
  content: McpContentPart[]
  isError: boolean
  structuredContent?: unknown
}

/**
 * 保存 MCP server 的入参（带 id = 更新，不带 = 新建）。
 * 领域层 / 客户端 API / 前端 store 共用这一份，别各写一遍再慢慢跑偏。
 */
export type McpServerInput = { id?: string } & Omit<McpServerConfig, 'id'>

/** 归一化传输方式：老配置没有 `transport`，一律视为 `stdio`。 */
export function normalizeMcpTransport(transport?: McpTransport): McpTransport {
  return transport === 'http' || transport === 'sse' ? transport : 'stdio'
}

/** 这个 server 是不是走子进程（决定 UI 显示命令还是 URL）。 */
export function isStdioMcpServer(server: { transport?: McpTransport }): boolean {
  return normalizeMcpTransport(server.transport) === 'stdio'
}

/** 一行摘要，给列表项 / 下拉菜单 / 删除确认用：`npx -y foo` 或 `https://…/mcp`。 */
export function mcpServerSummary(server: {
  transport?: McpTransport
  command?: string
  args?: string[]
  url?: string
}): string {
  if (!isStdioMcpServer(server)) return server.url ?? ''
  return [server.command ?? '', ...(server.args ?? [])].join(' ').trim()
}
