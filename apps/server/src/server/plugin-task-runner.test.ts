/** 防回归：目标续跑不能绕过预算、停止或动态降权；不启动真实 Agent / 进程。 */
import { describe, expect, it, vi } from 'vitest'
import type { PluginConversationTask } from '@fizz/contracts'
import { executePluginTask, type TaskRunnerDeps } from './plugin-task-runner'

function fixture() {
  let task: PluginConversationTask = { id: 'task-id', pluginId: 'goal', kind: 'goal', workspaceId: 'w', conversationId: 'c',
    title: 'goal', data: {}, status: 'running', rounds: 0, tokens: 0, elapsedMs: 0, createdAt: 0, updatedAt: 0,
    limits: { maxRounds: 2, maxDurationMs: 100000, maxTokens: 100 } }
  const turn = vi.fn(async () => ({ finishReason: 'done', permissionMode: 'full', tokens: 40 }))
  const deps: TaskRunnerDeps = { repository: { get: () => structuredClone(task), save: async value => { task = structuredClone(value) } },
    validate: vi.fn(async () => {}), turn, now: () => 1 }
  return { deps, turn, get: () => task, pause: () => { task.status = 'paused' } }
}

describe('plugin task execution gates', () => {
  it('retains the single-turn path and stops at the total round budget', async () => {
    const f = fixture()
    await executePluginTask('task-id', async runtime => {
      await runtime.turn('one')
      await runtime.turn('two')
      await runtime.turn('must not run')
    }, new AbortController().signal, vi.fn(), f.deps)
    expect(f.turn).toHaveBeenCalledTimes(2)
    expect(f.get()).toMatchObject({ rounds: 2, tokens: 80, status: 'paused' })
    expect(f.get().reason).toContain('Round budget')
  })
  it('stops at token budget, even if the plugin asks for another turn', async () => {
    const f = fixture()
    f.get().limits.maxTokens = 30
    await executePluginTask('task-id', async runtime => {
      await runtime.turn('one')
      await runtime.turn('two')
    }, new AbortController().signal, vi.fn(), f.deps)
    expect(f.turn).toHaveBeenCalledTimes(1)
    expect(f.get().status).toBe('paused')
  })
  it('rechecks pause after asynchronous validation', async () => {
    const f = fixture()
    f.deps.validate = async () => { f.pause() }
    await executePluginTask('task-id', runtime => runtime.turn('must not run'), new AbortController().signal, vi.fn(), f.deps)
    expect(f.turn).not.toHaveBeenCalled()
    expect(f.get().status).toBe('paused')
  })
  it('cannot restart after a normal stop or permission downgrade', async () => {
    for (const result of [{ finishReason: 'aborted', permissionMode: 'full', tokens: 2 }, { finishReason: 'done', permissionMode: 'readonly', tokens: 2 }]) {
      const f = fixture()
      f.turn.mockResolvedValue(result)
      await executePluginTask('task-id', async runtime => {
        await runtime.turn('one')
        await runtime.turn('must not run')
      }, new AbortController().signal, vi.fn(), f.deps)
      expect(f.turn).toHaveBeenCalledTimes(1)
      expect(f.get().status).toBe('paused')
    }
  })
  it('passes a live guard into startup so cancellation during preparation cannot start a run', async () => {
    const f = fixture()
    f.deps.turn = async (_task, _text, _plugin, _signal, guard) => {
      expect(guard()).toBe(true)
      f.pause()
      expect(guard()).toBe(false)
      return { finishReason: 'aborted', permissionMode: 'full', tokens: 0 }
    }
    await executePluginTask('task-id', runtime => runtime.turn('one'), new AbortController().signal, vi.fn(), f.deps)
    expect(f.get().status).toBe('paused')
  })
  it('pauses after user intervention even if the model has reported completion', async () => {
    const f = fixture()
    f.deps.turn = async () => ({ finishReason: 'done', permissionMode: 'full', tokens: 1, userIntervened: true })
    await executePluginTask('task-id', async runtime => {
      await runtime.turn('one')
      await runtime.finish('completed', 'must not complete')
    }, new AbortController().signal, vi.fn(), f.deps)
    expect(f.get().status).toBe('paused')
    expect(f.get().reason).toContain('User messages')
  })
  it('revalidates live permission and plugin availability before accepting completion', async () => {
    const f = fixture()
    let allowed = true
    f.deps.validate = async () => { if (!allowed) throw new Error('Plugin disabled or permission changed') }
    f.deps.turn = async () => {
      allowed = false
      return { finishReason: 'done', permissionMode: 'full', tokens: 4 }
    }
    await executePluginTask('task-id', async runtime => {
      await runtime.turn('one')
      await runtime.finish('completed', 'must not complete')
    }, new AbortController().signal, vi.fn(), f.deps)
    expect(f.get()).toMatchObject({ status: 'paused', tokens: 4 })
    expect(f.get().reason).toContain('Plugin disabled')
  })
  it('aborts at the active-time deadline and retains the checkpoint', async () => {
    vi.useFakeTimers()
    try {
      const f = fixture()
      f.get().limits.maxDurationMs = 10
      f.deps.turn = async (_task, _text, _plugin, signal) => {
        await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
        return { finishReason: 'aborted', permissionMode: 'full', tokens: 3 }
      }
      const executing = executePluginTask('task-id', async runtime => {
        await runtime.checkpoint({ progress: 'saved' })
        await runtime.turn('one')
      }, new AbortController().signal, vi.fn(), f.deps)
      await vi.advanceTimersByTimeAsync(11)
      await executing
      expect(f.get()).toMatchObject({ status: 'paused', data: { progress: 'saved' }, tokens: 3 })
      expect(f.get().reason).toContain('Time budget')
    } finally { vi.useRealTimers() }
  })
})
