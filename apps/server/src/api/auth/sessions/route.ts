import { authEnabled, verifiedSessionIds } from '@/lib/auth-jwt'
import { loginSessions } from '@/lib/server/auth-totp'

const headers = { 'cache-control': 'no-store' }

export function GET(request: Request) {
  const current = verifiedSessionIds.get(request)
  return Response.json(authEnabled() ? loginSessions.list(current) : { sessions: [] }, { headers })
}

export async function POST(request: Request) {
  const current = verifiedSessionIds.get(request)
  const input = await request.json().catch(() => null) as { action?: unknown; id?: unknown } | null
  if (!authEnabled()) return Response.json({ sessions: [] }, { headers })
  if (current && !loginSessions.active(current)) return Response.json({ error: '请重新登录' }, { status: 401, headers })
  const action = input?.action
  if (action === 'all' || (current && (action === 'current' || action === 'others'))) {
    return Response.json(loginSessions.revoke({ action }, current), { headers })
  }
  if (action === 'one' && typeof input?.id === 'string' && input.id) {
    return Response.json(loginSessions.revoke({ action, id: input.id }, current), { headers })
  }
  return Response.json({ error: '无效的登录设备操作' }, { status: 400, headers })
}
