/** 防回归：命令回执不会污染旧对话索引，一次性任务必须在执行前落盘禁用。 */
import { describe, expect, it, vi } from 'vitest'
import type { TaskTrigger } from '@fizz/contracts/types'
import type { JsonStore } from './store'
import { TriggerDomain } from './trigger-domain'

describe('TriggerDomain execution receipts', () => {
  it('记录后台任务并保留旧对话索引', () => {
    const trigger: TaskTrigger = { id: 't', name: 'backup', workspaceId: 'w', enabled: true, createdAt: 1, at: 2,
      template: {}, conversationIds: ['old'], lastConversationId: 'old' }
    const data = { taskTriggers: [trigger] }
    const mutate = vi.fn((fn: (d: typeof data) => void) => fn(data))
    const store = { snapshot: () => data, mutate } as unknown as JsonStore
    const domain = new TriggerDomain(store)
    domain.markBackgroundTriggered('t', 'background-run')
    expect(trigger).toMatchObject({ enabled: false, lastBackgroundTaskId: 'background-run', conversationIds: ['old'], lastConversationId: 'old' })
    expect(trigger.lastTriggeredAt).toBeTypeOf('number')
    domain.markBackgroundTriggered('deleted', 'ignored')
    expect(data.taskTriggers).toHaveLength(1)
  })

  it('周期任务记录执行不自动关闭', () => {
    const trigger: TaskTrigger = { id: 't', name: 'backup', workspaceId: 'w', enabled: true, createdAt: 1, cron: '* * * * *', template: {} }
    const data = { taskTriggers: [trigger] }
    const store = { mutate: (fn: (d: typeof data) => void) => fn(data) } as unknown as JsonStore
    new TriggerDomain(store).markBackgroundTriggered('t', 'run')
    expect(trigger.enabled).toBe(true)
    expect(trigger.lastBackgroundTaskId).toBe('run')
  })
})
