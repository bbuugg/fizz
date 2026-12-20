/** 第二步只接受密码验证产生的短期挑战。失败不签发 JWT。 */
import { authEnabled } from '@/lib/auth-jwt'
import { loginSessions, totp } from '@/lib/server/auth-totp'
import { clientIpOf, createRateLimiter, getLoginRateLimiter, rateLimitedResponse } from '@/lib/rate-limit'

const limiter = createRateLimiter({ max: 10, windowMs: 60_000 })

export async function POST(request: Request): Promise<Response> {
  const ip = clientIpOf(request)
  const limit = limiter.hit(ip)
  if (!limit.allowed) return rateLimitedResponse(limit)
  const body = await request.json().catch(() => null) as { challenge?: unknown; code?: unknown } | null
  const sessionId = crypto.randomUUID()
  const result = authEnabled() && typeof body?.challenge === 'string' && typeof body.code === 'string'
    ? totp.finishLogin(body.challenge, body.code, sessionId)
    : 'expired'
  const headers = { 'cache-control': 'no-store' }
  if (result !== 'ok') {
    const error = result === 'expired' ? '验证已失效，请重新登录' : '口令无效或已使用，请重试'
    return Response.json({ code: result, error }, { status: 401, headers })
  }
  limiter.reset(ip)
  getLoginRateLimiter().reset(ip)
  return Response.json({ token: await loginSessions.issue(request, sessionId), canReplace: totp.canReplace(sessionId) }, { headers })
}
