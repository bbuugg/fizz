/**
 * 待发送队列：GET 读、POST 按操作意图原子修改；PATCH 保留旧客户端全量覆盖兼容。
 *
 * 队列持久化在服务端，所以刷新 / 换设备都能续上，排序也跨端一致。修改使用入队、
 * 删除、编辑、重排等操作，避免旧客户端的全量覆盖恢复已派发的消息。
 */
import type { ConversationQueueInput, ConversationQueueMutationInput } from '@fizz/contracts/agent-api'
import { domain, emitServerEvent } from '@/lib/server/state'
import { describeError, jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    return Response.json(domain.getConversationQueueState(id))
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const body = await parseJsonBody<ConversationQueueInput>(request)
  if (!body || !Array.isArray(body.items)) return jsonError(400, '请求体不是合法 JSON')
  try {
    domain.setConversationQueue(id, body.items)
    emitServerEvent({ type: 'conversation:queue-changed', conversationId: id })
    return new Response(null, { status: 204 })
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const body = await parseJsonBody<ConversationQueueMutationInput>(request)
  if (!body || !Array.isArray(body.operations)) return jsonError(400, '请求体不是合法队列操作')
  try {
    domain.mutateConversationQueue(id, body.operations)
    const state = domain.getConversationQueueState(id)
    emitServerEvent({ type: 'conversation:queue-changed', conversationId: id })
    return Response.json(state)
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
