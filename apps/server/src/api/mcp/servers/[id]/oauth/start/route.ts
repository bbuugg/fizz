/**
 * 发起 MCP OAuth 授权。
 * POST /api/mcp/servers/:id/oauth/start  { force?: boolean }
 *
 * 返回 `{ authorized: true }`（已有 token 且不强制 / 刷新成功）或
 * `{ authorized: false, authorizationUrl }`（由前端打开系统浏览器）。
 */
import { domain } from '@/lib/server/state'
import { describeError, jsonError } from '@/app/api/_lib/auth'
import { startMcpOAuthFlow } from '@/lib/server/mcp-oauth'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params
  const server = domain.listMcpServers().find((item) => item.id === id)
  if (!server) return jsonError(404, 'MCP server 不存在')

  let force = false
  const raw = await request.text()
  if (raw.trim()) {
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return jsonError(400, '请求体不是合法 JSON')
    }
    if (body && typeof body === 'object' && !Array.isArray(body) && 'force' in body) {
      const value = (body as { force?: unknown }).force
      if (typeof value !== 'boolean') return jsonError(400, 'force 必须是布尔值')
      force = value
    }
  }

  try {
    return Response.json(await startMcpOAuthFlow(server, request, force))
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
