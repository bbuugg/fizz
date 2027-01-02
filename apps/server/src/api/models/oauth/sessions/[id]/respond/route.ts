/**
 * 回答 OAuth 登录过程中的交互提问：POST /api/models/oauth/sessions/:id/respond
 * body `{ value: string }`（select 传选项 id；text / manual_code 传输入文本，可为空串）
 */
import { parseJsonBody, jsonError } from '@/app/api/_lib/auth'
import { modelOAuthLogins } from '@/lib/server/state'
import type { ModelOAuthRespondInput } from '@fizz/workspace/model-oauth'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params
  const input = await parseJsonBody<Omit<ModelOAuthRespondInput, 'id'>>(request)
  if (!input) return jsonError(400, '请求体不是合法 JSON')
  if (typeof input.value !== 'string') return jsonError(400, 'value 必须是字符串')
  if (!modelOAuthLogins.get(id)) return jsonError(404, '登录会话不存在或已过期')
  if (!modelOAuthLogins.respond(id, input.value)) {
    return jsonError(409, '当前没有等待答复的登录提问')
  }
  return Response.json({ ok: true })
}
