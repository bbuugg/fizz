/** 防回归：混合 ACP 轮次与原生轮次重建 Pi 分支，领域消息条目 ID 稳定、原生记录与自定义条目保留。 */
import { describe, expect, it } from 'vitest'
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import { NATIVE_HISTORY, type NativeHistory } from '@fizz/workspace/native-history'
import { toModelMessageGroups } from './model-messages'
import { piHistory } from './pi-history'

const native: NativeHistory = {
  session: 's',
  custom: [{
    type: 'custom', id: 'custom-1', customType: 'progress', data: { step: 1 },
    timestamp: '2026-01-01T00:00:00.000Z'
  }],
  messages: [{
    id: 'native-1',
    message: {
      role: 'assistant', timestamp: 2, api: 'openai-completions', provider: 'p', model: 'm',
      stopReason: 'stop', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      content: [{ type: 'text', text: 'native answer' }]
    }
  }]
}

function history(): AgentChatMessage[] {
  return [
    { id: 'u1', role: 'user', createdAt: 1, parts: [{ type: 'text', text: 'first question' }] },
    {
      id: 'acp', role: 'assistant', createdAt: 2, agentTarget: { backend: 'acp' },
      parts: [
        { type: 'text', text: 'external answer' },
        { type: 'tool-call', toolCallId: 'call-1', toolName: 'read', input: { path: 'a' }, output: 'external tool output' }
      ]
    },
    { id: 'a1', role: 'assistant', createdAt: 3, [NATIVE_HISTORY]: native, parts: [{ type: 'text', text: 'native answer' }] },
    { id: 'u2', role: 'user', createdAt: 4, parts: [{ type: 'text', text: 'next prompt' }] }
  ]
}

describe('pi history seeding', () => {
  it('builds one Pi branch entry per projected message including ACP turns with stable ids', async () => {
    const messages = history()
    const flat = (await toModelMessageGroups(messages)).flat()
    const prior = flat.slice(0, -1)
    const state = { id: 'conversation', history: messages }
    const first = piHistory(state)
    first.seed(prior, prior)
    const entries = first.manager.getBranch().filter(entry => entry.type === 'message')
    expect(entries.map(entry => entry.id)).toEqual([
      'fizz-domain:u1:0',
      'fizz-domain:acp:0',
      'fizz-domain:acp:1',
      'native-1'
    ])
    const branch = JSON.stringify(entries.map(entry => entry.message))
    expect(branch).toContain('external answer')
    expect(branch).toContain('external tool output')
    expect(branch).toContain('native answer')
    expect(first.manager.getBranch()).toContainEqual(expect.objectContaining({
      type: 'custom', id: 'custom-1', customType: 'progress'
    }))
    // 同一时间线再次重建得到相同条目 ID（压缩锚点跨轮稳定）。
    const second = piHistory(state)
    second.seed(prior, prior)
    expect(second.manager.getBranch().filter(entry => entry.type === 'message').map(entry => entry.id))
      .toEqual(entries.map(entry => entry.id))
  })
})
