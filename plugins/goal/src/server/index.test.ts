/** 防回归：普通聊天零注入；不能漏掉验收项或把没验证的工作直接判完成；空转必须停；状态持久化在插件自己的存储。 */
import { describe, expect, it, vi } from 'vitest'
import { createManagedTasks, createAppContext, HooksService, PromptService, RpcService, ToolsService, type Plugin } from '@fizz/plugin'
import goal, { progressKey, validateReport, type GoalReport } from './index'

const report = (): GoalReport => ({
  summary: 'done',
  plan: ['implement', 'verify'],
  criteria: [{ text: 'tests', done: true, evidence: 'vitest: 3 passed' }],
  next: '',
  blocker: '',
  decision: 'complete'
})

describe('goal policy', () => {
  it('does not change ordinary turns', async () => {
    const ctx = createAppContext()
    ctx.set('prompt', new PromptService(ctx))
    ctx.set('tools', new ToolsService(ctx))
    ctx.set('hooks', new HooksService(ctx))
    ctx.plugin(goal)
    expect(await ctx.prompt.render()).toBe('')
    expect(ctx.tools.entries()).toEqual([])
    await ctx.dispose()
  })

  it('rejects missing evidence, unfinished work and deleted criteria', () => {
    expect(() => validateReport(report())).not.toThrow()
    expect(() => validateReport({ ...report(), next: 'more work' })).toThrow()
    expect(() => validateReport({ ...report(), criteria: [{ text: 'tests', done: true, evidence: '' }] })).toThrow()
    expect(() => validateReport(report(), { ...report(), criteria: [{ text: 'security', done: false, evidence: '' }] })).toThrow()
  })

  it('treats rephrased summaries as no new progress', () => {
    const a = { ...report(), decision: 'continue' as const }
    const b = { ...a, summary: 'another wording' }
    expect(progressKey(a)).toBe(progressKey(b))
  })

  it('pauses after two rounds without checkpoints and persists to plugin storage', async () => {
    const ctx = createAppContext()
    const storage = new Map<string, unknown>()
    const runs: Array<Promise<void>> = []
    let turns = 0
    const rpc = new RpcService(ctx)
    ctx.set('rpc', rpc)
    ctx.set('storage', {
      readJson: async (key: string, fallback: unknown) => (storage.has(key) ? structuredClone(storage.get(key)) : fallback),
      writeJson: async (key: string, value: unknown) => { storage.set(key, structuredClone(value)) }
    } as never)
    ctx.set('stream', { emit: vi.fn() } as never)
    ctx.set('tasks', {
      start: async (input: { run: (task: { signal: AbortSignal; log: (text: string) => void }) => Promise<void> }) => {
        runs.push(input.run({ signal: new AbortController().signal, log: vi.fn() }))
      },
      cancel: vi.fn(async () => {}),
      isRunning: () => false
    } as never)
    ctx.set('turns', {
      validate: vi.fn(async () => {}),
      run: vi.fn(async (_input: { text: string; plugin?: Plugin }) => {
        turns++
        return { finishReason: 'stop', permissionMode: 'full', tokens: 10, userIntervened: false }
      })
    } as never)
    ctx.set('tasks', createManagedTasks('goal', ctx.tasks, ctx.turns, ctx.storage, vi.fn()))
    ctx.plugin(goal)
    await ctx.ready
    const task = await rpc.invoke('start', {
      conversationId: 'c',
      id: 'task-12345678',
      text: 'fix it',
      authorized: true
    }) as { status: string; rounds: number }
    expect(task.status).toBe('running')
    await runs[0]
    const after = await rpc.invoke('get', { conversationId: 'c' }) as { status: string; reason?: string; rounds: number }
    expect(turns).toBe(2)
    expect(after.rounds).toBe(2)
    expect(after.status).toBe('paused')
    expect(after.reason).toContain('连续两轮')
    expect(storage.has('tasks.json')).toBe(true)
    await ctx.dispose()
  })

  it('continues from durable evidence, mounts reports only in task turns, and finishes after verified criteria', async () => {
    const ctx = createAppContext()
    const storage = new Map<string, unknown>()
    const runs: Array<Promise<void>> = []
    const inputs: string[] = []
    let turns = 0
    const rpc = new RpcService(ctx)
    ctx.set('rpc', rpc)
    ctx.set('storage', {
      readJson: async (key: string, fallback: unknown) => (storage.has(key) ? structuredClone(storage.get(key)) : fallback),
      writeJson: async (key: string, value: unknown) => { storage.set(key, structuredClone(value)) }
    } as never)
    ctx.set('stream', { emit: vi.fn() } as never)
    ctx.set('tasks', {
      start: async (input: { run: (task: { signal: AbortSignal; log: (text: string) => void }) => Promise<void> }) => {
        runs.push(input.run({ signal: new AbortController().signal, log: vi.fn() }))
      },
      cancel: vi.fn(async () => {}),
      isRunning: () => false
    } as never)
    ctx.set('turns', {
      validate: vi.fn(async () => {}),
      run: vi.fn(async (input: { text: string; plugin?: Plugin }) => {
        turns++
        inputs.push(input.text)
        const turnCtx = createAppContext()
        turnCtx.set('prompt', new PromptService(turnCtx))
        turnCtx.set('tools', new ToolsService(turnCtx))
        turnCtx.plugin(input.plugin!)
        const entry = turnCtx.tools.entries().find(item => item.name === 'goal_report')!
        expect(entry).toBeDefined()
        const execute = (entry.tool as { execute: (value: unknown) => Promise<unknown> }).execute
        await execute(turns === 1
          ? {
              ...report(),
              decision: 'continue',
              criteria: [{ text: 'tests', done: false, evidence: 'implemented; verification pending' }],
              next: 'verify'
            }
          : report())
        await turnCtx.dispose()
        return { finishReason: 'stop', permissionMode: 'full', tokens: 10, userIntervened: false }
      })
    } as never)
    ctx.set('tasks', createManagedTasks('goal', ctx.tasks, ctx.turns, ctx.storage, vi.fn()))
    ctx.plugin(goal)
    await ctx.ready
    await rpc.invoke('start', {
      conversationId: 'c',
      id: 'task-12345678',
      text: 'fix it',
      authorized: true
    })
    await runs[0]
    expect(turns).toBe(2)
    expect(inputs[1]).toContain('implemented; verification pending')
    const after = await rpc.invoke('get', { conversationId: 'c' }) as { status: string; reason?: string }
    expect(after.status).toBe('completed')
    expect(after.reason).toBe('done')
    await ctx.dispose()
  })
})
