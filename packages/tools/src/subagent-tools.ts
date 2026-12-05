/**
 * 子智能体配置 CRUD：只挂全局 AI 助手，复用设置页的 settings 与领域保存入口。
 * 写操作走 guardMutation；审批后重新取设置再合并，不能用审批前的整表覆盖其他改动。
 * 内置项只允许覆盖 / 停用，不允许删除；新建项默认不启用，不替用户决定是否派活。
 */
import { randomUUID } from 'node:crypto'
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import {
  BUILTIN_SUBAGENT_IDS,
  SUBAGENT_DESCRIPTION_MAX,
  SUBAGENT_INSTRUCTIONS_MAX,
  SUBAGENT_MAX_DEFINITIONS,
  SUBAGENT_MAX_STEPS,
  SUBAGENT_META,
  SUBAGENT_MIN_STEPS,
  SUBAGENT_NAME_MAX,
  SUBAGENT_TOOL_KEYS,
  type BuiltinSubagentView,
  type SubagentDefinition,
  type SubagentSettings
} from '@fizz/contracts/types'
import type { ModelView } from '@fizz/contracts/agent-api'
import { tr } from '@fizz/i18n'
import { guardMutation, type MutationGuardDeps } from './project-tools'

export interface SubagentToolsDeps extends MutationGuardDeps {
  subagents: {
    get(): SubagentSettings
    save(patch: Partial<SubagentSettings>): SubagentSettings
    builtins(settings: SubagentSettings): BuiltinSubagentView[]
    listModels(): Pick<ModelView, 'id' | 'models'>[]
  }
}

export const SUBAGENT_TOOLS = [
  'list_subagents', 'get_subagent', 'create_subagent', 'update_subagent', 'delete_subagent'
] as const

const definitionFields = {
  name: z.string().trim().min(1).max(SUBAGENT_NAME_MAX)
    .describe(tr('显示名称', 'Display name')),
  description: z.string().trim().min(1).max(SUBAGENT_DESCRIPTION_MAX)
    .describe(tr('用途：写清什么任务应交给它，父模型据此决定是否派活', 'Purpose: explain which tasks should be delegated to it')),
  instructions: z.string().max(SUBAGENT_INSTRUCTIONS_MAX).optional()
    .describe(tr('系统提示词补充；空字符串清除（内置项恢复默认指令）', 'Additional system instructions; an empty string clears them (built-ins restore default instructions)')),
  tools: z.array(z.enum(SUBAGENT_TOOL_KEYS))
    .describe(tr('工具白名单，整份替换；[] 表示不给工具', 'Tool allowlist, replaced as a whole; [] grants no tools'))
}
const preferenceFields = {
  enabled: z.boolean().optional().describe(tr('是否允许父模型派活；新建默认关闭', 'Allow delegation by the parent model; new entries default to disabled')),
  maxSteps: z.number().int().min(SUBAGENT_MIN_STEPS).max(SUBAGENT_MAX_STEPS).nullable().optional()
    .describe(tr('步数上限；null 恢复默认', 'Step limit; null restores the default')),
  model: z.object({
    modelConfigId: z.string().trim().min(1),
    modelId: z.string().trim().min(1)
  }).nullable().optional().describe(tr(
    '专用模型，两个 id 从 list_model_configs 获取；null 清除专用模型，回到全局子智能体模型 → 父模型',
    'Dedicated model; obtain both ids from list_model_configs. null clears it, falling back to the global subagent model, then the parent model'
  ))
}
const createSchema = z.object({ ...definitionFields, ...preferenceFields })
const updateSchema = z.object({
  id: z.string().trim().min(1),
  name: definitionFields.name.optional(),
  description: definitionFields.description.optional(),
  instructions: definitionFields.instructions,
  tools: definitionFields.tools.optional(),
  ...preferenceFields
})
type SubagentPatch = Omit<z.infer<typeof updateSchema>, 'id'>

const NOTE = '已保存到「设置 → 子智能体」。启用后，工作区内置 Agent 会在后续轮次按需派活；配置不会让当前助手获得派活工具，也不会中止已经运行的子智能体。'

function findDefinition(deps: SubagentToolsDeps, settings: SubagentSettings, id: string) {
  return deps.subagents.builtins(settings).find((item) => item.id === id)
    ?? settings.definitions?.find((item) => item.id === id)
}

function summarize(deps: SubagentToolsDeps, settings: SubagentSettings, id: string) {
  const def = findDefinition(deps, settings, id)
  if (!def) return undefined
  const builtin = BUILTIN_SUBAGENT_IDS.includes(id)
  const custom = builtin ? undefined : settings.definitions?.find((item) => item.id === id)
  const dedicated = settings.models?.[id]
    ?? (custom?.modelConfigId && custom.modelId
      ? { modelConfigId: custom.modelConfigId, modelId: custom.modelId } : null)
  const fallback = settings.modelConfigId && settings.modelId
    ? { modelConfigId: settings.modelConfigId, modelId: settings.modelId } : null
  return {
    id: def.id,
    name: def.name,
    description: def.description,
    instructions: def.instructions ?? '',
    tools: def.tools,
    ...('overridden' in def ? { overridden: def.overridden } : {}),
    builtin,
    enabled: settings.enabled.includes(id),
    maxSteps: settings.maxSteps?.[id] ?? custom?.maxSteps ?? (builtin ? SUBAGENT_META[id].defaultMaxSteps : 80),
    model: dedicated ?? fallback,
    modelSource: dedicated ? 'subagent' : fallback ? 'global' : 'parent'
  }
}

function missing(id: string): string {
  return `没有 id 为 ${id} 的子智能体。先用 list_subagents 查看现有 id。`
}

function validateModel(deps: SubagentToolsDeps, input: SubagentPatch): string | undefined {
  if (!input.model) return
  const config = deps.subagents.listModels().find((item) => item.id === input.model?.modelConfigId)
  if (!config?.models.some((item) => item.id === input.model?.modelId)) {
    return '专用模型不存在。先用 list_model_configs 获取配置 id 和该配置下的模型 id。'
  }
}

/** 只合并显式提供的字段；清空偏好时也去掉旧定义里的值，避免兜底又读回来。 */
function settingsPatch(settings: SubagentSettings, def: SubagentDefinition, input: SubagentPatch): Partial<SubagentSettings> {
  const patch: Partial<SubagentSettings> = {}
  const builtin = BUILTIN_SUBAGENT_IDS.includes(def.id)
  const next = { ...def }
  if (input.name !== undefined) next.name = input.name
  if (input.description !== undefined) next.description = input.description
  if (input.instructions !== undefined) {
    delete next.instructions
    if (input.instructions.trim()) next.instructions = input.instructions
  }
  if (input.tools !== undefined) next.tools = SUBAGENT_TOOL_KEYS.filter((key) => input.tools?.includes(key))
  const definitionChanged = input.name !== undefined || input.description !== undefined
    || input.instructions !== undefined || input.tools !== undefined
  if (input.maxSteps !== undefined) {
    const maxSteps = { ...settings.maxSteps }
    delete maxSteps[def.id]
    if (input.maxSteps !== null) maxSteps[def.id] = input.maxSteps
    patch.maxSteps = maxSteps
    delete next.maxSteps
  }
  if (input.model !== undefined) {
    const models = { ...settings.models }
    delete models[def.id]
    if (input.model !== null) models[def.id] = input.model
    patch.models = models
    delete next.modelConfigId
    delete next.modelId
  }
  if (builtin && definitionChanged) {
    // 生效视图里的 overridden 只是展示元数据，不写进覆盖定义。
    patch.overrides = { ...settings.overrides, [def.id]: {
      id: next.id, name: next.name, description: next.description,
      ...(next.instructions !== undefined ? { instructions: next.instructions } : {}), tools: next.tools
    } }
  } else if (!builtin && (definitionChanged || input.maxSteps !== undefined || input.model !== undefined)) {
    patch.definitions = (settings.definitions ?? []).map((item) => item.id === def.id ? next : item)
  }
  if (input.enabled !== undefined) {
    patch.enabled = settings.enabled.filter((id) => id !== def.id)
    if (input.enabled) patch.enabled.push(def.id)
  }
  return patch
}

export function buildSubagentTools(deps: SubagentToolsDeps): ToolSet {
  return {
    list_subagents: tool({
      description: tr(
        '列出内置和自定义子智能体的完整配置、id、启用状态、工具、步数和模型来源。改删前先查 id；这不是正在运行的子智能体清单。',
        'List built-in and custom subagent configurations, ids, enabled states, tools, step limits and model sources. Look up ids before editing or deleting. This is not the running-task list.'
      ),
      inputSchema: z.object({}),
      execute: async () => {
        const settings = deps.subagents.get()
        return JSON.stringify({
          subagents: [...BUILTIN_SUBAGENT_IDS, ...(settings.definitions ?? []).map((def) => def.id)]
            .map((id) => summarize(deps, settings, id)),
          availableTools: SUBAGENT_TOOL_KEYS,
          maxCustomSubagents: SUBAGENT_MAX_DEFINITIONS
        }, null, 2)
      }
    }),
    get_subagent: tool({
      description: tr('按 id 查看一个子智能体的完整生效配置（只读）。', 'Read the full effective configuration of one subagent by id (read-only).'),
      inputSchema: z.object({ id: z.string().trim().min(1) }),
      execute: async ({ id }) => {
        const result = summarize(deps, deps.subagents.get(), id)
        return result ? JSON.stringify(result, null, 2) : missing(id)
      }
    }),
    create_subagent: tool({
      description: tr(
        '创建自定义子智能体。必须明确名称、用途和工具白名单（允许 []）；id 自动生成，默认不启用，只有用户要求启用时才传 enabled=true。可选指令、专用模型和步数。写操作遵循当前权限档；配置供后续工作区 Agent 轮次使用。',
        'Create a custom subagent with an explicit name, purpose and tool allowlist ([] is allowed). An id is generated automatically. Disabled by default; set enabled=true only when requested. Optional instructions, dedicated model and step limit. Writes follow the current permission mode; configuration is for subsequent workspace Agent turns.'
      ),
      inputSchema: createSchema,
      execute: async (raw, options) => {
        const parsed = createSchema.safeParse(raw)
        if (!parsed.success) return `子智能体参数无效：${parsed.error.message}`
        const input = parsed.data
        const invalid = validateModel(deps, input)
        if (invalid) return invalid
        if ((deps.subagents.get().definitions?.length ?? 0) >= SUBAGENT_MAX_DEFINITIONS) {
          return `最多只能创建 ${SUBAGENT_MAX_DEFINITIONS} 个自定义子智能体。`
        }
        const refused = await guardMutation(deps, {
          needsConfirm: true, denied: '子智能体未创建',
          command: `创建子智能体「${input.name}」（${input.enabled ? '启用' : '不启用'}，工具：${input.tools.join(' / ') || '无'}）`,
          toolCallId: options.toolCallId, toolName: 'create_subagent'
        })
        if (refused) return refused
        const settings = deps.subagents.get()
        if ((settings.definitions?.length ?? 0) >= SUBAGENT_MAX_DEFINITIONS) return `最多只能创建 ${SUBAGENT_MAX_DEFINITIONS} 个自定义子智能体。`
        const invalidNow = validateModel(deps, input)
        if (invalidNow) return invalidNow
        let id: string
        do { id = `custom-${randomUUID().slice(0, 8)}` } while (settings.definitions?.some((def) => def.id === id))
        const def: SubagentDefinition = {
          id, name: input.name, description: input.description,
          ...(input.instructions?.trim() ? { instructions: input.instructions } : {}),
          tools: SUBAGENT_TOOL_KEYS.filter((key) => input.tools.includes(key))
        }
        const withDefinition = { ...settings, definitions: [...(settings.definitions ?? []), def] }
        const saved = deps.subagents.save({
          definitions: withDefinition.definitions,
          ...settingsPatch(withDefinition, def, input)
        })
        return JSON.stringify({ ok: true, subagent: summarize(deps, saved, id), note: NOTE }, null, 2)
      }
    }),
    update_subagent: tool({
      description: tr(
        '修改或启停内置 / 自定义子智能体。只传要改的字段，其余保持原样；tools 整份替换、[] 清空，instructions="" 清除自定义指令（内置项恢复默认指令），model=null 清除专用模型，maxSteps=null 恢复默认。先用 list_subagents 获取 id，模型 id 用 list_model_configs 查询。写操作遵循当前权限档，不影响已运行子智能体。',
        'Edit or enable/disable a built-in or custom subagent. Omitted fields are preserved. tools replaces the allowlist ([] clears it); instructions="" clears custom instructions (built-ins restore defaults), model=null clears the dedicated model, maxSteps=null restores the default. Get ids from list_subagents and model ids from list_model_configs. Writes follow current permissions and do not affect running tasks.'
      ),
      inputSchema: updateSchema,
      execute: async (raw, options) => {
        const parsed = updateSchema.safeParse(raw)
        if (!parsed.success) return `子智能体参数无效：${parsed.error.message}`
        const { id, ...input } = parsed.data
        const current = findDefinition(deps, deps.subagents.get(), id)
        if (!current) return missing(id)
        if (!Object.values(input).some((value) => value !== undefined)) return '请提供至少一个要修改的字段。'
        const invalid = validateModel(deps, input)
        if (invalid) return invalid
        const refused = await guardMutation(deps, {
          needsConfirm: true, denied: '子智能体未修改',
          command: `修改子智能体「${current.name}」：${JSON.stringify(input)}`,
          toolCallId: options.toolCallId, toolName: 'update_subagent'
        })
        if (refused) return refused
        const settings = deps.subagents.get()
        const latest = findDefinition(deps, settings, id)
        if (!latest) return missing(id)
        const invalidNow = validateModel(deps, input)
        if (invalidNow) return invalidNow
        const saved = deps.subagents.save(settingsPatch(settings, latest, input))
        return JSON.stringify({ ok: true, subagent: summarize(deps, saved, id), note: NOTE }, null, 2)
      }
    }),
    delete_subagent: tool({
      description: tr(
        '删除一个自定义子智能体及其启用状态、专用模型和步数设置，不影响其他子智能体或已运行子智能体。内置项不能删除，请用 update_subagent 的 enabled=false 停用。写操作遵循当前权限档。',
        'Delete a custom subagent and its enabled state, dedicated model and step settings, preserving other subagents and running tasks. Built-ins cannot be deleted; disable them with update_subagent enabled=false. Writes follow the current permission mode.'
      ),
      inputSchema: z.object({ id: z.string().trim().min(1) }),
      execute: async ({ id }, options) => {
        if (BUILTIN_SUBAGENT_IDS.includes(id)) return '内置子智能体不能删除。请用 update_subagent 并传 enabled=false 停用。'
        const current = findDefinition(deps, deps.subagents.get(), id)
        if (!current) return missing(id)
        const refused = await guardMutation(deps, {
          needsConfirm: true, denied: '子智能体未删除', command: `删除自定义子智能体「${current.name}」（${id}）`,
          toolCallId: options.toolCallId, toolName: 'delete_subagent'
        })
        if (refused) return refused
        const settings = deps.subagents.get()
        if (!findDefinition(deps, settings, id)) return missing(id)
        const models = { ...settings.models }
        const maxSteps = { ...settings.maxSteps }
        delete models[id]
        delete maxSteps[id]
        const saved = deps.subagents.save({
          definitions: (settings.definitions ?? []).filter((def) => def.id !== id),
          enabled: settings.enabled.filter((item) => item !== id), models, maxSteps
        })
        return JSON.stringify({
          ok: true, deleted: { id, name: current.name },
          remaining: (saved.definitions ?? []).map((def) => ({ id: def.id, name: def.name })), note: NOTE
        }, null, 2)
      }
    })
  }
}
