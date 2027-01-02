import { domain } from '@/lib/server/state'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import type { HistoryMcpSettings } from '@fizz/mcp/history-types'

export function GET(): Response {
  return Response.json(domain.getHistoryMcp())
}

export async function PATCH(request: Request): Promise<Response> {
  const patch = await parseJsonBody<Partial<HistoryMcpSettings>>(request)
  if (!patch || !Object.keys(patch).length || Object.entries(patch).some(([key, value]) =>
    !['builtin', 'acp', 'incrementalOnly'].includes(key) || typeof value !== 'boolean')) {
    return jsonError(400, '历史回溯设置无效')
  }
  return Response.json(domain.saveHistoryMcp(patch))
}
