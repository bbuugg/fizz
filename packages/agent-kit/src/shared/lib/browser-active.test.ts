/** 防回归：服务端 `browser:active` 只翻译成该会话的浏览器面板信号，其它事件不误触发。 */
import { describe, expect, it } from 'vitest'
import type { ServerEvent } from '@fizz/agent/event-types'
import { browserActiveConversationId } from './browser-active'

describe('browser active server event', () => {
  it('返回 browser:active 的会话 id', () => {
    expect(browserActiveConversationId({ type: 'browser:active', conversationId: 'conv-1' })).toBe('conv-1')
  })

  it('其它服务端事件一律返回 undefined', () => {
    expect(browserActiveConversationId({ type: 'backgroundTasks:changed' } as ServerEvent)).toBeUndefined()
  })
})
