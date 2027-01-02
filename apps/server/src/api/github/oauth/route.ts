/**
 * GitHub 凭据（T3 Code 同款）：
 * - GET    /api/github/oauth → GithubAuthStatus（来源 / 账号 / 可用入口，不含明文 token）
 * - PUT    /api/github/oauth → { token } 保存手填 token（SecretBox 加密）
 * - DELETE /api/github/oauth → 清除手填 token（不影响 GH_TOKEN / 本机 gh 登录）
 */
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import {
  clearGithubToken,
  getGithubAuthStatus,
  saveGithubToken
} from '@/lib/server/github-oauth'

export async function GET(): Promise<Response> {
  return Response.json(await getGithubAuthStatus())
}

export async function PUT(request: Request): Promise<Response> {
  const input = await parseJsonBody<{ token?: unknown }>(request)
  if (!input || typeof input.token !== 'string') {
    return jsonError(400, '请求体不是合法 JSON（缺少 token）')
  }
  try {
    return Response.json(await saveGithubToken(input.token))
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}

export async function DELETE(): Promise<Response> {
  return Response.json(await clearGithubToken())
}
