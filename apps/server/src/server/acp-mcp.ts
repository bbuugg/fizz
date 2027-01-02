/** 会话选中的 MCP → ACP 连接配置。完整凭据只在服务端传给外部 agent。 */
import type { AcpMcpServer } from '@fizz/acp'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import type { AgentConversation } from '@fizz/workspace/conversation-types'
import { normalizeMcpTransport, type McpServerConfig } from '@fizz/mcp/types'

/** 追加用户消息后，只有原始历史仍是同一前缀且当前目标未变，才允许回查。 */
export function readableAcpHistory(
  live: Pick<AgentConversation, 'id' | 'workspaceId' | 'unifiedTimeline' | 'backend' | 'configId' | 'acpSessionId' | 'messages'> | undefined,
  prior: Pick<AgentConversation, 'id' | 'workspaceId' | 'messages'>,
  userMessage: AgentChatMessage, agentId: string, sessionId: string
): AgentChatMessage[] | undefined {
  if (!live?.unifiedTimeline || live.id !== prior.id || live.workspaceId !== prior.workspaceId ||
      live.backend !== 'acp' || live.configId !== agentId || live.acpSessionId !== sessionId ||
      live.messages.length !== prior.messages.length + 1 || live.messages.at(-1) !== userMessage ||
      !prior.messages.every((message, index) => message === live.messages[index])) return
  return prior.messages
}

export function acpMcpServers(
  servers: McpServerConfig[],
  mcpServerIds: string[] = []
): AcpMcpServer[] {
  const chosen = new Set(mcpServerIds)
  return servers.filter((server) => chosen.has(server.id)).flatMap((server): AcpMcpServer[] => {
    const type = normalizeMcpTransport(server.transport)
    // OAuth 凭据只在服务端保存与刷新，外部 Agent 进程拿不到也不该拿；第一版仅内置 Agent 支持
    if (type !== 'stdio' && server.auth === 'oauth') return []
    if (type === 'stdio') {
      const command = server.command?.trim()
      if (!command) return []
      return [{
        type,
        name: server.name,
        command,
        args: [...(server.args ?? [])],
        env: Object.entries(server.env ?? {}).map(([name, value]) => ({ name, value }))
      }]
    }
    const url = server.url?.trim()
    if (!url) return []
    return [{
      type,
      name: server.name,
      url,
      headers: Object.entries(server.headers ?? {}).map(([name, value]) => ({ name, value }))
    }]
  })
}
