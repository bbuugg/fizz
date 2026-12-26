/**
 * 这条测试在防什么回归：
 * - 自动朗读状态是全局的，但「停止朗读」必须按会话隔离：别的会话 / 新对话页不能显示，
 *   消息级按钮也不能把别的会话正在朗读的消息当成本条；
 * - segmentKey 前缀要带 `messageId:` 边界，避免 `m1` 误命中 `m10:0`。
 */
import { describe, expect, it } from 'vitest'
import {
  IDLE_AUTO_READ_ALOUD_STATE,
  isAutoReadAloudActiveFor,
  type AutoReadAloudState
} from './auto-read-aloud-state'

const active: AutoReadAloudState = { active: true, key: 'm1:0', conversationId: 'conv-a' }

describe('isAutoReadAloudActiveFor', () => {
  it('只在本会话正在朗读时命中，新对话（无会话 id）永不显示', () => {
    expect(isAutoReadAloudActiveFor(active, 'conv-a')).toBe(true)
    expect(isAutoReadAloudActiveFor(active, 'conv-b')).toBe(false)
    expect(isAutoReadAloudActiveFor(active, undefined)).toBe(false)
    expect(isAutoReadAloudActiveFor(IDLE_AUTO_READ_ALOUD_STATE, 'conv-a')).toBe(false)
  })

  it('按消息 id 精确匹配当前朗读段，不走前缀误伤', () => {
    expect(isAutoReadAloudActiveFor(active, 'conv-a', 'm1')).toBe(true)
    expect(isAutoReadAloudActiveFor(active, 'conv-a', 'm2')).toBe(false)
    expect(isAutoReadAloudActiveFor({ ...active, key: 'm10:0' }, 'conv-a', 'm1')).toBe(false)
    expect(isAutoReadAloudActiveFor(active, 'conv-b', 'm1')).toBe(false)
  })
})
