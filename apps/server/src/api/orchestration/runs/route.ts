import type { CreateOrchestrationRunInput } from '@fizz/workspace/orchestration'
import { createOrchestrationRun } from '@/lib/server/orchestration'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function POST(request: Request) {
  const input = await parseJsonBody<CreateOrchestrationRunInput>(request)
  if (!input || !input.conversationId || !input.workspaceId) {
    return jsonError(400, '缺少 conversationId 或 workspaceId')
  }
  return Response.json(createOrchestrationRun(input))
}
