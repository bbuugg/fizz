/** Goal 只定义本轮提示词、验收工具与续轮策略。检查点和预算由 ctx.tasks 管理。 */
import { defineTool as tool } from '@fizz/plugin/tool-definition'
import { z } from 'zod'
import type { Context } from '@fizz/plugin'
import { messages } from '../locales'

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
const goalDataSchema = z.object({
  goal: z.string().trim().min(1).max(8000),
  report: reportSchema.optional(),
  reportedRound: z.number().int().nonnegative().optional(),
  noProgress: z.number().int().nonnegative().default(0)
})
export type GoalData = z.infer<typeof goalDataSchema>

export function validateReport(report: GoalReport, previous?: GoalReport): void {
  const names = report.criteria.map(item => item.text)
  if (new Set(names).size !== names.length) throw new Error('Acceptance criteria must have unique names.')
  if (previous) {
    const previousNames = new Set(previous.criteria.map(item => item.text))
    if (names.length !== previousNames.size || names.some(name => !previousNames.has(name))) {
      throw new Error('Do not add, remove or rename acceptance criteria after the first checkpoint.')
    }
  }
  if (report.decision === 'complete' && (report.next || report.blocker || report.criteria.some(item => !item.done || !item.evidence))) {
    throw new Error('Completion requires all criteria done with evidence, no remaining work and no blocker.')
  }
  if (report.decision === 'waiting' && !report.blocker) throw new Error('Explain what user input is needed.')
}

export function progressKey(report?: GoalReport): string {
  return JSON.stringify({
    criteria: report?.criteria.map(item => [item.text, item.done, item.evidence]) ?? [],
    plan: report?.plan ?? [], next: report?.next ?? '', blocker: report?.blocker ?? ''
  })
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

function configuredInteger(config: unknown, key: string, fallback: number, max: number): number {
  const value = typeof config === 'object' && config !== null
    ? (config as Record<string, unknown>)[key] : undefined
  const number = typeof value === 'string' ? Number(value) : value
  return typeof number === 'number' && Number.isSafeInteger(number) && number >= 1
    ? Math.min(max, number) : fallback
}

/** 设置项 `reportDescription` 的默认值（`plugin.json` 里同一份文案，改文案两边一起改） */
export const GOAL_REPORT_DESCRIPTION = 'Save goal acceptance criteria, concrete progress, verification evidence and the next action. This does not bypass host budgets or stop controls.'

const commandSchema = z.object({ conversationId: z.string().min(1), id: z.string().min(1) })
const startSchema = commandSchema.extend({
  text: z.string().trim().min(1).max(8000), authorized: z.literal(true), workspaceId: z.string().optional()
})
const controlSchema = commandSchema.extend({
  action: z.enum(['pause', 'resume', 'stop']), authorized: z.boolean().optional()
})

export default {
  name: 'goal',
  apply(ctx: Context, config?: unknown) {
    if (ctx.has('i18n')) ctx.i18n.provide(messages)
    const rawReportDescription =
      typeof config === 'object' && config !== null
        ? (config as Record<string, unknown>).reportDescription
        : undefined
    const reportDescription =
      typeof rawReportDescription === 'string' && rawReportDescription.trim()
        ? rawReportDescription.trim()
        : GOAL_REPORT_DESCRIPTION
    ctx.inject(['tasks', 'rpc'], c => {
      const tasks = c.tasks.define<GoalData>({
        kind: 'goal',
        limits: {
          maxRounds: configuredInteger(config, 'maxRounds', 20, 100),
          maxDurationMs: configuredInteger(config, 'maxMinutes', 60, 1440) * 60000,
          maxTokens: configuredInteger(config, 'maxTokens', 500000, 5000000)
        },
        parse: value => goalDataSchema.parse(value),
        prepare({ rounds, data }, checkpoint, log) {
          const round = rounds + 1
          const text = [
            round === 1 ? `Goal:\n${data.goal}` : `Continue the existing goal, not a new task:\n${data.goal}`,
            data.report ? `Last checkpoint criteria and evidence:\n${JSON.stringify({ criteria: data.report.criteria, next: data.report.next, blocker: data.report.blocker })}` : 'Establish the acceptance criteria and start working.',
            'Work within this turn\'s normal step limit. Save a goal_report checkpoint before finishing.'
          ].join('\n\n')
          return { text, plugin: {
            name: 'goal:turn',
            apply(turnCtx: Context) {
              turnCtx.prompt.section('goal:rules', GOAL_RULES, { priority: 50 })
              turnCtx.tools.register('goal_report', tool({
                description: reportDescription,
                parameters: reportSchema,
                execute: async input => {
                  const report = reportSchema.parse(input)
                  await checkpoint(current => {
                    validateReport(report, current.report)
                    return { ...current, report, reportedRound: round }
                  })
                  log(report.summary)
                  return { saved: true, decision: report.decision }
                }
              }), { origin: 'plugin', source: 'goal', label: '提交目标进展', icon: 'check' })
            }
          } }
        },
        decide(before, { data, rounds }) {
          const report = data.reportedRound === rounds ? data.report : undefined
          if (report?.decision === 'complete') {
            validateReport(report, before.report)
            return { status: 'completed', reason: report.summary }
          }
          if (report?.decision === 'waiting') return { status: 'waiting', reason: report.blocker }
          const noProgress = !report || progressKey(report) === progressKey(before.report) ? before.noProgress + 1 : 0
          return noProgress >= 2
            ? { status: 'paused', data: { ...data, noProgress }, reason: c.has('i18n') ? c.i18n.t('reason.noProgress') : messages.zh['reason.noProgress'] }
            : { status: 'continue', data: { ...data, noProgress } }
        }
      })
      c.rpc.handle('get', payload => tasks.get(commandSchema.pick({ conversationId: true }).parse(payload).conversationId))
      c.rpc.handle('start', payload => {
        const { text, ...input } = startSchema.parse(payload)
        return tasks.start({ ...input, title: text, data: { goal: text, noProgress: 0 } })
      })
      c.rpc.handle('control', payload => tasks.control(controlSchema.parse(payload)))
    })
  }
}
