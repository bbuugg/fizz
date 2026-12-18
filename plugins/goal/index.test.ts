/** 防回归：普通聊天零注入；不能漏掉验收项或把没验证的工作直接判完成；空转必须停。 */
import { describe, expect, it, vi } from 'vitest'
import { createAppContext, HooksService, PromptService, ToolsService, type Plugin, type PluginTaskRuntime } from '@fizz/plugin'
import type { PluginConversationTask } from '@fizz/contracts'
import goal, { runGoal, validateReport, type GoalReport } from './index'

const report = (): GoalReport => ({ summary: 'done', plan: ['implement', 'verify'], criteria: [{ text: 'tests', done: true, evidence: 'vitest: 3 passed' }], next: '', blocker: '', decision: 'complete' })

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
  it('pauses after two rounds with no checkpoints', async () => {
    const task = { status: 'running', rounds: 0, data: { goal: 'fix it', noProgress: 0 } } as PluginConversationTask
    const turn = vi.fn(async () => { task.rounds++ })
    const finish = vi.fn(async () => { task.status = 'paused' })
    await runGoal({ signal: new AbortController().signal, snapshot: () => structuredClone(task), turn,
      checkpoint: async data => { task.data = data }, log: vi.fn(), finish } as PluginTaskRuntime)
    expect(turn).toHaveBeenCalledTimes(2)
    expect(finish).toHaveBeenCalledWith('paused', expect.stringContaining('连续两轮'))
  })
  it('continues from durable evidence, mounts reports only in task turns, and finishes after verified criteria', async () => {
    const task = { status: 'running', rounds: 0, data: { goal: 'fix it', noProgress: 0 } } as PluginConversationTask
    const inputs: string[] = []
    const finish = vi.fn(async (status: PluginConversationTask['status']) => { task.status = status })
    const runtime = {
      signal: new AbortController().signal, snapshot: () => structuredClone(task),
      checkpoint: async (data: unknown) => { task.data = data }, log: vi.fn(), finish,
      turn: async (text: string, plugin?: Plugin) => {
        task.rounds++
        inputs.push(text)
        const ctx = createAppContext()
        ctx.set('prompt', new PromptService(ctx))
        ctx.set('tools', new ToolsService(ctx))
        ctx.plugin(plugin!)
        const entry = ctx.tools.entries().find(item => item.name === 'goal_report')!
        expect(entry).toBeDefined()
        const execute = (entry.tool as { execute: (input: unknown) => Promise<unknown> }).execute
        await execute(task.rounds === 1 ? { ...report(), decision: 'continue', criteria: [{ text: 'tests', done: false, evidence: 'implemented; verification pending' }], next: 'verify' } : report())
        await ctx.dispose()
      }
    }
    await runGoal(runtime as PluginTaskRuntime)
    expect(task.rounds).toBe(2)
    expect(inputs[1]).toContain('implemented; verification pending')
    expect(finish).toHaveBeenCalledWith('completed', 'done')
  })
})
