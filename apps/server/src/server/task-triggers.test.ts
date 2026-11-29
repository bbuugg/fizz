/** 防止启停合并到 update 后丢失原配置 / 运行回执、漏同步调度器，或重复启用已执行的一次性任务。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { TaskTrigger } from '@fizz/contracts/types'
import { updateTaskTriggerFromTool } from './task-triggers'

const { getTrigger, saveTrigger, syncTriggers } = vi.hoisted(() => ({
  getTrigger: vi.fn<() => TaskTrigger | undefined>(),
  saveTrigger: vi.fn<(trigger: TaskTrigger) => TaskTrigger>(),
  syncTriggers: vi.fn()
}))
vi.mock('./state', () => ({ domain: {}, triggerDomain: { getTrigger, saveTrigger } }))
vi.mock('./scheduler', () => ({ syncTriggers }))

function fixture(): TaskTrigger {
  return {
    id: 'task-1', name: '日报', workspaceId: 'project-1', cron: '0 9 * * *',
    template: { prompt: '输出日报', permissionMode: 'full' }, enabled: true, createdAt: 123,
    lastTriggeredAt: 456, lastConversationId: 'conversation-1', conversationIds: ['conversation-1'],
    lastTaskId: 'run-1'
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  getTrigger.mockReturnValue(fixture())
  saveTrigger.mockImplementation((trigger) => trigger)
})

describe('update_task_trigger 的启停服务', () => {
  it.each([false, true])('仅更新 enabled=%j，保留原配置与全部回执并同步调度器', (enabled) => {
    const original = fixture()
    expect(updateTaskTriggerFromTool({ id: original.id, enabled })).toMatchObject({
      id: original.id, name: original.name, cron: original.cron, enabled
    })
    expect(saveTrigger).toHaveBeenCalledExactlyOnceWith({ ...original, enabled })
    expect(syncTriggers).toHaveBeenCalledOnce()
  })

  it('已触发过的一次性任务不能通过 enabled=true 再次启用', () => {
    const { cron: _cron, ...original } = fixture()
    getTrigger.mockReturnValue({ ...original, at: 1, enabled: false })
    expect(() => updateTaskTriggerFromTool({ id: original.id, enabled: true })).toThrow('不能再启用')
    expect(saveTrigger).not.toHaveBeenCalled()
    expect(syncTriggers).not.toHaveBeenCalled()
  })

  it('未找到任务时不写配置也不触发调度同步', () => {
    getTrigger.mockReturnValue(undefined)
    expect(() => updateTaskTriggerFromTool({ id: 'missing', enabled: false })).toThrow('定时任务不存在')
    expect(saveTrigger).not.toHaveBeenCalled()
    expect(syncTriggers).not.toHaveBeenCalled()
  })
})
