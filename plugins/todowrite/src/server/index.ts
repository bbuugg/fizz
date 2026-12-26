/**
 * 内置插件：多步任务的待办清单工具（`todowrite`）。
 *
 * 模型用它**提交整份清单**（content / priority / status），`execute` 原样返回这份数组 ——
 * 没有独立存储：结果随消息历史落盘，界面按工具名渲染成勾选清单 + 进度
 * （见 `packages/agent-kit` 的 PartView）。
 *
 * 什么时候用、怎么维护写在 description 里；跨轮的「动态重规划」习惯由系统提示词的
 * 任务规划段落补（见 `@fizz/agent` 的 prompt.ts）—— 那两处一个是工具契约，一个是行为约定。
 *
 * ## 依赖只有 `tools`
 *
 * 不读工作区、不碰会话证据，`ctx.inject(['tools'], …)` 就够了（设置页那次 inspect 没有
 * tools 也无所谓：这里没有设置项要声明）。
 *
 * ## 子智能体那份
 *
 * 子 run 是独立 `streamText`、不经过插件，所以由父轮把**同一个工具对象**传下去
 * （见 `@fizz/agent` 的 subagents.ts）—— 两边不会出现两份定义。
 *
 * ## 停用它
 *
 * 设置 →「插件」里关掉「待办清单」。关掉后模型不再有清单工具，系统提示词里那段
 * 「用 `todowrite` 规划」的约定也就无从落地（提示词是快照，闸门在工具）。
 *
 * ⚠️ 容器型项目的运行时也内联本文件（`docker/container-project/runtime/entry.ts`），
 * 所以这里**只准用 `ai` / `zod`**，不要 import `@fizz/*`。
 */
import { tool } from 'ai'
import { z } from 'zod'

export const TODOWRITE_DESCRIPTION = `Create and maintain a structured task list for the current coding session. Tracks progress, organizes multi-step work, and surfaces status to the user.

## When to use
Use proactively when:
- The task requires 3+ distinct steps or actions (not just 3 tool calls for a single conceptual step)
- The work is non-trivial and benefits from planning
- The user provides multiple tasks (numbered or comma-separated) or explicitly asks for a todo list
- New instructions arrive - capture them as todos
- You start a task - mark it \`in_progress\` (only one at a time) before working
- You finish a task - mark it \`completed\` and add any follow-ups discovered during the work

## When NOT to use
Skip when:
- The work is a single, straightforward task (or <3 trivial steps)
- The request is purely informational or conversational
- Tracking adds no organizational value

## States
- \`pending\` - not started
- \`in_progress\` - actively working (exactly ONE at a time)
- \`completed\` - finished successfully
- \`cancelled\` - no longer needed

## Rules
- Update status in real time; don't batch completions
- Mark \`completed\` only after the required work is actually done, including any required verification. Never based on intent.
- Keep exactly one \`in_progress\` while work remains
- If blocked or partial, keep it \`in_progress\` and add a follow-up todo describing the blocker
- Preserve user-provided commands verbatim (flags, args, order)
- Items should be specific and actionable; break large work into smaller steps

## Examples

Use it:
- "Add a dark mode toggle and run the tests" -> multi-step feature + explicit verification
- "Rename getCwd -> getCurrentWorkingDirectory across the repo" -> grep reveals 15 occurrences in 8 files
- "Implement registration, catalog, cart, checkout" -> multiple complex features

Skip it:
- "How do I print Hello World in Python?" -> informational
- "Add a comment to calculateTotal" -> single edit
- "Run npm install and tell me what happened" -> one command

When in doubt, use it.`

/**
 * 插件 ctx 的最小结构化类型（不 import `@fizz/plugin`）：插件目录可能不在仓库里，
 * 指望能解析到 workspace 包不可靠；`ai` / `zod` 是例外（工具要建 schema）。
 */
interface PluginCtx {
  inject(deps: string[], cb: (c: PluginCtx) => void | (() => void)): unknown
  tools: { register: (name: string, tool: unknown, opts?: unknown) => unknown }
}

export default {
  name: 'todowrite',
  inject: [],

  apply(ctx: PluginCtx) {
    ctx.inject(['tools'], (c) => {
      c.tools.register(
        'todowrite',
        tool({
          description: TODOWRITE_DESCRIPTION,
          inputSchema: z.object({
            todos: z
              .array(
                z.object({
                  content: z.string().describe('Brief description of the task'),
                  priority: z.string().describe('Priority level of the task: high, medium, low'),
                  status: z
                    .string()
                    .describe('Current status of the task: pending, in_progress, completed, cancelled')
                })
              )
              .describe('The updated todo list')
          }),
          // 不改写 content，保留命令、flags 和原始顺序。工具结果本身就是完整清单。
          execute: async ({ todos }: { todos: unknown[] }) => todos
        }),
        { source: 'todowrite', label: '更新待办清单', icon: 'list' }
      )
    })
  }
}
