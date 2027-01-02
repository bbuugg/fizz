/** 查询 OAuth 登录会话状态：GET /api/models/oauth/sessions/:id */
import { jsonError } from '@/app/api/_lib/auth'
import { modelOAuthLogins } from '@/lib/server/state'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params
  const state = modelOAuthLogins.get(id)
  if (!state) return jsonError(404, '登录会话不存在或已过期')
  return Response.json(state)
}
