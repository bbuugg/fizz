/**
 * 防回归：发给 ACP 外部 agent 的用户正文里，引用批注不能只躺在 `fizz-quote` 地址的
 * `c` 参数里被模型忽略；必须和内置会话一样还原成 `> 原文` + `批注：…`。
 * 原始会话消息（界面渲染 / 点击跳转用）不能被改写。
 */
import { describe, expect, it } from 'vitest'
import { quoteLinkOf } from '@fizz/agent/quote-pointer'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import { acpHistory } from './acp-history'

describe('acpHistory', () => {
  it('用户消息里的引用与批注还原成普通文字，原文消息保持不变', () => {
    const link = quoteLinkOf({
      messageId: 'm1',
      text: '原文',
      start: 3,
      end: 9,
      prefix: '前',
      suffix: '后',
      source: 'Tag.php',
      comment: '这段没看懂'
    })
    const user: AgentChatMessage = {
      id: 'u1',
      role: 'user',
      createdAt: 1,
      parts: [{ type: 'text', text: `看下 ${link} 这句` }]
    }
    const assistant: AgentChatMessage = {
      id: 'a1',
      role: 'assistant',
      createdAt: 2,
      parts: [{ type: 'text', text: `回复里也有 ${link}` }]
    }
    const history = acpHistory([user, assistant])
    expect(history[0]?.parts[0]).toEqual({
      type: 'text',
      text: '看下 > 原文\n批注：这段没看懂 这句'
    })
    // 助手消息不改；原始用户消息的引用链接仍在（界面渲染依赖它）
    expect(history[1]).toBe(assistant)
    expect(user.parts[0]).toEqual({ type: 'text', text: `看下 ${link} 这句` })
  })
})
