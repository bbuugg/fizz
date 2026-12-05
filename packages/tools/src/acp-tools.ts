/**
 * ACP（外部 agent）配置工具组：列出 / 探测本机已装 / 新建 / 修改 / 删除。
 *
 * 只挂给**项目助手**（`scope === 'project'`），与 `mcp-tools` / `model-tools` 同一条
 * 理由：这些配置改的是**全局设置**（跟具体工作区无关），普通会话不该有能力改它。
 *
 * ## 类型为什么不 import `@fizz/acp`
 *
 * 那边是 ACP 领域类型的真源（`AcpAgentConfig`），
 * 但包的运行期入口会把 `@agentclientprotocol/sdk` 拖进来 —— `packages/tools` 不该为
 * 一个配置读写工具付这份依赖。这里只声明用得到的结构（字段名与那边逐字一致），
 * 由服务端注入的实现负责对齐。**改字段时两边一起改**。
 *
 * ## 与设置页的关系
 *
 * 同一份数据（`agent-core.json` 的 `acpAgents`），同一套校验（domain 的 `saveAcpAgent`
 * 负责判重 / 缺字段沿用）。工具只做「翻译意图 + 审批」，不自己拼落盘结构。
 */
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { guardMutation, type MutationGuardDeps } from './project-tools'

/** 外部 agent 的启动配置（结构对齐 `@fizz/acp` 的 `AcpAgentConfig`） */
export interface AcpAgentSummary {
  id: string
  name: string
  command: string
  args: string[]
  /** 会话模型下拉里暴露哪几个（把已配置的清单原样报给模型，新增时要据此合并） */
  models?: Array<{ value: string; name: string; description?: string }>
}

/** 保存入参（结构对齐 `AcpAgentInput`）：带 id = 更新，缺字段 = 沿用旧值 */
export interface AcpAgentInputLike {
  id?: string
  name: string
  command: string
  args?: string[]
  /** 会话模型下拉里暴露哪几个；空数组 = 一个都不列，缺省 = 沿用 */
  models?: Array<{ value: string; name: string; description?: string }>
}

/** PATH 上探测到的候选 */
export interface DetectedAcpAgentSummary {
  name: string
  command: string
  args: string[]
  path: string
}

export interface AcpToolsDeps extends MutationGuardDeps {
  acp: {
    list(): AcpAgentSummary[]
    /** 整份 upsert（带 id = 更新；领域层负责判重与「缺字段沿用」） */
    save(input: AcpAgentInputLike): AcpAgentSummary
    remove(id: string): AcpAgentSummary[]
    /** 扫 PATH 上已装的已知 agent（只读；与设置页「一键添加」同一份实现） */
    detect(): Promise<DetectedAcpAgentSummary[]>
    /**
     * 起一次这个 agent 的进程，问它「你有哪些模型」（问完就收掉，不留常驻连接）。
     * 返回 `probe_acp_models` 给模型看的清单；连不上 / 不支持会把原因带回来。
     */
    probeModels(id: string): Promise<Array<{ value: string; name: string; description?: string }>>
  }
}

/** 本组的工具名清单（与其它工具组同一风格，便于集中核对） */
export const ACP_TOOLS = [
  'list_acp_agents',
  'detect_acp_agents',
  'probe_acp_models',
  'create_acp_agent',
  'update_acp_agent',
  'delete_acp_agent'
] as const

/** 判重口径与领域层一致：命令 + 参数相同就是同一条（名称不参与） */
function agentKey(agent: { command: string; args: string[] }): string {
  return `${agent.command}\u0000${agent.args.join('\u0000')}`
}

function summarize(agent: AcpAgentSummary): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: agent.id,
    name: agent.name,
    command: agent.command,
    ...(agent.args.length ? { args: agent.args } : {}),
    // 完整清单（不是只报数量）：模型要据此判断「已经有哪些」，
    // 否则「加一个模型」只能靠整份覆盖，一覆盖就把用户配好的全换掉了
    models: agent.models ?? []
  }
  return out
}

/**
 * 在现有清单上追加模型：按 `value` 去重合并，已有项保持原顺序，新增项追加在末尾。
 * 同一个 `value` 在入参里出现多次只留最后一次（调用方多半是「把选中的候选传进来」）。
 */
function mergeModels(
  current: Array<{ value: string; name: string; description?: string }>,
  added: Array<{ value: string; name: string; description?: string }>
): Array<{ value: string; name: string; description?: string }> {
  const addedValues = new Set(added.map((model) => model.value))
  const dedupedAdded = [...new Map(added.map((model) => [model.value, model])).values()]
  return [
    ...current.filter((model) => !addedValues.has(model.value)),
    ...dedupedAdded
  ]
}

function findAgent(deps: AcpToolsDeps, id: string): AcpAgentSummary | string {
  const agent = deps.acp.list().find((a) => a.id === id)
  if (agent) return agent
  const known = deps.acp.list().map((a) => a.id)
  return known.length
    ? `No ACP agent has id ${id}. Available ids: ${known.join(' / ')}`
    : 'No ACP agents are configured. Use list_acp_agents or detect_acp_agents first.'
}

const ENABLE_HINT =
  'Saving makes this agent available for selection. To use it, choose the "External Agent" backend and this entry when creating a conversation; an existing conversation’s backend cannot be changed.'

/** 组装 ACP 配置工具组（只给项目助手） */
export function buildAcpTools(deps: AcpToolsDeps): ToolSet {
  return {
    list_acp_agents: tool({
      description: 'List saved external agents (ACP): id, name, launch command and args, and the full exposed models list. Use it to get ids before editing or deleting, and read models before adding one so you do not overwrite the existing list. Note: configured is not the same as used — a new conversation must switch its backend to "external agent" and pick this entry.',
      inputSchema: z.object({}),
      execute: async () => {
        const list = deps.acp.list()
        if (!list.length) {
          return 'No external agents are configured. Use detect_acp_agents to see what is installed (Claude Agent / Codex / Gemini / opencode / Copilot / Pi), then add one with create_acp_agent.'
        }
        return JSON.stringify(list.map(summarize), null, 2)
      }
    }),

    detect_acp_agents: tool({
      description: 'Scan the machine running the agent for known ACP agents already on PATH (read-only; installs nothing). Returns commands and args ready for create_acp_agent and marks the ones already added. Use it when the user says they installed something but is unsure of the command.',
      inputSchema: z.object({}),
      execute: async () => {
        const detected = await deps.acp.detect()
        const existing = new Set(deps.acp.list().map(agentKey))
        if (!detected.length) {
          return 'No known ACP agents were found on PATH. The user must install one first (for example, with npm i -g for its CLI), or provide the executable’s absolute path to add it manually with create_acp_agent.'
        }
        return JSON.stringify(
          detected.map((agent) => ({
            name: agent.name,
            command: agent.command,
            ...(agent.args.length ? { args: agent.args } : {}),
            path: agent.path,
            alreadyAdded: existing.has(agentKey(agent))
          })),
          null,
          2
        )
      }
    }),

    probe_acp_models: tool({
      description: 'Connect to an external agent and list the models it advertises (a one-shot session; the process is torn down immediately, nothing stays running). **Read-only, no approval**, but it does launch the CLI once and may take a few seconds. Use it to pick which models appear in the conversation dropdown, then pass that list to update_acp_agent as models. Failures (missing CLI, wrong command, no model support) come back verbatim.',
      inputSchema: z.object({
        id: z.string().describe('ACP agent id')
      }),
      execute: async ({ id }) => {
        const current = findAgent(deps, id)
        if (typeof current === 'string') return current
        try {
          const models = await deps.acp.probeModels(id)
          if (!models.length) {
            return JSON.stringify({
              ok: true,
              agent: { id: current.id, name: current.name },
              models: [],
              note: 'This agent does not advertise selectable models (or this CLI version does not support model discovery). Conversations can only use its default model; pass models: [].'
            }, null, 2)
          }
          /**
           * 标出「哪几条已经配过了」：用户说「加一个模型」时，模型据此只传**新增的那几条**给
           * addModels，不用先自己比对一遍 list_acp_agents 的 models。
           */
          const exposed = new Set((current.models ?? []).map((m) => m.value))
          return JSON.stringify({
            ok: true,
            agent: { id: current.id, name: current.name },
            count: models.length,
            models: models.map((m) => ({
              value: m.value,
              name: m.name,
              ...(m.description ? { description: m.description } : {}),
              alreadyExposed: exposed.has(m.value)
            }))
          }, null, 2)
        } catch (err) {
          return `Model discovery failed: ${err instanceof Error ? err.message : String(err)}\nThe command may be incorrect, the CLI may be missing, or this version may not support ACP. Update it with update_acp_agent and retry; do not repeatedly retry the same call.`
        }
      }
    }),

    create_acp_agent: tool({
      description: 'Add an external agent (ACP) such as Claude Agent, codex-acp, gemini --acp, or opencode acp. The command is spawned as a subprocess on the machine running the agent, with the conversation workspace as cwd. args must be the CLI\'s real ACP entry arguments — use detect_acp_agents if unsure. Duplicate command+args pairs are rejected. A new config exposes no models by default; use update_acp_agent with addModels afterwards to let conversations pick models. A confirmation card is shown first.',
      inputSchema: z.object({
        name: z.string().describe('Display name, e.g. "Codex CLI"'),
        command: z
          .string()
          .describe('Executable (a name on PATH or an absolute path; on Windows npm-installed CLIs often need .cmd)'),
        args: z.array(z.string()).optional().describe('Launch args, e.g. ["--acp"]')
      }),
      execute: async ({ name, command, args }, options) => {
        const trimmedName = name.trim()
        const trimmedCommand = command.trim()
        if (!trimmedName) return 'name is required (display name).'
        if (!trimmedCommand) return 'command is required (for example, claude-agent-acp or an absolute path).'
        const detail = [trimmedCommand, ...(args ?? [])].join(' ')
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The ACP agent was not created',
          command: `Add external agent "${trimmedName}" (${detail})`,
          toolCallId: options.toolCallId,
          toolName: 'create_acp_agent'
        })
        if (refused) return refused
        try {
          const saved = deps.acp.save({
            name: trimmedName,
            command: trimmedCommand,
            ...(args ? { args } : {})
          })
          return JSON.stringify({ ok: true, agent: summarize(saved), note: ENABLE_HINT }, null, 2)
        } catch (err) {
          throw err instanceof Error ? err : new Error(String(err))
        }
      }
    }),

    update_acp_agent: tool({
      description: 'Update a saved external agent. **Pass only the fields to change; the rest stay as-is** (name / command / args / exposed models; args: [] clears). Use it to fix a wrong command line or switch to an absolute path.\n\n**Two ways to change models — do not mix them up**: (1) to merely ADD one or more models use addModels, which merges by value with the currently configured list instead of replacing it; (2) to reset the whole list use models (it replaces the current list; [] lists none). Pass only one of them. The current list is in list_acp_agents\' models field; get candidates with probe_acp_models first. A confirmation card is shown first.',
      inputSchema: z.object({
        id: z.string().describe('ACP agent id (as returned by list_acp_agents)'),
        name: z.string().optional().describe('New display name'),
        command: z.string().optional().describe('New launch command'),
        args: z.array(z.string()).optional().describe('New launch args (replaces wholesale; [] clears)'),
        models: z
          .array(z.object({ value: z.string(), name: z.string(), description: z.string().optional() }))
          .optional()
          .describe('Reset the whole list of models exposed in the conversation dropdown (replaces the current list; [] lists none). Use addModels to merely add'),
        addModels: z
          .array(z.object({ value: z.string(), name: z.string(), description: z.string().optional() }))
          .optional()
          .describe('Append models to the current list (merged by value; existing entries stay). Use this to merely add a model instead of passing models')
      }),
      execute: async ({ id, name, command, args, models, addModels }, options) => {
        const current = findAgent(deps, id)
        if (typeof current === 'string') return current
        const nextName = name?.trim() ?? current.name
        const nextCommand = command?.trim() ?? current.command
        if (!nextName) return 'name cannot be empty.'
        if (!nextCommand) return 'command cannot be empty (delete this configuration to remove it).'
        if (models !== undefined && addModels !== undefined) {
          return 'Pass either models (replace the entire list) or addModels (append to the current list), not both. Use addModels to add entries.'
        }
        /** `addModels` = 与当前清单按 value 合并；`models` = 整份替换 */
        const nextModels =
          models !== undefined
            ? models
            : addModels !== undefined
              ? mergeModels(current.models ?? [], addModels)
              : undefined
        const detail = [nextCommand, ...(args ?? current.args)].join(' ')
        // 审批卡上要能看出「模型动没动、动了几个」：只写命令的话，用户看不出这次还会改模型清单
        const modelNote =
          nextModels === undefined
            ? ''
            : addModels !== undefined
              ? `; add ${addModels.length} model(s)`
              : `; replace the model list with ${models?.length ?? 0} model(s)`
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The ACP agent was not updated',
          command: `Update external agent "${nextName}" (${detail}${modelNote})`,
          toolCallId: options.toolCallId,
          toolName: 'update_acp_agent'
        })
        if (refused) return refused
        try {
          const saved = deps.acp.save({
            id,
            name: nextName,
            command: nextCommand,
            ...(args ? { args } : {}),
            ...(nextModels !== undefined ? { models: nextModels } : {})
          })
          return JSON.stringify({ ok: true, agent: summarize(saved) }, null, 2)
        } catch (err) {
          throw err instanceof Error ? err : new Error(String(err))
        }
      }
    }),

    delete_acp_agent: tool({
      description: 'Delete an external agent configuration (only the config; installed CLIs are untouched). ⚠️ Conversations bound to it will no longer open — their backend is pinned to ACP and remembers this id. Confirm no one is using it before deleting. A confirmation card is shown first.',
      inputSchema: z.object({
        id: z.string().describe('ACP agent id')
      }),
      execute: async ({ id }, options) => {
        const current = findAgent(deps, id)
        if (typeof current === 'string') return current
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The ACP agent was not deleted',
          command: `Delete external agent "${current.name}" (${current.command})`,
          toolCallId: options.toolCallId,
          toolName: 'delete_acp_agent'
        })
        if (refused) return refused
        try {
          const rest = deps.acp.remove(id)
          return JSON.stringify(
            {
              ok: true,
              deleted: { id: current.id, name: current.name },
              remaining: rest.map((a) => ({ id: a.id, name: a.name }))
            },
            null,
            2
          )
        } catch (err) {
          throw err instanceof Error ? err : new Error(String(err))
        }
      }
    })
  }
}
