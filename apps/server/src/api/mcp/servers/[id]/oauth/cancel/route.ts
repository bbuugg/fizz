/**
 * 取消正在等待的 MCP OAuth 授权：清掉服务端的待办 state（之后旧回调会按「已失效」拒绝）。
 * POST /api/mcp/servers/:id/oauth/cancel → { ok: true }
 */
import { domain } from '@/lib/server/state'
import { jsonError } from '@/app/api/_lib/auth'

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params
  if (!domain.listMcpServers().some((server) => server.id === id)) {
    return jsonError(404, 'MCP server 不存在')
  }
  domain.clearMcpOAuthPending(id)
  return Response.json({ ok: true })
}
