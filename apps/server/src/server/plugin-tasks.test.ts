/** 防回归：RPC 实例之间仍须串行去重；显式授权、项目范围、降权与停用均不能绕过。无真实 I/O。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginConversationTask } from '@fizz/contracts'

const f = vi.hoisted(() => ({
  tasks: new Map<string, PluginConversationTask>(), permission: 'full', enabled: true,
  background: vi.fn(), active: false,
  conversation: { id: 'c', workspaceId: 'w', backend: 'builtin', configId: 'm', modelId: 'model', messages: [] },
}))
vi.mock('./state', () => ({ store: {}, domain: {
  getConversation: (id: string) => id === 'c' ? f.conversation : undefined,
  getWorkspace: () => ({ id: 'w', path: '/project' }), resolveModelConfig: vi.fn(), getConversationQueue: () => [],
} }))
vi.mock('@fizz/workspace', () => ({ PluginTaskDomain: class {
  get(id: string) { const task = f.tasks.get(id); return task ? structuredClone(task) : undefined }
  latest(pluginId: string, conversationId: string) { return structuredClone([...f.tasks.values()].filter(task => task.pluginId === pluginId && task.conversationId === conversationId).at(-1) ?? null) }
  list(conversationId: string) { return structuredClone([...f.tasks.values()].filter(task => task.conversationId === conversationId)) }
  async save(task: PluginConversationTask) { f.tasks.set(task.id, structuredClone(task)) }
} }))
vi.mock('./plugin-roots', () => ({
  discoverServerPlugins: async () => [{ id: 'goal', enabled: f.enabled }], withRuntimeConfig: (items: unknown[]) => items,
}))
vi.mock('./prefs', () => ({ agentPrefs: () => ({ permissionMode: f.permission }) }))
vi.mock('./chat-run', () => ({ findActiveByConversation: () => f.active, abortRun: vi.fn() }))
vi.mock('./background-tasks', () => ({ startBackgroundTask: f.background }))

import { controlPluginTask, createPluginTasksService, listPluginTasks } from './plugin-tasks'

function service() {
  const result = createPluginTasksService({ id: 'goal' }, 'w')
  result.define('goal', async () => {})
  return result
}
const input = (id = 'task-12345678') => ({ id, conversationId: 'c', kind: 'goal', title: 'goal', data: {}, authorized: true,
  limits: { maxRounds: 3, maxDurationMs: 60000, maxTokens: 1000 } })

beforeEach(() => {
  f.tasks.clear()
  f.permission = 'full'
  f.enabled = true
  f.active = false
  f.background.mockReset().mockReturnValue({ cancel: vi.fn(async () => null) })
})

describe('plugin task host', () => {
  it('serializes two independent RPC contexts and starts only one active goal', async () => {
    const results = await Promise.allSettled([service().start(input('unique-task-1')), service().start(input('unique-task-2'))])
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
    expect(f.tasks.size).toBe(1)
    expect(f.background).toHaveBeenCalledOnce()
  })
  it('rejects missing authorization, wrong scope, disabled plugins and non-full permission', async () => {
    await expect(service().start({ ...input(), authorized: false })).rejects.toThrow('授权')
    await expect(service().start({ ...input(), conversationId: 'other' })).rejects.toThrow('当前项目')
    f.permission = 'readonly'
    await expect(service().start(input())).rejects.toThrow('完全访问')
    f.permission = 'full'
    f.enabled = false
    await expect(service().start(input())).rejects.toThrow('停用')
    expect(f.background).not.toHaveBeenCalled()
  })
  it('does not overwrite a stopped task with an asynchronously resuming snapshot', async () => {
    f.tasks.set('resume-task', { ...input('resume-task'), pluginId: 'goal', workspaceId: 'w', status: 'paused', rounds: 1,
      tokens: 2, elapsedMs: 5, createdAt: 1, updatedAt: 1 })
    const resume = service().control('c', 'resume-task', 'resume', true)
    const stop = service().control('c', 'resume-task', 'stop')
    await Promise.all([resume, stop])
    expect(f.tasks.get('resume-task')!.status).toBe('stopped')
  })
  it('keeps read and stop available after plugin removal, while rejecting resume', async () => {
    f.tasks.set('removed-task', { ...input('removed-task'), pluginId: 'goal', workspaceId: 'w', status: 'paused', rounds: 1,
      tokens: 2, elapsedMs: 5, createdAt: 1, updatedAt: 1 })
    f.enabled = false
    expect(listPluginTasks('c')).toHaveLength(1)
    await expect(controlPluginTask('c', 'removed-task', 'resume', true)).rejects.toThrow('停用')
    expect((await controlPluginTask('c', 'removed-task', 'stop')).status).toBe('stopped')
  })
})
