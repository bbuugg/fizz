import {
  cancelOrchestrationDispatch,
  completeOrchestrationDispatch,
  getOrchestrationDispatch,
  listOrchestrationMessages,
  sendWorkerMessage,
  waitForOrchestrationDispatch
} from '@/lib/server/orchestration'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'

type Context = { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params
  const dispatch = getOrchestrationDispatch(id)
  if (!dispatch) return jsonError(404, 'Dispatch 不存在')
  return Response.json({ dispatch, messages: listOrchestrationMessages(id) })
}

export async function POST(request: Request, { params }: Context) {
  const { id } = await params
  const body = await parseJsonBody<{
    action?: 'cancel' | 'complete' | 'message' | 'wait'
    result?: string
    message?: string
    timeoutMs?: number
  }>(request)
  if (!body?.action) return jsonError(400, '缺少 action')
  try {
    if (body.action === 'cancel') return Response.json({ dispatch: cancelOrchestrationDispatch(id) })
    if (body.action === 'complete') {
      return Response.json({ dispatch: completeOrchestrationDispatch(id, body.result ?? '') })
    }
    if (body.action === 'message') {
      if (!body.message) return jsonError(400, '缺少 message')
      return Response.json({ message: await sendWorkerMessage(id, body.message) })
    }
    if (body.action === 'wait') {
      return Response.json({
        dispatch: await waitForOrchestrationDispatch(id, body.timeoutMs ?? 120_000, request.signal),
        messages: listOrchestrationMessages(id)
      })
    }
    return jsonError(400, '未知 action')
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
