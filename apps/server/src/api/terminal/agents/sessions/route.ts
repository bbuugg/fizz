/**
 * 终端 CLI agent 运行时控制：
 * - GET  /api/terminal/agents/sessions        → 所有终端内 agent 实时状态
 * - POST /api/terminal/agents/sessions        → { terminalId, action: 'send'|'interrupt'|'stop', text? }
 */
import { agentRuntime } from '@/lib/server/terminal/agent-runtime'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function GET() {
  return Response.json(agentRuntime.listStatuses(), {
    headers: { 'Cache-Control': 'no-store' }
  })
}

export async function POST(request: Request) {
  const body = await parseJsonBody<{
    terminalId?: string
    action?: 'send' | 'interrupt' | 'stop'
    text?: string
  }>(request)
  if (!body?.terminalId || !body.action) return jsonError(400, '缺少 terminalId 或 action')
  if (body.action === 'send') {
    if (typeof body.text !== 'string' || !body.text) return jsonError(400, '缺少 text')
    const ok = await agentRuntime.send(body.terminalId, body.text)
    return ok ? Response.json({ ok }) : jsonError(404, '终端不存在或已结束')
  }
  if (body.action === 'interrupt') {
    const ok = agentRuntime.interrupt(body.terminalId)
    return ok ? Response.json({ ok }) : jsonError(404, '终端不存在或已结束')
  }
  if (body.action === 'stop') {
    const ok = agentRuntime.stop(body.terminalId)
    return ok ? Response.json({ ok }) : jsonError(404, '终端不存在或已结束')
  }
  return jsonError(400, '未知 action')
}
