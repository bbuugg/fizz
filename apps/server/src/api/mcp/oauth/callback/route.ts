/**
 * MCP OAuth 回调：浏览器授权完成后跳回这里。
 * GET /api/mcp/oauth/callback?code=...&state=...
 *
 * 鉴权白名单在 `app.ts` 的 `isPublicPath` 里放行（浏览器重定向带不了 Authorization 头）；
 * 安全性靠一次性 `state` 与待办记录绑定，不靠登录态。
 */
import {
  completeMcpOAuthFromCallback,
  mcpOAuthCallbackHtml
} from '@/lib/server/mcp-oauth'

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams
  const outcome = await completeMcpOAuthFromCallback(params)
  return new Response(mcpOAuthCallbackHtml(outcome), {
    status: outcome.ok ? 200 : 400,
    headers: { 'content-type': 'text/html; charset=utf-8' }
  })
}
