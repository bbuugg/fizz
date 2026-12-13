/** 已登录用户管理验证器。业务校验失败用 400，避免触发客户端全局登出。 */
import type { TotpStatus } from '@fizz/contracts/agent-api'
import { authEnabled, verifiedSessionIds } from '@/lib/auth-jwt'
import { isPasswordHash, verifyPassword } from '@/lib/auth-password'
import { clientIpOf, createRateLimiter, rateLimitedResponse } from '@/lib/rate-limit'
import { totp } from '@/lib/server/auth-totp'
import { timingSafeEqual } from '@/lib/server/lib/http'

const headers = { 'cache-control': 'no-store' }
const fail = (error: string) => Response.json({ error }, { status: 400, headers })
const limiter = createRateLimiter({ max: 10, windowMs: 60_000 })

export function GET(request: Request): Response {
  const available = authEnabled()
  return Response.json({
    available, hasPassword: available && !!process.env.FIZZ_AUTH_PASS,
    canReplace: available && totp.canReplace(verifiedSessionIds.get(request)),
    enabled: available && totp.enabled, recoveryRemaining: available ? totp.remaining : 0
  } satisfies TotpStatus, { headers })
}

export async function POST(request: Request): Promise<Response> {
  const limit = limiter.hit(clientIpOf(request))
  if (!limit.allowed) return rateLimitedResponse(limit)
  const body = await request.json().catch(() => null) as Record<string, unknown> | null
  if (!body || typeof body !== 'object') return fail('无效的操作')
  const code = typeof body.code === 'string' ? body.code : ''
  const stored = process.env.FIZZ_AUTH_PASS
  if (!authEnabled() || !stored) return fail('请先设置登录密码')
  if (body?.action === 'confirm' && typeof body.id === 'string') {
    const result = totp.confirm(body.id, code, verifiedSessionIds.get(request))
    if (result === 'expired') return fail('设置已失效，请取消后重新开始')
    if (result === 'invalid') return fail('口令无效或已使用，请重试')
    return Response.json({ ok: true }, { headers })
  }
  const action = body?.action
  if (action !== 'bind' && action !== 'disable' && action !== 'regenerate') return fail('无效的操作')
  const revision = totp.revision
  const password = typeof body.password === 'string' ? body.password : ''
  const verified = isPasswordHash(stored) ? await verifyPassword(password, stored) : timingSafeEqual(password, stored)
  if (!verified || stored !== process.env.FIZZ_AUTH_PASS || revision !== totp.revision) return fail('密码验证失败')
  const label = new URL(request.url).hostname.replace(/:/g, '-').slice(0, 80) || 'Fizz'
  const result = totp.begin(action, label, code, verifiedSessionIds.get(request))
  return result ? Response.json(result, { headers }) : fail('口令无效或已使用，请重试')
}
