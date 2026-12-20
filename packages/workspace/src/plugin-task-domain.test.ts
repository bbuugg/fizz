/** 防回归：重启不能自动重放长任务；读出的快照不能反向修改真源。 */
import { describe, expect, it, vi } from 'vitest'
import type { PluginConversationTask } from '@fizz/contracts'
import type { JsonStore } from './store'
import { PluginTaskDomain, recoverPluginTasks } from './plugin-task-domain'

const fixture = (): PluginConversationTask => ({
  id: 't', pluginId: 'goal', kind: 'goal', conversationId: 'c', workspaceId: 'w', title: '目标',
  status: 'running', data: { goal: '目标' }, limits: { maxRounds: 20, maxDurationMs: 3600000, maxTokens: 500000 },
  rounds: 1, tokens: 42, elapsedMs: 10, createdAt: 1, updatedAt: 1
})

describe('plugin task persistence', () => {
  it('recovers running tasks as paused, retaining checkpoints and budgets', () => {
    const task = fixture()
    const recovered = recoverPluginTasks([task])[0]!
    expect(recovered.status).toBe('paused')
    expect(recovered.data).toEqual(task.data)
    expect(recovered.tokens).toBe(42)
    expect(task.status).toBe('running')
    expect(recoverPluginTasks([{ ...task, status: 'completed' }])[0]!.status).toBe('completed')
  })
  it('isolates snapshots and flushes before acknowledging writes', async () => {
    const data = { pluginTasks: [] as PluginConversationTask[] }
    const flush = vi.fn(async () => {})
    const domain = new PluginTaskDomain({ snapshot: () => data, mutate: (fn: (data: unknown) => void) => fn(data), flushCore: flush } as unknown as JsonStore)
    await domain.save(fixture())
    const snapshot = domain.latest('goal', 'c')!
    snapshot.rounds = 99
    expect(domain.get('t')!.rounds).toBe(1)
    expect(domain.latest('other', 'c')).toBeNull()
    expect(flush).toHaveBeenCalledOnce()
  })
  it('propagates durable write failures instead of acknowledging a checkpoint', async () => {
    const domain = new PluginTaskDomain({ mutate: (fn: (data: unknown) => void) => fn({ pluginTasks: [] }),
      flushCore: async () => { throw new Error('disk full') } } as unknown as JsonStore)
    await expect(domain.save(fixture())).rejects.toThrow('disk full')
  })
})
