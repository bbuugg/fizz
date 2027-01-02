import type { CreateOrchestrationTaskInput } from '@fizz/workspace/orchestration'
import { createOrchestrationTask } from '@/lib/server/orchestration'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function POST(request: Request) {
  const input = await parseJsonBody<CreateOrchestrationTaskInput>(request)
  if (!input || !input.runId || !input.title || !input.prompt) {
    return jsonError(400, '缺少 runId / title / prompt')
  }
  try {
    return Response.json(createOrchestrationTask(input))
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
