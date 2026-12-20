import { listConversationOrchestration, listOrchestrationSnapshot } from '@/lib/server/orchestration'

export async function GET(request: Request) {
  const conversationId = new URL(request.url).searchParams.get('conversationId') ?? undefined
  return Response.json(
    conversationId ? listConversationOrchestration(conversationId) : listOrchestrationSnapshot(),
    { headers: { 'Cache-Control': 'no-store' } }
  )
}
