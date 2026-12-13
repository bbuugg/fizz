/** 项目设置等模态界面挡住正文时，三端统一暂停已读；布局阶段登记，避免 passive effect 抢先确认。 */
import { useLayoutEffect } from 'react'
import { conversationSeenBlockers } from '@fizz/agent-kit/shared/lib/conversation-seen'

export function useConversationSeenBlocker(blocked: boolean): void {
  useLayoutEffect(() => blocked ? conversationSeenBlockers.acquire() : undefined, [blocked])
}
