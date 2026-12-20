import { domain } from '@/lib/server/state'
import { terminalSessions } from '@/lib/server/terminal/persistent'
import { jsonError } from '@/app/api/_lib/auth'

type Context = { params: Promise<{ id: string }> }

export async function GET(_request: Request, { params }: Context) {
  const { id } = await params
  const conversation = domain.getConversation(id)
  if (!conversation) return jsonError(404, '会话不存在')
  return Response.json(terminalSessions.list(id, conversation.workspaceId), {
    headers: { 'Cache-Control': 'no-store' }
  })
}

export async function DELETE(request: Request, { params }: Context) {
  const { id } = await params
  const url = new URL(request.url)
  const terminalId = url.searchParams.get('terminalId')
  const force = url.searchParams.get('force') === '1'
  const conversation = domain.getConversation(id)
  if (!conversation || !terminalId) return jsonError(404, '会话或终端不存在')
  return Response.json({
    closed: terminalSessions.close(id, conversation.workspaceId, terminalId, { force })
  })
}
