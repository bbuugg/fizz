/**
 * 把会话标记成「已看过」：POST /api/conversations/:id/seen，body `{ unseenRunId }`。
 *
 * 前端在会话内容确实显示在前台后清掉 `unseen`（侧栏那颗红点）。
 * 应答返回整份清单；客户端通过状态 WS 对账，不用这份应答覆盖可能更新的清单。
 *
 * 幂等：已经看过 / 从来没有这个标记的会话直接返回当前清单，不写盘。
 */
import { domain } from '@/lib/server/state'
import { describeError, jsonError } from '@/app/api/_lib/auth'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  let body: unknown
  try { body = await request.json() } catch { return jsonError(400, '无效的 JSON') }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return jsonError(400, '无效的已读标记')
  const value = (body as { unseenRunId?: unknown }).unseenRunId
  if (value !== null && typeof value !== 'string') return jsonError(400, '无效的轮次标记')
  try {
    domain.markConversationSeen(id, value)
    return Response.json(domain.listConversations())
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
