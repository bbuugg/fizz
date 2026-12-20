/** Goal 的策略完全留在插件：普通聊天不挂工具、不改提示词；宿主只提供受控的 turn 端口。 */
import { tool } from 'ai'
import { z } from 'zod'
import type { Context, PluginTaskRuntime, PluginTasksService } from '@fizz/plugin'

const reportSchema = z.object({
  summary: z.string().trim().min(1).max(2000),
  plan: z.array(z.string().trim().min(1).max(500)).min(1).max(20),
  criteria: z.array(z.object({
    text: z.string().trim().min(1).max(500), done: z.boolean(), evidence: z.string().trim().max(2000)
  })).min(1).max(30),
  next: z.string().trim().max(2000),
  blocker: z.string().trim().max(2000),
  decision: z.enum(['continue', 'waiting', 'complete'])
})
export type GoalReport = z.infer<typeof reportSchema>
export interface GoalData { goal: string; report?: GoalReport; reportedRound?: number; noProgress: number }

export function validateReport(report: GoalReport, previous?: GoalReport): void {
  const names = report.criteria.map(item => item.text)
  if (new Set(names).size !== names.length) throw new Error('Acceptance criteria must have unique names.')
  if (previous?.criteria.some(item => !names.includes(item.text))) {
    throw new Error('Do not remove or rename acceptance criteria. Report unfinished items honestly.')
  }
  if (report.decision === 'complete' && (report.next || report.blocker || report.criteria.some(item => !item.done || !item.evidence))) {
    throw new Error('Completion requires all criteria done with evidence, no remaining work and no blocker.')
  }
  if (report.decision === 'waiting' && !report.blocker) throw new Error('Explain what user input is needed.')
}

export function progressKey(report?: GoalReport): string {
  // 不把「换一种说法的摘要」算新进展。相同验收状态与证据连跑两轮就暂停。
  return JSON.stringify(report?.criteria.map(item => [item.text, item.done, item.evidence]) ?? [])
}

const GOAL_RULES = `You are executing a persistent user goal across bounded turns.
First establish explicit acceptance criteria from the user's goal, then implement and verify incrementally.
Use goal_report to save checkpoints before ending each turn and before the final step budget is exhausted.
Do real work; do not stop merely to ask whether to continue. The host will schedule another turn when needed.
Use decision=waiting for missing credentials, consequential ambiguity or decisions that require the user; do not guess.
Respect all project instructions and permission boundaries. Goal mode does not authorize unrelated work, publishing, payments, commits or extra runtime validation.
Evidence must describe actual tool results or deliverables. Never claim tests passed when not run; distinguish unverified work.
Do not remove acceptance criteria to declare success. Use complete only when all criteria are met with evidence and nothing remains.
After the final report, give the user a concise handoff: completed work, verification, and any remaining limitations.`

export async function runGoal(task: PluginTaskRuntime): Promise<void> {
  while (!task.signal.aborted && task.snapshot().status === 'running') {
    const before = task.snapshot().data as GoalData
    const round = task.snapshot().rounds + 1
    const turnPlugin = {
      name: 'goal:turn',
      apply(ctx: Context) {
        ctx.prompt.section('goal:rules', GOAL_RULES, { priority: 50 })
        ctx.tools.register('goal_report', tool({
          description: 'Save goal acceptance criteria, concrete progress, verification evidence and the next action. This does not bypass host budgets or stop controls.',
          inputSchema: reportSchema,
          execute: async input => {
            const report = reportSchema.parse(input)
            const current = task.snapshot().data as GoalData
            validateReport(report, current.report)
            await task.checkpoint({ ...current, report, reportedRound: round })
            task.log(report.summary)
            return { saved: true, decision: report.decision }
          }
        }), { origin: 'plugin', source: 'goal' })
      }
    }
    const text = [
      round === 1 ? `Goal:\n${before.goal}` : `Continue the existing goal, not a new task:\n${before.goal}`,
      before.report ? `Last durable checkpoint:\n${JSON.stringify(before.report)}` : 'Establish the acceptance criteria and start working.',
      'Work within this turn\'s normal step limit. Save a goal_report checkpoint before finishing.'
    ].join('\n\n')
    await task.turn(text, turnPlugin)
    const after = task.snapshot().data as GoalData
    const report = after.reportedRound === round ? after.report : undefined
    if (report?.decision === 'complete') {
      validateReport(report, before.report)
      await task.finish('completed', report.summary)
      return
    }
    if (report?.decision === 'waiting') {
      await task.finish('waiting', report.blocker)
      return
    }
    const noProgress = !report || progressKey(report) === progressKey(before.report) ? before.noProgress + 1 : 0
    await task.checkpoint({ ...after, noProgress })
    if (noProgress >= 2) {
      await task.finish('paused', '连续两轮没有新的验收进展或检查点，请检查会话 / No new checkpoint progress for two rounds')
      return
    }
  }
}

const commandSchema = z.object({ conversationId: z.string().min(1), id: z.string().min(1) })

export default {
  name: 'goal',
  apply(ctx: Context, config?: { maxRounds?: number; maxMinutes?: number; maxTokens?: number }) {
    ctx.inject(['ui'], c => {
      for (const setting of [
        { id: 'maxRounds', title: '总轮数上限 / Maximum rounds', default: 20, min: 1, max: 100 },
        { id: 'maxMinutes', title: '运行时长上限（分钟）/ Active minutes', default: 60, min: 1, max: 1440 },
        { id: 'maxTokens', title: '累计 token 上限 / Total token budget', default: 500000, min: 1, max: 5000000 }
      ]) c.ui.setting({ ...setting, type: 'number', integer: true })
    })
    ctx.inject(['tasks'], c => {
      const tasks = c.get<PluginTasksService>('tasks')!
      tasks.define('goal', runGoal)
      c.inject(['rpc'], rpcContext => {
        rpcContext.rpc.handle('get', payload => {
          const { conversationId } = commandSchema.pick({ conversationId: true }).parse(payload)
          return tasks.get(conversationId)
        })
        rpcContext.rpc.handle('start', async payload => {
          const input = commandSchema.extend({ goal: z.string().trim().min(1).max(8000), authorized: z.literal(true) }).parse(payload)
          return tasks.start({ ...input, title: input.goal, kind: 'goal', data: { goal: input.goal, noProgress: 0 },
            limits: { maxRounds: config?.maxRounds ?? 20, maxDurationMs: (config?.maxMinutes ?? 60) * 60000, maxTokens: config?.maxTokens ?? 500000 } })
        })
        rpcContext.rpc.handle('control', payload => {
          const input = commandSchema.extend({ action: z.enum(['pause', 'resume', 'stop']), authorized: z.boolean().optional() }).parse(payload)
          return tasks.control(input.conversationId, input.id, input.action, input.authorized)
        })
      })
    })
  }
}
