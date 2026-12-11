/**
 * 单个会话消息；window=true 使用分页/增量同步，缺省兼容完整历史读取。
 * GET    /api/conversations/:id/messages
 * DELETE /api/conversations/:id/messages  —— 清空会话（删掉全部消息，保留会话本身）
 */
import { domain } from '@/lib/server/state'
import { describeError, jsonError } from '@/app/api/_lib/auth'
import { conversationHistory } from '@/lib/server/conversation-history'

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  const conversation = await domain.readConversation(id)
  if (!conversation) return jsonError(404, '会话不存在')
  const url = new URL(request.url)
  if (url.searchParams.get('window') !== 'true') return Response.json(conversation)
  return Response.json(conversationHistory(
    conversation,
    url.searchParams.get('cursor'),
    url.searchParams.get('older') === 'true',
  ))
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params
  try {
    domain.clearConversation(id)
    return Response.json(domain.listConversations())
  } catch (err) {
    const { status, message } = describeError(err)
    return jsonError(status, message)
  }
}
