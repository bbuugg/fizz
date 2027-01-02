/** 防止长历史全量下载，以及相同 id 的正文修改被增量同步遗漏。 */
import { describe, expect, it } from 'vitest'
import type { AgentConversation } from '@fizz/workspace/conversation-types'
import { conversationHistory } from './conversation-history'
const fixture = (): AgentConversation => ({ id: 'c', workspaceId: 'w', title: 't', createdAt: 1, updatedAt: 1,
  messages: Array.from({ length: 100 }, (_, i) => ({ id: String(i), role: 'user', createdAt: i, parts: [{ type: 'text', text: String(i) }] })) })
describe('历史窗口同步', () => {
  it('首次只取40条，未变不传正文，新增只传增量', () => {
    const c = fixture()
    const first = conversationHistory(c, null, false)
    const cursor = first.historySync!.cursor
    expect(first.messages).toHaveLength(40)
    expect(first.historySync!.start).toBe(60)
    expect(conversationHistory(c, cursor, false).messages).toEqual([])
    c.messages.push({ ...c.messages[0], id: 'new' })
    const delta = conversationHistory(c, cursor, false)
    expect(delta.historySync!.mode).toBe('append')
    expect(delta.messages.map(m => m.id)).toEqual(['new'])
  })
  it('上翻只传更早一页，编辑、删除或坏游标回退最近窗口', () => {
    const c = fixture()
    const first = conversationHistory(c, null, false)
    const firstCursor = first.historySync!.cursor
    const older = conversationHistory(c, firstCursor, true)
    expect(older.messages.map(m => m.id)).toEqual(c.messages.slice(20, 60).map(m => m.id))
    expect(older.historySync!.start).toBe(20)
    c.messages[80] = { ...c.messages[80], parts: [{ type: 'text', text: 'edited' }] }
    expect(conversationHistory(c, firstCursor, false).historySync!.mode).toBe('reset')
    expect(conversationHistory(c, 'invalid', true).historySync!.mode).toBe('reset')
    c.messages.splice(70, 1)
    expect(conversationHistory(c, older.historySync!.cursor, false).historySync!.mode).toBe('reset')
  })
})
