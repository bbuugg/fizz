import type { ConversationQueuePumpInput } from '@fizz/contracts/agent-api'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { pumpConversationQueue } from '@/lib/server/chat-turn'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const body = (await parseJsonBody<ConversationQueuePumpInput>(request)) ?? {}
  try {
    const result = await pumpConversationQueue(id, body)
    return Response.json(result)
  } catch (err) {
    return jsonError(400, err instanceof Error ? err.message : '无法启动队列消息')
  }
}
