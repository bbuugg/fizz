import { beforeEach, describe, expect, it } from 'vitest'
import {
  activeTabKey,
  allTabKeys,
  closeTab,
  resetLayout,
  setSingleTabMode
} from '@fizz/agent-kit/shared/lib/panel-store'
import {
  conversationOfTab,
  openConversationTab,
  openNewConversationTab
} from './conversation-tabs'
import { consumeNewConversation, markNewConversation } from './conversation-tab-handoff'

beforeEach(() => {
  // 每条用例都从空面板开始：指向表随标签集合回收，pending 用互不相同的会话 id
  setSingleTabMode(false)
  resetLayout([])
})
describe('conversation tab creation source', () => {
  it('keeps independent source markers and consumes each once', () => {
    markNewConversation('conv-a', 'chat:1')
    markNewConversation('conv-b', 'chat:2')

    expect(consumeNewConversation('conv-b')).toEqual({ tabKey: 'chat:2' })
    expect(consumeNewConversation('conv-b')).toBeNull()
    expect(consumeNewConversation('conv-a')).toEqual({ tabKey: 'chat:1' })
    expect(consumeNewConversation('conv-a')).toBeNull()
  })

  it('does not consume a marker for another conversation', () => {
    markNewConversation('conv-c', 'chat:3')

    expect(consumeNewConversation('conv-d')).toBeNull()
    expect(consumeNewConversation('conv-c')).toEqual({ tabKey: 'chat:3' })
  })

  it('preserves an explicit missing source', () => {
    markNewConversation('conv-e', null)

    expect(consumeNewConversation('conv-e')).toEqual({ tabKey: null })
    expect(consumeNewConversation('conv-e')).toBeNull()
  })

  /**
   * 用户报的「建会话时切去别的标签，回来点开它又多出一颗标签」：建会话期间切走，
   * `newConversation` 不抢焦点，所以没有「当前会话变化」去消费记号 —— 记号必须
   * 自己把来源草稿标签原地改成会话，且不抢焦点。
   */
  it('建会话期间用户切去别的标签：来源草稿原地变成会话，不新开、不抢焦点', () => {
    const draft = openNewConversationTab()
    const other = openConversationTab('conv-a') // 用户等不及，切走了
    expect(activeTabKey()).toBe(other)

    markNewConversation('conv-new', draft) // 建会话完成，焦点还在 conv-a

    expect(conversationOfTab(draft)).toBe('conv-new')
    expect(allTabKeys()).toEqual([draft, other])
    expect(activeTabKey()).toBe(other)
    // 已经绑上，不需要留给对齐逻辑再处理一次
    expect(consumeNewConversation('conv-new')).toBeNull()
  })

  it('来源标签已关：不硬绑，记号留着由对齐逻辑兜底', () => {
    const draft = openNewConversationTab()
    closeTab(draft)

    markNewConversation('conv-orphan', draft)

    expect(consumeNewConversation('conv-orphan')).toEqual({ tabKey: draft })
  })
})
