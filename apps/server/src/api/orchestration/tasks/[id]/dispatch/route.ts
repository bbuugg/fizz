import { dispatchOrchestrationWorker } from '@/lib/server/orchestration'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'

type Context = { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Context) {
  const { id } = await params
  const body = (await parseJsonBody<{ agentId?: string; prompt?: string; terminalId?: string }>(request)) ?? {}
  try {
    return Response.json(
      await dispatchOrchestrationWorker({
        taskId: id,
        ...(body.agentId ? { agentId: body.agentId } : {}),
        ...(body.prompt ? { prompt: body.prompt } : {}),
        ...(body.terminalId ? { terminalId: body.terminalId } : {})
      })
    )
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
