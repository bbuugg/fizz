/**
 * MCP server 工具清单与 OAuth 授权的 API DTO。
 * 类型真源在本包，前端一律 `import type` 引用。
 */
import type { McpOAuthStatus, McpToolInfo } from './types'

/** 单个 MCP server 的工具清单（`mcpServerTools` 的返回；连不上时 `errors` 里是原因） */
export interface McpServerToolsResult {
  infos: McpToolInfo[];
  errors: string[];
}

/** 发起 MCP OAuth 授权的结果：已授权（刷新成功）或需要打开浏览器完成授权 */
export interface McpOAuthStartResult {
  authorized: boolean;
  authorizationUrl?: string;
}

/** 某个 MCP server 的授权状态（`GET /api/mcp/servers/:id/oauth`） */
export type McpOAuthStatusResult = McpOAuthStatus;
