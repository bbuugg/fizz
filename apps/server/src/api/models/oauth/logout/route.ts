/** 退出模型厂商 OAuth 登录：POST /api/models/oauth/logout（body `{ providerId }`） */
import { parseJsonBody, jsonError, describeError } from '@/app/api/_lib/auth'
import { domain } from '@/lib/server/state'
import { findModelOAuthProvider, type ModelOAuthLogoutInput } from '@fizz/workspace/model-oauth'

export async function POST(request: Request): Promise<Response> {
  const input = await parseJsonBody<ModelOAuthLogoutInput>(request)
  if (!input) return jsonError(400, '请求体不是合法 JSON')
  const providerId = typeof input.providerId === 'string' ? input.providerId.trim() : ''
  if (!findModelOAuthProvider(providerId)) {
    return jsonError(400, `不支持的 OAuth 厂商：${providerId || '空'}`)
  }
  try {
    domain.revokeModelOAuthCredential(providerId)
    return Response.json(domain.listModelOAuthProviders())
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
