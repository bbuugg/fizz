/** 防回归：宿主只做通用后台任务登记与取消；插件卸载/停用时统一取消；活动列表按会话隔离。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const f = vi.hoisted(() => ({
  started: [] as Array<{ input: { id: string; run: (task: { signal: AbortSignal; log: (text: string) => void }) => Promise<void> } }>,
  cancel: vi.fn(async () => null),
  conversation: { id: 'c', workspaceId: 'w' }
}))

vi.mock('./state', () => ({
  domain: {
    getConversation: (id: string) => (id === 'c' ? f.conversation : undefined),
    getWorkspace: () => ({ id: 'w', path: '/project' }),
    getLanguage: () => 'zh'
  }
}))
vi.mock('./background-tasks', () => ({
  getBackgroundTask: () => null,
  startBackgroundTask: (input: { id: string; run: (task: { signal: AbortSignal; log: (text: string) => void }) => Promise<void> }) => {
    f.started.push({ input })
    return { cancel: f.cancel }
  }
}))

import { cancelActivePluginTask, cancelPluginTasks, createPluginTasksService, listActivePluginTasks } from './plugin-tasks'

beforeEach(() => {
  f.started.length = 0
  f.cancel.mockClear()
})

describe('plugin task host', () => {
  it('registers background task, rejects duplicate id, and cancels by plugin', async () => {
    const service = createPluginTasksService({ id: 'goal' })
    await service.start({ id: 'task-12345678', conversationId: 'c', kind: 'goal', title: 'goal', run: async () => {} })
    expect(f.started).toHaveLength(1)
    await expect(service.start({ id: 'task-12345678', conversationId: 'c', kind: 'goal', title: 'goal', run: async () => {} }))
      .rejects.toThrow('仍在运行')
    expect(listActivePluginTasks('c')).toHaveLength(1)
    const other = createPluginTasksService({ id: 'inspection' })
    expect(other.isRunning('task-12345678')).toBe(false)
    await other.cancel('task-12345678')
    expect(f.cancel).not.toHaveBeenCalled()
    await expect(other.start({ id: 'inspect-123', conversationId: 'c', kind: 'scan', title: 'scan', run: async () => {} }))
      .rejects.toThrow('已有运行中的插件任务')
    await cancelActivePluginTask('c', 'task-12345678')
    expect(f.cancel).toHaveBeenCalledOnce()
    await cancelPluginTasks('goal')
    expect(f.cancel).toHaveBeenCalledTimes(2)
  })

  it('registers a global plugin download without attaching it to a conversation', async () => {
    const service = createPluginTasksService({ id: 'frp' })
    await service.start({ id: 'download-frp-1234', kind: 'plugin-download', title: 'FRP', run: async () => {} })
    expect(f.started).toHaveLength(1)
    expect(f.started[0]?.input).not.toHaveProperty('sessionId')
    expect(listActivePluginTasks('c').some(task => task.id === 'download-frp-1234')).toBe(false)
    await cancelPluginTasks('frp')
    expect(f.cancel).toHaveBeenCalledOnce()
    await f.started[0]!.input.run({ signal: new AbortController().signal, log: () => {} })
    expect(service.isRunning('download-frp-1234')).toBe(false)
  })

  it('rejects missing conversation and invalid id', async () => {
    const service = createPluginTasksService({ id: 'goal' })
    await expect(service.start({ id: 'bad', conversationId: 'c', kind: 'goal', title: 'x', run: async () => {} }))
      .rejects.toThrow('非法')
    await expect(service.start({ id: 'task-87654321', conversationId: 'missing', kind: 'goal', title: 'x', run: async () => {} }))
      .rejects.toThrow('会话不存在')
  })
})
