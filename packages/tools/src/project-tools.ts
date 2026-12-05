/**
 * 项目管理工具组:列出 / 创建 / 删除项目(工作区)与 worktree、管理定时任务。
 *
 * 与 `tools.ts` 的工作区工具是两码事:那组绑定单个工作区根目录;这组操作的是
 * **项目清单本身**(跨工作区),所以不持 root,服务能力全部经 `deps` 注入 ——
 * `packages/tools` 不 import 领域包 / 服务端模块,保持分层与可离线验证。
 *
 * 审批策略：**与内置工具的 `guardWrite` 同一套三档**（统一由输入框那颗权限 pill 控制）：
 * - `readonly` 档：变更类直接拒绝；
 * - `confirm` 档：需要确认的操作弹审批卡；没有确认回调时按拒绝处理 —— 绝不静默放行；
 * - `full` 档（「完全访问」）：直接执行，不弹卡。用户是**显式**选的这一档，与主会话里
 *   `run_command` 在 `full` 下不问是同一口径；别在这里再偷偷加一层「无论如何都要问」，
 *   那会让同一颗 pill 对两组工具给出两种行为（2026-11 的反馈就是「部分工具不受 pill 控制」）。
 * - 默认根目录内的创建本来就是低风险免审批（`needsConfirm: false`），三档都不问。
 *
 * 哪些操作在 `confirm` 档下必弹（`needsConfirm: true`）：
 * - **整项目级操作**（根目录外的创建、删除、worktree 增删）；
 * - **定时任务的全部变更**（create / update / delete，启停也走 update）——
 *   它们要么产出「以后会自动执行」的东西（到点无人值守跑 agent），
 *   要么能改掉 / 停掉已授权的自动执行，比建个目录危险得多（`list_task_triggers` 是只读，不拦）。
 */
import { join, resolve } from 'node:path'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { repoNameFromUrl } from '@fizz/git'
import type { AgentConfirmInput, AgentWorkspace } from '@fizz/contracts/types'

/** 项目创建入参(与 lib/server/projects.ts 的 CreateProjectInput 同形,这里定义为共享契约) */
export type ProjectCreateInput =
  | { mode: 'existing'; path: string; name?: string }
  | { mode: 'new'; parentPath: string; name: string }
  | { mode: 'git'; gitUrl: string; parentPath: string; name?: string }

/**
 * 变更类工具的闸门依赖（项目工具 / 模型配置工具共用，见 `guardMutation`）。
 *
 * 拆出来是为了让 `model-tools.ts` / `mcp-tools.ts` / `acp-tools.ts` 复用同一个实现 ——
 * 这些工具的作用域都在单个工作区之外，审批口径必须与内置工具完全一致：
 * `readonly` 拒绝 / `confirm` 弹卡 / `full` 放行。
 */
export interface MutationGuardDeps {
  permissionMode: 'full' | 'confirm' | 'readonly'
  /**
   * 运行中实时读取权限档（优先于 `permissionMode`）。工具集一轮建一次，静态档会把权限
   * 快照死在整轮里；传 getter 则闸门每次调用现取 —— 用户在输入框把 pill 从「确认」切成
   * 「完全访问」后，下一次工具调用就不再弹卡（见 `guardMutation`）。
   */
  getPermissionMode?: () => 'full' | 'confirm' | 'readonly'
  requestConfirm?: (req: AgentConfirmInput) => Promise<boolean>
}

/**
 * 工具组依赖:服务端(lib/server/projects.ts + state.ts 的 domain)注入实现,
 * 验证脚本注入 mock。签名全部结构化,不引任何具体类。
 */
export interface ProjectToolsDeps extends MutationGuardDeps {
  projects: {
    createProject(input: ProjectCreateInput): Promise<AgentWorkspace>
    removeProject(id: string, input?: { deleteWorktree?: boolean }): Promise<AgentWorkspace[]>
    createWorktree(
      workspaceId: string,
      input: { identifier: string; name?: string; baseBranch?: string }
    ): Promise<AgentWorkspace>
    getDefaultProjectsRoot(): string
    isInsideProjectsRoot(path: string, root?: string): boolean
  }
  /** 定时任务:创建 / 列出 / 改 / 删 / 启停(服务端实现见 lib/server/task-triggers.ts;模型绑定由注入方补) */
  triggers: {
    create(input: TaskTriggerCreateInput): Promise<TaskTriggerCreateResult>
    /** 列出定时任务摘要;给 workspaceId 只看某个项目的(服务端同步返回) */
    list(workspaceId?: string): TaskTriggerSummary[]
    update(input: TaskTriggerUpdateInput): Promise<TaskTriggerCreateResult>
    remove(id: string): void
  }
  domainApi: {
    listWorkspaces(): AgentWorkspace[]
    getWorkspace(id: string): AgentWorkspace | undefined
  }
}

/** 「创建定时任务」入参:模型只决定**什么时候、干什么**,模型绑定由注入方补 ——
 * 触发会话要用的模型配置从当前这一轮继承,不让模型自己挑。
 */
export interface TaskTriggerCreateInput {
  workspaceId: string
  name: string
  /** cron 表达式(5 段:分 时 日 月 周);与 `at` 二选一 */
  cron?: string
  /** 一次性触发时刻(毫秒时间戳,必须晚于现在);能用 cron 表达就别用它 */
  at?: number
  /** 触发时作为用户消息发给 agent 的需求原文 */
  prompt: string
}

/** 创建结果:带上服务端算好的人话(下次触发时间),免得模型自己解释错 */
export interface TaskTriggerCreateResult {
  id: string
  name: string
  /** 缺省 = 没绑工作区（每次触发自动建临时工作区） */
  workspaceId?: string
  cron?: string
  at?: number
  enabled: boolean
  /** 下一次触发的本地时间(服务端按 cron / at 算);没有 = 不启用或已过期 */
  nextRunAt?: string
}

/** 定时任务摘要(给模型看的清单项):只收模型核对 / 决策需要的字段。 */
export interface TaskTriggerSummary {
  id: string
  name: string
  /** 缺省 = 没绑工作区（每次触发自动建临时工作区） */
  workspaceId?: string
  /** 触发时作为用户消息发给 agent 的需求原文 */
  prompt: string
  cron?: string
  at?: number
  enabled: boolean
  /** 上次触发时刻(毫秒时间戳) */
  lastTriggeredAt?: number
  /** 上次触发起的会话 id */
  lastConversationId?: string
  /** 下一次触发的本地时间;没有 = 已停用 / 已过期 */
  nextRunAt?: string
}

/**
 * 「更新定时任务」入参:只给要改的字段,其余保持原样。
 * 给了 cron / at 之一 = 把触发方式换成那种(与另一种互斥);都不给则沿用原有排程。
 */
export interface TaskTriggerUpdateInput {
  id: string
  name?: string
  prompt?: string
  cron?: string
  at?: number
  enabled?: boolean
}

/**
 * 「创建插件」入参:**结构化参数**,不是整份源码 —— 由服务端套模板生成插件目录
 * (见 `buildPluginSource`)。这么设计是因为工具形状写错(比如把 `execute` 写成 `handler`)
 * 会让会话静默卡死,模板生成能保证形状永远合法。
 */
export interface PluginCreateInput {
  workspaceId: string
  /** 插件展示名(可中文),出现在「项目插件」列表里 */
  name: string
  /** 插件注册给 Agent 的工具名(ASCII,如 `weather_report`);文件名由它推导 */
  toolName: string
  /** 工具描述:模型据此决定何时调用,写清用途 */
  toolDescription: string
  /** `execute` 的函数体源码(不含外层壳),可用 `await`,**必须以 return 给出一段文字** */
  executeBody: string
  /** 可选:往系统提示词里补一段,说明什么时候该用这个工具 */
  hint?: string
  /** 这个工具会不会改动东西(缺省 false)。true 时在需要确认的会话里会走审批 */
  mutating?: boolean
}

export interface PluginCreateResult {
  id: string
  name: string
  /** 落盘后的绝对路径 */
  file: string
  toolName: string
  /** 生成并落盘的源码(回显给模型,便于它对照) */
  source: string
}

/** 本组当前向助手暴露的工具名清单。 */
export const PROJECT_TOOLS = [
  'list_projects',
  'create_project',
  'remove_project',
  'create_worktree',
  'remove_worktree',
  'create_task_trigger',
  'list_task_triggers',
  'update_task_trigger',
  'delete_task_trigger'
] as const

/** 由工具名推插件目录名(工具层写确认卡、服务端落盘都用它,免得两处各推一遍) */
export function pluginDirName(toolName: string): string {
  return toolName.trim().toLowerCase().replace(/_/g, '-')
}

/** 注释里不能出现结束注释的字符组合(会把块注释提前闭合),名字是模型给的,过一手 */
function safeComment(text: string): string {
  return text.replace(/\*\//g, '*\\/').replace(/[\r\n]+/g, ' ')
}

/** 逐行缩进(空行不留尾随空格) */
function indentBlock(text: string, spaces: number): string {
  const pad = ' '.repeat(spaces)
  return text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => (line.trim() ? pad + line : ''))
    .join('\n')
}

/**
 * 把结构化参数套成一份**形状一定合法**的插件源码(纯函数,可离线验证)。
 *
 * 刻意的取舍:生成的工具**无参数**。带参数就得有 `inputSchema`,而 zod / `ai` 的
 * `jsonSchema` 都要求 import —— 别人的项目目录里未必有 `node_modules`(实测 `D:\tmp\test`
 * 就没有),那种插件会加载失败。无参工具零 import,放哪都能跑。
 */
export function buildPluginSource(input: Omit<PluginCreateInput, 'workspaceId'>): string {
  const { name, toolName, toolDescription, executeBody, hint, mutating = false } = input
  const hintBlock = hint?.trim()
    ? `
  // Tell the model when to use this tool (higher priority places it later).
  ctx.prompt.section(${JSON.stringify(`${toolName}-hint`)}, ${JSON.stringify(hint.trim())}, { priority: 10 })
`
    : ''
  return `/**
 * ${safeComment(name)}
 *
 * Created by the project-management assistant. Place this file at
 * <project>/.fizz/plugins/<directory>/index.ts to make it a **project-level** plugin
 * that applies only to that project. Its identity is defined by plugin.json in the same
 * directory. Check for errors in the project sidebar under More → Plugins.
 * Changes take effect in the **next conversation turn** after saving.
 */
export default (ctx) => {${hintBlock}
  ctx.tools.register(
    ${JSON.stringify(toolName)},
    {
      description: ${JSON.stringify(toolDescription)},
      execute: async () => {
${indentBlock(executeBody.trim(), 8)}
      }
    },
    { source: ${JSON.stringify(name)}, mutating: ${mutating} }
  )
}
`
}

/**
 * 变更类操作的统一闸门。返回 null = 放行;返回字符串 = 直接作为工具结果(回绝说明)。
 *
 * 项目 / 模型 / MCP / ACP 四组配置工具共用这一份，**三档语义与内置工具的 `guardWrite`
 * 完全一致**：`readonly` 拒绝、`confirm` 按 `needsConfirm` 弹卡、`full` 直接放行。
 * 档位每次现取（`getPermissionMode`），所以输入框那颗 pill 中途切换立刻生效。
 */
export async function guardMutation(
  deps: MutationGuardDeps,
  args: { needsConfirm: boolean; denied: string; command: string; toolCallId: string; toolName: string }
): Promise<string | null> {
  const mode = deps.getPermissionMode?.() ?? deps.permissionMode
  if (mode === 'readonly') {
    return `The current permission mode is read-only: ${args.denied}. Tell the user they can switch to Confirm or Full Access using the permission selector beside the input. Do not repeatedly retry similar operations.`
  }
  // 「完全访问」= 用户在输入框显式选的那一档：与主会话的 run_command 同一口径，不再二次确认。
  // 别在这里另加「危险操作无论如何都问」的例外——同一颗 pill 必须对两组工具给出同一种行为。
  if (mode === 'full') return null
  if (!args.needsConfirm) return null
  if (!deps.requestConfirm) {
    return `This operation (${args.denied}) requires user confirmation, but no confirmation channel is available in this environment. It was cancelled. Ask the user to perform it in the UI; do not retry.`
  }
  const approved = await deps.requestConfirm({
    toolCallId: args.toolCallId,
    toolName: args.toolName,
    command: args.command
  })
  return approved
    ? null
    : `The user denied this call: ${args.denied}. Ask what they would like to do next; do not retry the same step on your own.`
}

/** 服务层错误已经是人话(中文 + 原因),原样抛给工具层变成 tool error 即可 */
function rethrow(err: unknown): never {
  throw err instanceof Error ? err : new Error(String(err))
}

/** 构建项目管理工具集（仅挂全局项目管理助手，不挂普通工作区 Agent）。 */
export function buildProjectTools(deps: ProjectToolsDeps): ToolSet {
  return {
    list_projects: tool({
      description: 'List every project (workspace) registered in Fizz, including the worktree hierarchy (parentWorkspaceId points to the parent). Call it to see the current state before managing projects.',
      inputSchema: z.object({}),
      execute: async () => {
        return JSON.stringify(deps.domainApi.listWorkspaces(), null, 2)
      }
    }),

    create_project: tool({
      description: 'Create / register a project. mode=existing registers an existing directory; mode=new creates and registers one (needs parentPath + name); mode=git clones and registers a remote repository (needs gitUrl + parentPath; name defaults to the repo name from the URL). Locations inside the default projects root are created directly; outside it asks the user first.',
      inputSchema: z.object({
        mode: z.enum(['existing', 'new', 'git']).describe('existing=register an existing directory; new=create a directory; git=clone a repository'),
        path: z.string().optional().describe('mode=existing: absolute path of the project directory'),
        parentPath: z.string().optional().describe('mode=new/git: absolute path of the parent directory'),
        name: z.string().optional().describe('Required for mode=new (directory name); optional for mode=git (defaults from the URL); optional display name for mode=existing'),
        gitUrl: z.string().optional().describe('mode=git: repository URL (https / ssh)')
      }),
      execute: async ({ mode, path, parentPath, name, gitUrl }, options) => {
        try {
          let input: ProjectCreateInput
          if (mode === 'existing') {
            if (!path?.trim()) return 'Missing path: mode=existing requires the project directory’s absolute path. Use run_command to inspect directories or ask the user.'
            input = { mode, path: path.trim(), ...(name?.trim() ? { name: name.trim() } : {}) }
          } else if (mode === 'new') {
            if (!parentPath?.trim() || !name?.trim())
              return 'Missing parentPath or name: mode=new requires the parent directory’s absolute path and a directory name.'
            input = { mode, parentPath: parentPath.trim(), name: name.trim() }
          } else {
            if (!gitUrl?.trim() || !parentPath?.trim()) return 'Missing gitUrl or parentPath: mode=git requires both.'
            input = {
              mode,
              gitUrl: gitUrl.trim(),
              parentPath: parentPath.trim(),
              ...(name?.trim() ? { name: name.trim() } : {})
            }
          }
          // 目标目录:existing 用 path;new 用 parent/name;git 用 parent/目录名(同服务端推导规则)
          const target =
            mode === 'existing'
              ? resolve(path!.trim())
              : join(parentPath!.trim(), (name?.trim() || repoNameFromUrl(gitUrl?.trim() ?? '') || ''))
          const inRoot = deps.projects.isInsideProjectsRoot(target)
          const refused = await guardMutation(deps, {
            needsConfirm: !inRoot,
            denied: 'The project was not created',
            command: `Create project ${target}${mode === 'git' ? `(cloned from ${gitUrl!.trim()})` : ''}`,
            toolCallId: options.toolCallId,
            toolName: 'create_project'
          })
          if (refused) return refused
          const workspace = await deps.projects.createProject(input)
          return JSON.stringify({ ok: true, workspace })
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    remove_project: tool({
      description: 'Delete a project. By default only unregisters it (disk files stay); deleteFiles=true also deletes the on-disk worktree directory — only effective for worktree projects; normal project directories are never deleted. Restate which project will be deleted to the user first; the system shows a confirmation card.',
      inputSchema: z.object({
        workspaceId: z.string().describe('Project id'),
        deleteFiles: z.boolean().optional().describe('Also delete the on-disk worktree directory (worktree projects only); default false')
      }),
      execute: async ({ workspaceId, deleteFiles = false }, options) => {
        try {
          const workspace = deps.domainApi.getWorkspace(workspaceId)
          if (!workspace) throw new Error(`Project not found: ${workspaceId}`)
          const refused = await guardMutation(deps, {
            needsConfirm: true,
            denied: 'The project was not deleted',
            command: `Delete project "${workspace.name}" (${workspace.path})${deleteFiles ? ', including its on-disk worktree directory' : ' (unregister only; keep disk files)'}`,
            toolCallId: options.toolCallId,
            toolName: 'remove_project'
          })
          if (refused) return refused
          const workspaces = await deps.projects.removeProject(workspaceId, { deleteWorktree: deleteFiles })
          return JSON.stringify({ ok: true, removed: workspace.name, remaining: workspaces.length })
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    create_worktree: tool({
      description: 'Create a git worktree under a project (an independent tree at <project>/.worktree/<id>, with a new branch worktree/<id>) and register it as a child project. The source project must be a git repo with at least one commit. A confirmation card is shown first.',
      inputSchema: z.object({
        workspaceId: z.string().describe('Source project id'),
        identifier: z.string().describe('Worktree identifier: starts with a letter / digit and may contain - _ .; used as directory name and part of the branch name'),
        name: z.string().optional().describe('Display name for the new project; defaults to identifier'),
        baseBranch: z.string().optional().describe('Base branch; defaults to the repository’s current branch')
      }),
      execute: async ({ workspaceId, identifier, name, baseBranch }, options) => {
        try {
          const workspace = deps.domainApi.getWorkspace(workspaceId)
          if (!workspace) throw new Error(`Project not found: ${workspaceId}`)
          const refused = await guardMutation(deps, {
            needsConfirm: true,
            denied: 'The worktree was not created',
            command: `Create worktree ${identifier} under project "${workspace.name}"${baseBranch?.trim() ? `(base ${baseBranch.trim()})` : ''}`,
            toolCallId: options.toolCallId,
            toolName: 'create_worktree'
          })
          if (refused) return refused
          const created = await deps.projects.createWorktree(workspaceId, {
            identifier: identifier.trim(),
            ...(name?.trim() ? { name: name.trim() } : {}),
            ...(baseBranch?.trim() ? { baseBranch: baseBranch.trim() } : {})
          })
          return JSON.stringify({ ok: true, workspace: created })
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    remove_worktree: tool({
      description: 'Delete a worktree child project (unregister and delete its disk directory together). Only worktree projects may be deleted this way; use remove_project for normal projects. A confirmation card is shown first.',
      inputSchema: z.object({
        workspaceId: z.string().describe('Worktree child project id')
      }),
      execute: async ({ workspaceId }, options) => {
        try {
          const workspace = deps.domainApi.getWorkspace(workspaceId)
          if (!workspace) throw new Error(`Project not found: ${workspaceId}`)
          if (!workspace.isWorktree) {
            return `"${workspace.name}" is not a worktree project. Use remove_project to delete a regular project.`
          }
          const refused = await guardMutation(deps, {
            needsConfirm: true,
            denied: 'The worktree was not deleted',
            command: `Delete worktree project "${workspace.name}" (${workspace.path}), including its disk directory`,
            toolCallId: options.toolCallId,
            toolName: 'remove_worktree'
          })
          if (refused) return refused
          await deps.projects.removeProject(workspaceId, { deleteWorktree: true })
          return JSON.stringify({ ok: true, removed: workspace.name })
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    list_task_triggers: tool({
      description: 'List scheduled tasks with id / name / project / schedule / enabled state / next run time. Pass workspaceId to limit to one project; otherwise all are listed. Use it to get ids before editing / deleting / enabling tasks.',
      inputSchema: z.object({
        workspaceId: z.string().optional().describe('Project id; omit to list scheduled tasks from all projects')
      }),
      execute: async ({ workspaceId }) => {
        try {
          const list = deps.triggers.list(workspaceId?.trim() || undefined)
          return JSON.stringify(list, null, 2)
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    create_task_trigger: tool({
      description: 'Create a **scheduled task** for a project: at the scheduled time it starts a conversation and sends prompt to the agent (unattended, full access). cron uses 5 fields “minute hour day month weekday” (e.g. 0 9 * * * = daily at 09:00; */30 * * * * = every 30 minutes); for a one-off future time use at (epoch milliseconds, must be in the future). A confirmation card is shown first.',
      inputSchema: z.object({
        workspaceId: z.string().describe('Project id (as returned by list_projects)'),
        name: z.string().describe('Task name for display, e.g. “Daily dependency check”'),
        prompt: z.string().describe('The exact request sent to the agent when triggered; state what it should do and what to report'),
        cron: z
          .string()
          .optional()
          .describe('5-field cron: minute hour day month weekday (e.g. 0 9 * * *); choose either this or at'),
        at: z
          .number()
          .optional()
          .describe('One-off trigger time (epoch milliseconds, must be in the future); prefer cron when it can express the schedule')
      }),
      execute: async ({ workspaceId, name, prompt, cron, at }, options) => {
        try {
          const workspace = deps.domainApi.getWorkspace(workspaceId)
          if (!workspace) throw new Error(`Project not found: ${workspaceId} (use list_projects to get valid ids)`)
          if (!name?.trim()) return 'Missing name (scheduled task name).'
          if (!prompt?.trim()) return 'Missing prompt (the request to send to the agent when triggered).'
          const expr = cron?.trim()
          if (!expr && at === undefined) {
            return 'Provide either cron (a 5-field schedule) or at (a one-off trigger time); without a trigger time the task will not be scheduled.'
          }
          if (expr && at !== undefined) return 'Provide either cron or at, not both: use cron for recurring tasks and at for one-off tasks.'
          const refused = await guardMutation(deps, {
            needsConfirm: true,
            denied: 'The scheduled task was not created',
            command: `Create scheduled task "${name.trim()}" in project "${workspace.name}": ${
              expr ?? `one-off at ${new Date(at!).toISOString()}`
            } — it will run the agent unattended with full access`,
            toolCallId: options.toolCallId,
            toolName: 'create_task_trigger'
          })
          if (refused) return refused
          const created = await deps.triggers.create({
            workspaceId,
            name: name.trim(),
            prompt: prompt.trim(),
            ...(expr ? { cron: expr } : {}),
            ...(at !== undefined ? { at } : {})
          })
          return JSON.stringify({ ok: true, ...created })
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    update_task_trigger: tool({
      description: 'Update, enable, or disable a scheduled task: name, prompt, cron / at (schedule), enabled. Pass only id + enabled=true / false to enable / disable it. **Pass only the fields to change; the rest stay as-is**; passing cron or at switches the trigger type (they are mutually exclusive). Ids come from list_task_triggers. Changes follow the current permission mode; confirm mode shows a confirmation card.',
      inputSchema: z.object({
        id: z.string().describe('Scheduled task id (as returned by list_task_triggers)'),
        name: z.string().optional().describe('New task name'),
        prompt: z.string().optional().describe('New request text (sent to the agent on trigger)'),
        cron: z
          .string()
          .optional()
          .describe('New 5-field cron (minute hour day month weekday); mutually exclusive with at — supplying it switches the trigger type to cron'),
        at: z
          .number()
          .optional()
          .describe('New one-off trigger time (epoch milliseconds, must be in the future); mutually exclusive with cron — supplying it switches the trigger type to at'),
        enabled: z.boolean().optional().describe('true=enable, false=disable; may be changed on its own, unchanged if omitted')
      }),
      execute: async ({ id, name, prompt, cron, at, enabled }, options) => {
        try {
          const trigger = deps.triggers.list().find((t) => t.id === id)
          if (!trigger) return `Scheduled task not found: ${id} (use list_task_triggers to get current ids).`
          const changes: string[] = []
          if (name?.trim()) changes.push(`Rename to "${name.trim()}"`)
          if (prompt?.trim()) changes.push('Update request text')
          if (cron?.trim()) changes.push(`Change schedule to cron ${cron.trim()}`)
          if (at !== undefined) changes.push(`Change schedule to one-off at ${new Date(at).toISOString()}`)
          if (enabled !== undefined) changes.push(enabled ? 'Enable' : 'Disable')
          if (!changes.length) return 'No fields to update. Provide at least one of name / prompt / cron / at / enabled.'
          const refused = await guardMutation(deps, {
            needsConfirm: true,
            denied: 'The scheduled task was not updated',
            command: `Update scheduled task "${trigger.name}": ${changes.join('; ')}`,
            toolCallId: options.toolCallId,
            toolName: 'update_task_trigger'
          })
          if (refused) return refused
          const saved = await deps.triggers.update({
            id,
            ...(name?.trim() ? { name: name.trim() } : {}),
            ...(prompt?.trim() ? { prompt: prompt.trim() } : {}),
            ...(cron?.trim() ? { cron: cron.trim() } : {}),
            ...(at !== undefined ? { at } : {}),
            ...(enabled !== undefined ? { enabled } : {})
          })
          return JSON.stringify({ ok: true, ...saved })
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    delete_task_trigger: tool({
      description: 'Delete a scheduled task (deletes only the rule, not conversations it already started). Ids come from list_task_triggers. A confirmation card is shown first.',
      inputSchema: z.object({
        id: z.string().describe('Scheduled task id (as returned by list_task_triggers)')
      }),
      execute: async ({ id }, options) => {
        try {
          const trigger = deps.triggers.list().find((t) => t.id === id)
          if (!trigger) return `Scheduled task not found: ${id} (use list_task_triggers to get current ids).`
          const refused = await guardMutation(deps, {
            needsConfirm: true,
            denied: 'The scheduled task was not deleted',
            command: `Delete scheduled task "${trigger.name}"`,
            toolCallId: options.toolCallId,
            toolName: 'delete_task_trigger'
          })
          if (refused) return refused
          deps.triggers.remove(id)
          return JSON.stringify({ ok: true, removed: trigger.name })
        } catch (err) {
          rethrow(err)
        }
      }
    })
  }
}
