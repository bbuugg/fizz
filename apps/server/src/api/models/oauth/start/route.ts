/**
 * 发起模型厂商 OAuth 登录：POST /api/models/oauth/start（body `{ providerId }`）
 *
 * 立即返回登录会话状态（含 `id`）；后续轮询 GET /api/models/oauth/sessions/:id。
 */
import { parseJsonBody, jsonError, describeError } from '@/app/api/_lib/auth'
import { modelOAuthLogins } from '@/lib/server/state'
import { findModelOAuthProvider, type ModelOAuthStartInput } from '@fizz/workspace/model-oauth'

export async function POST(request: Request): Promise<Response> {
  const input = await parseJsonBody<ModelOAuthStartInput>(request)
  if (!input) return jsonError(400, '请求体不是合法 JSON')
  const providerId = typeof input.providerId === 'string' ? input.providerId.trim() : ''
  if (!providerId) return jsonError(400, '缺少 providerId 字段')
  if (!findModelOAuthProvider(providerId)) {
    return jsonError(400, `不支持的 OAuth 厂商：${providerId}`)
  }
  try {
    return Response.json(modelOAuthLogins.start(providerId))
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
