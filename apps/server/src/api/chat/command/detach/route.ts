/**
 * 单条命令 / 子智能体转到后台：POST /api/chat/command/detach
 *
 * 与 stop 同一形状（另开一条 HTTP 请求，`requestId + toolCallId`）。命中
 * `run.commandDetaches` 就把仍在跑的进程 / 子智能体移交给后台任务登记表，当前
 * tool-call 立刻拿着任务 id 返回，Agent 继续往下跑。
 *
 * 幂等：命令已结束 / 不允许转后台（远端工作区、confirm 档的子智能体）/ run 已结束 =
 * `{ detached: false }`，不报错。
 */
import type { CommandDetachInput, CommandDetachResult } from '@fizz/contracts/agent-api'
import { getRun } from '@/lib/server/chat-run'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function POST(request: Request) {
  const body = await parseJsonBody<CommandDetachInput>(request)
  if (!body) return jsonError(400, '请求体不是合法 JSON')
  if (typeof body?.requestId !== 'string' || typeof body?.toolCallId !== 'string') {
    return jsonError(400, '缺少 requestId 或 toolCallId')
  }
  const run = getRun(body.requestId)
  if (!run || run.finishedAt !== undefined) {
    return Response.json({ detached: false } satisfies CommandDetachResult)
  }
  const detach = run.commandDetaches.get(body.toolCallId)
  if (!detach) return Response.json({ detached: false } satisfies CommandDetachResult)
  try {
    const res = await detach()
    if (!res) return Response.json({ detached: false } satisfies CommandDetachResult)
    return Response.json({ detached: true, taskId: res.id } satisfies CommandDetachResult)
  } catch {
    return Response.json({ detached: false } satisfies CommandDetachResult)
  }
}
