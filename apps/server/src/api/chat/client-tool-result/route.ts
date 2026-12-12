/** 客户端工具结果回填：解开对应 run 中等待的工具调用。 */
import type { ClientToolResultInput } from '@fizz/contracts/agent-api'
import { pendingClientTools } from '@/lib/server/state'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function POST(request: Request) {
  const body = await parseJsonBody<ClientToolResultInput>(request)
  if (!body) return jsonError(400, '请求体不是合法 JSON')
  if (typeof body.callId !== 'string' || typeof body.ok !== 'boolean') {
    return jsonError(400, '缺少 callId 或 ok')
  }
  const entry = pendingClientTools.get(body.callId)
  if (!entry) return Response.json({ resolved: false })
  pendingClientTools.delete(body.callId)
  entry.resolve({
    ok: body.ok,
    ...(body.result !== undefined ? { result: body.result } : {}),
    ...(typeof body.error === 'string' ? { error: body.error.slice(0, 2000) } : {})
  })
  return Response.json({ resolved: true })
}
