/**
 * 终端 CLI agent 托管 hook 回调：`POST /api/agent-hooks/:terminalId`。
 *
 * 不走用户 JWT（hook 是终端里的 CLI 子进程发起的），改用 PTY 启动时注入的
 * `FIZZ_AGENT_HOOK_TOKEN`（请求头 `x-fizz-hook-token` 或 `?token=`）做逐终端鉴权。
 * 路由在 app.ts 的 `isPublicPath` 中放行，鉴权完全在本文件内完成。
 */
import type { AgentHookEventInput } from '@fizz/contracts'
import {
  applyTerminalHookEvent,
  verifyTerminalHookToken
} from '@/lib/server/terminal/agent-status'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

type Context = { params: Promise<{ terminalId: string }> }

export async function POST(request: Request, { params }: Context) {
  const { terminalId } = await params
  const token =
    request.headers.get('x-fizz-hook-token') ??
    new URL(request.url).searchParams.get('token') ??
    undefined
  if (!verifyTerminalHookToken(terminalId, token ?? undefined)) {
    return jsonError(401, '无效的终端 hook token')
  }
  const input = await parseJsonBody<AgentHookEventInput>(request)
  if (!input || typeof input.event !== 'string') return jsonError(400, '缺少 event')
  const status = applyTerminalHookEvent(terminalId, input)
  return Response.json({ ok: true, status })
}
