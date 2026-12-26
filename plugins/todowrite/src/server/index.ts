/**
 * 内置插件：多步任务的待办清单工具（`todowrite`）。
 *
 * 模型用它**提交整份清单**（content / priority / status），`execute` 原样返回这份数组 ——
 * 没有独立存储：结果随消息历史落盘；勾选清单与进度的界面渲染由本插件的前端半
 * （`client.tsx` 的 `tools.todowrite`）通过宿主工具渲染扩展提供。
 *
 * 工具 description 可在设置页 `toolDescription` 里手动改写（留空回退默认文案）。
 *
 * 什么时候用、怎么维护写在 description 里；跨轮的「动态重规划」习惯写在下面
 * `TODOWRITE_PLANNING_SECTION`（设置项 `planningPrompt` 的默认值，可在设置页 textarea 修改，
 * 留空即不注入），经 `ctx.prompt.section` 注入系统提示词 —— 工具契约与行为约定都归本插件，
 * 不经宿主 `prompt.ts` 写死插件工具名。
 *
 * ## 停用它
 *
 * 设置 →「插件」里关掉「待办清单」。工具与提示词段一起消失，不会出现「提示词教模型用
 * `todowrite` 但工具不存在」的分裂（与 `tool-intent` 同一原则：关掉就一起消失）。
 *
 * ## 子智能体那份
 *
 * 子 run 是独立 `streamText`、不经过插件，所以由父轮把**全部插件工具**通用透传下去
 * （见 `@fizz/agent` 的 subagents.ts）—— 两边不会出现两份定义。子智能体提示词不含本段。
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
 * 任务规划与动态重规划：跨轮的规划习惯（什么时候建清单、做到一半发现计划不对要主动改）。
 *
 * `TODOWRITE_DESCRIPTION` 里已写了怎么用；这里补的是行为约定。放在插件里而不是宿主
 * `@fizz/agent` 的提示词里：插件可开关，关掉时工具与这段提示词必须一起消失。
 *
 * 这也是设置项 `planningPrompt` 的默认值（`plugin.json` 里同一份文案，改文案两边一起改）。
 */
export const TODOWRITE_PLANNING_SECTION = [
  'Task planning (multi-step tasks):',
  '- Use `todowrite` proactively for 3+ distinct steps, non-trivial work that benefits from planning, multiple user tasks, or an explicit todo request. Set content, priority (high/medium/low), and status for every item;',
  '- **Planning is dynamic, not fixed upfront**: maintain the list as you go — mark finished items and set the next one in progress. More importantly, if later arrangements turn out wrong, drift from the user’s goal, or new needs appear, rewrite the remaining items (add/remove/edit/reorder) instead of blindly finishing the original list;',
  '- Keep exactly one item in progress at a time; make items specific (“one sentence, one action”), not vague phases;',
  '- Update status in real time, never batch completions. Mark completed only after required work and verification actually finish. If blocked, keep in_progress and add a blocker follow-up. Capture new instructions, preserve user commands verbatim, and use cancelled for work no longer needed;',
  '- Do not use a todo list for simple or single-step tasks. The list is for your own tracking; do not repeat it in the reply.'
].join('\n')

interface TodoWriteConfig {
  /** 工具描述（设置页 textarea）；undefined / 留空 = 用默认 `TODOWRITE_DESCRIPTION` */
  toolDescription?: unknown
  /** 任务规划提示词正文（设置页 textarea）；undefined = 用默认值，空串 = 不注入 */
  planningPrompt?: unknown
}

/**
 * 插件 ctx 的最小结构化类型（不 import `@fizz/plugin`）：插件目录可能不在仓库里，
 * 指望能解析到 workspace 包不可靠；`ai` / `zod` 是例外（工具要建 schema）。
 */
interface PluginCtx {
  inject(deps: string[], cb: (c: PluginCtx) => void | (() => void)): unknown
  tools: { register: (name: string, tool: unknown, opts?: unknown) => unknown }
  prompt: {
    section: (id: string, text: string, opts?: { priority?: number; source?: string }) => unknown
  }
}

export default {
  name: 'todowrite',
  inject: [],

  apply(ctx: PluginCtx, config?: TodoWriteConfig) {
    // `default` 只是界面初值、不会进 config：没配过用默认文案，显式留空（''）则不注入
    const planningPrompt =
      typeof config?.planningPrompt === 'string'
        ? config.planningPrompt.trim()
        : TODOWRITE_PLANNING_SECTION
    // 工具描述可手动改写；留空回退默认（description 为空模型会看不懂工具）
    const toolDescription =
      typeof config?.toolDescription === 'string' && config.toolDescription.trim()
        ? config.toolDescription.trim()
        : TODOWRITE_DESCRIPTION
    ctx.inject(['tools', 'prompt'], (c) => {
      if (planningPrompt) {
        // priority 5：排在装配产出的内置提示词之后（与 tool-intent 同一套顺序语义）
        c.prompt.section('todowrite:planning', planningPrompt, {
          priority: 5,
          source: 'todowrite'
        })
      }
      c.tools.register(
        'todowrite',
        tool({
          description: toolDescription,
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
        {
          source: 'todowrite',
          // 容器内联挂载时不经插件运行时，显式带插件 id 供前端加载工具渲染扩展
          pluginId: 'todowrite',
          label: '更新待办清单',
          icon: 'list'
        }
      )
    })
  }
}
