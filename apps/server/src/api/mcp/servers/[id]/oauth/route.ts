/**
 * 某个 MCP server 的 OAuth 状态 / 注销。
 * GET    /api/mcp/servers/:id/oauth → { authorized, needsReauth? }
 * DELETE /api/mcp/servers/:id/oauth → 清掉该 server 的全部 OAuth 记录，返回最新列表
 */
import { domain } from '@/lib/server/state'
import { jsonError } from '@/app/api/_lib/auth'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params
  if (!domain.listMcpServers().some((server) => server.id === id)) {
    return jsonError(404, 'MCP server 不存在')
  }
  return Response.json(domain.getMcpOAuthStatus(id))
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params
  if (!domain.listMcpServers().some((server) => server.id === id)) {
    return jsonError(404, 'MCP server 不存在')
  }
  return Response.json(domain.revokeMcpOAuth(id))
}
