/** 防回归：标题只读已有摘要、无需等待正文；补充正文时标题优先且每个会话最多一条。 */
import { describe, expect, it } from 'vitest'
import type { ConversationSearchHit, ConversationSummary } from '@fizz/contracts/agent-api'
import { conversationTitleHits, mergeConversationSearchHits } from './conversation-search'

const summaries = [
  { id: 'old', title: 'Needle old', workspaceId: 'one', messageCount: 2, updatedAt: 1 },
  { id: 'new', title: 'needle new', workspaceId: 'two', messageCount: 3, updatedAt: 9, archivedAt: 8 },
  { id: 'body', title: 'other', workspaceId: 'one', messageCount: 4, updatedAt: 10 },
] as ConversationSummary[]
describe('progressive conversation results', () => {
  it('标题立即按最近时间返回，跨工作区且包含归档会话', () => {
    expect(conversationTitleHits(summaries, ' NEEDLE ', 20)).toEqual([
      expect.objectContaining({ conversationId: 'new', where: 'title', archived: true }),
      expect.objectContaining({ conversationId: 'old', where: 'title' }),
    ])
    expect(conversationTitleHits(summaries, '', 20)).toEqual([])
    expect(conversationTitleHits(summaries, 'needle', 1)).toHaveLength(1)
    expect(summaries[0]!.id).toBe('old')
  })
  it('正文补充在标题之后，去重且不突破条数限制', () => {
    const titles = conversationTitleHits(summaries, 'needle', 20)
    const body: ConversationSearchHit = { conversationId: 'body', title: 'other', workspaceId: 'one',
      messageCount: 4, updatedAt: 10, where: 'message', messageId: 'm', role: 'user', snippet: 'needle' }
    expect(mergeConversationSearchHits(titles, [body, titles[0]!, body], 3).map(hit => hit.conversationId)).toEqual(['new', 'old', 'body'])
    expect(mergeConversationSearchHits(titles, [body], 2)).toEqual(titles)
  })
})
