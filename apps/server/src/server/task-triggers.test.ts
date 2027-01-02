/** 防回归：旧对话模板不变，新增动作可保存且编辑不丢执行回执与历史会话索引。 */
import { describe, expect, it, vi } from 'vitest'
vi.mock('./state', () => ({ domain: {}, triggerDomain: {} }))
vi.mock('./scheduler', () => ({ syncTriggers: vi.fn() }))
import { buildTriggerRecord, isValidCron } from './task-triggers'
import type { TaskTrigger } from '@fizz/workspace/trigger-types'

// 防止 cron-parser 升级后解析入口失效，所有合法计划被静默拒绝。
it('accepts valid cron schedules and rejects invalid expressions', () => {
  expect(isValidCron('0 9 * * 1-5')).toBe(true)
  expect(isValidCron('75 9 * * *')).toBe(false)
})

describe('buildTriggerRecord automation compatibility', () => {
  const existing: TaskTrigger = { id: 'old', workspaceId: 'w', name: 'old', createdAt: 1, enabled: true, cron: '* * * * *',
    template: { configId: 'model-config', modelId: 'model', prompt: 'hello', permissionMode: 'readonly' },
    conversationIds: ['c1'], lastConversationId: 'c1', lastBackgroundTaskId: 'b1' }

  it('旧对话记录不需要迁移或重选模型', () => {
    const result = buildTriggerRecord(existing, existing)
    expect(result.template).toEqual(existing.template)
    expect(result.action).toBeUndefined()
    expect(result).toMatchObject({ id: 'old', createdAt: 1, conversationIds: ['c1'], lastBackgroundTaskId: 'b1' })
  })
  it('切换命令动作后不保留虚假的模型配置，也不丢历史', () => {
    const action = { type: 'command' as const, command: 'backup', authorized: true as const, timeoutMs: 10000 }
    const result = buildTriggerRecord({ ...existing, action }, existing)
    expect(result.action).toEqual(action)
    expect(result.template).toEqual({ permissionMode: 'full' })
    expect(result.conversationIds).toEqual(['c1'])
  })
})
