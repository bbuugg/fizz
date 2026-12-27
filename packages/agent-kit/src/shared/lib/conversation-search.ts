/** 会话标题从已同步的摘要即时匹配；正文异步补充，二者按会话去重。 */
import type { ConversationSearchHit, ConversationSummary } from '@fizz/contracts/agent-api'

export function conversationTitleHits(conversations: readonly ConversationSummary[], keyword: string, limit: number): ConversationSearchHit[] {
  const query = keyword.trim().toLowerCase()
  if (!query) return []
  return conversations.filter(conversation => conversation.title.toLowerCase().includes(query))
    .sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit)
    .map(conversation => ({ conversationId: conversation.id, title: conversation.title, workspaceId: conversation.workspaceId,
      messageCount: conversation.messageCount, updatedAt: conversation.updatedAt, where: 'title' as const,
      ...(conversation.archivedAt ? { archived: true } : {}) }))
}

export function mergeConversationSearchHits(titles: readonly ConversationSearchHit[], messages: readonly ConversationSearchHit[], limit: number): ConversationSearchHit[] {
  const seen = new Set<string>()
  return [...titles, ...messages].filter(hit => {
    if (seen.has(hit.conversationId)) return false
    seen.add(hit.conversationId)
    return true
  }).slice(0, limit)
}
