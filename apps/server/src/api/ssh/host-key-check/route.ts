/**
 * SSH 主机密钥确认的答复：解开对应那条连接的 await（TOFU 首次确认）。
 * POST /api/ssh/host-key-check
 *
 * 与 /api/chat/confirm 同款「答复上来」的反向通道，但不依赖任何 ChatRun。
 */
import type { HostKeyCheckReplyInput } from '@fizz/contracts/agent-api'
import { resolveHostKeyCheck } from '@/lib/server/ssh/host-key-gate'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function POST(request: Request) {
  const body = await parseJsonBody<HostKeyCheckReplyInput>(request)
  if (!body) return jsonError(400, '请求体不是合法 JSON')
  if (typeof body?.id !== 'string' || typeof body?.approved !== 'boolean') {
    return jsonError(400, '缺少 id 或 approved')
  }
  if (body.remember !== undefined && typeof body.remember !== 'boolean') {
    return jsonError(400, 'remember 必须是布尔值')
  }
  const resolved = resolveHostKeyCheck(body.id, {
    approved: body.approved,
    ...(typeof body.remember === 'boolean' ? { remember: body.remember } : {})
  })
  return Response.json({ resolved })
}
