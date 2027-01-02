/** 取消等待中的 OAuth 登录：POST /api/models/oauth/sessions/:id/cancel */
import { jsonError } from '@/app/api/_lib/auth'
import { modelOAuthLogins } from '@/lib/server/state'

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params
  if (!modelOAuthLogins.get(id)) return jsonError(404, '登录会话不存在或已过期')
  modelOAuthLogins.cancel(id)
  return Response.json({ ok: true })
}
