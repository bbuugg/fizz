/**
 * 保活终端手动结束：
 * - DELETE /api/terminal/sessions?terminalId=... → 结束单条主机 / 本机保活终端
 *
 * 会话侧栏终端有自己的按会话校验接口（DELETE /api/conversations/:id/terminals），
 * 这里只允许结束不属于会话的主机终端，避免绕过会话归属校验。
 */
import { terminalSessions } from '@/lib/server/terminal/persistent'
import { jsonError } from '@/app/api/_lib/auth'

export function GET() {
  return Response.json(terminalSessions.details(), { headers: { 'Cache-Control': 'no-store' } })
}

export async function PATCH(request: Request) {
  const body = await request.json().catch(() => null)
  if (typeof body?.id !== 'string' || typeof body.label !== 'string') return jsonError(400, '无效的终端名称')
  if (!terminalSessions.rename(body.id, body.label)) return jsonError(404, '终端已结束或已过期')
  return Response.json({ ok: true })
}

export async function DELETE(request: Request) {
  const terminalId = new URL(request.url).searchParams.get('terminalId')
  if (!terminalId) return jsonError(400, '缺少 terminalId')
  return Response.json({ closed: terminalSessions.closeHostTerminal(terminalId) })
}
