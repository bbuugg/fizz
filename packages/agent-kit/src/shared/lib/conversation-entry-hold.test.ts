/** 防回归：手机壳进入会话页时只在进场期间握住该会话的消息区，松开只认同一条会话。 */
import { afterEach, describe, expect, it } from 'vitest'
import {
  holdConversationViewEntry,
  isConversationViewEntryHeld,
  releaseConversationViewEntry,
} from './conversation-entry-hold'

afterEach(() => releaseConversationViewEntry())

describe('conversation entry hold', () => {
  it('只握住所登记的会话，其他会话不受影响', () => {
    holdConversationViewEntry('conv-a')
    expect(isConversationViewEntryHeld('conv-a')).toBe(true)
    expect(isConversationViewEntryHeld('conv-b')).toBe(false)
    expect(isConversationViewEntryHeld(null)).toBe(false)
  })

  it('带 id 释放只放行对应会话，防止旧进场回调松开新会话', () => {
    holdConversationViewEntry('conv-a')
    releaseConversationViewEntry('conv-b')
    expect(isConversationViewEntryHeld('conv-a')).toBe(true)
    releaseConversationViewEntry('conv-a')
    expect(isConversationViewEntryHeld('conv-a')).toBe(false)
  })
})
