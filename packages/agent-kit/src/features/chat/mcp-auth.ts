/**
 * 会话已选 MCP 里需要 OAuth 授权的那些 server（输入框上方提示条的判据）。
 *
 * 放到独立模块是为了能在 node 环境直接单测（组件本身需要 DOM）。
 */
import type { McpServerView } from '@fizz/mcp/types'

export function selectedMcpServersNeedingAuth(
  servers: readonly McpServerView[],
  selectedIds: readonly string[]
): McpServerView[] {
  return selectedIds.flatMap((id) => {
    const server = servers.find((item) => item.id === id)
    if (!server) return []
    return server.auth === 'oauth' && !server.oauth?.authorized ? [server] : []
  })
}
