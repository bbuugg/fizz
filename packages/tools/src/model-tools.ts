/**
 * 模型配置工具组：列 / 增 / 改 / 删模型配置（= 一个网关：kind + baseURL + apiKey），
 * 配置下的模型条目（增 / 改 / 删），以及从上游拉模型清单。
 *
 * ## 挂在哪
 * **只挂给全局 AI 助手**（`apps/server/src/server/assistant-turn.ts` 的 `scope: 'project'`），
 * 与 `project-tools.ts` 同一批装配。普通会话不挂：改模型配置等于改「agent 用哪个大脑 + 哪把
 * 钥匙」，这是环境级操作，不该出现在某个项目的代码对话里（与 `project-tools` 同一条理由）。
 *
 * ## 审批口径（与 project-tools.ts 完全一致）
 * - `readonly` 档：全部变更直接拒绝；
 * - 其余档：**一律弹审批卡** —— 配置里有长期凭证（apiKey），且「把模型换成没有工具调用的
 *   那个」能让 agent 立刻变哑巴，动手前必须让用户看一眼；
 * - 只读的两个（`list_model_configs` / `fetch_upstream_models`）任何档都不拦。
 *
 * ## 三条容易写错的地方
 * 1. **`models` 是整份替换语义**（`domain.saveModel`）。所以「改一个模型条目」必须先取全量
 *    清单、改一项、整份写回 —— 直接传一项等于把其余模型全删掉。
 * 2. **apiKey 只写不读**：读回来的视图只有 `hasApiKey`，工具结果里也永远不出现明文；
 *    改别的字段时不传 apiKey = 服务端保留原密钥。
 * 3. **改动对下一轮生效**：这一轮的 provider 已经构造好了，改配置不会把当前这轮切走。
 */
import { tool, type ToolSet } from 'ai'
import { z } from 'zod'
import type { AiApiStyle, AiModelEntry, AiModelSettings, AiProviderKind } from '@fizz/contracts/types'
import type { ModelInput, ModelView, UpstreamModelsInput } from '@fizz/contracts/agent-api'
import { guardMutation, type MutationGuardDeps } from './project-tools'

/**
 * 工具组依赖：服务端注入 `domain.listModels / saveModel / deleteModel` 与
 * `probeUpstreamModels`（apiKey 解密在服务端做，见 `server/model-probe.ts`）。
 * 签名全部结构化 —— `packages/tools` 不 import 领域包 / 服务端模块。
 */
export interface ModelToolsDeps extends MutationGuardDeps {
  models: {
    /** 已脱敏的配置清单（插件注册的项带 readOnly） */
    list(): ModelView[]
    /** 整份 upsert；不传 apiKey = 保留原密钥 */
    save(input: ModelInput): ModelView
    remove(id: string): void
    /** 拉上游 `/models`；带 id 时由服务端解出已存的 key */
    probe(input: UpstreamModelsInput): Promise<string[]>
  }
}

/** 本组的工具名清单（与其它工具组同一风格，便于集中核对） */
export const MODEL_TOOLS = [
  'list_model_configs',
  'fetch_upstream_models',
  'create_model_config',
  'update_model_config',
  'delete_model_config',
  'add_model_entries',
  'update_model_entry',
  'remove_model_entry'
] as const

/** 服务商类型（与 `AiProviderKind` 一一对应；zod 需要具体字面量） */
const PROVIDER_KIND = z.enum(['openai', 'anthropic', 'deepseek', 'google', 'openai-compatible'])

/** 接口风格（只有 openai / openai-compatible 有意义） */
const API_STYLE = z.enum(['chat-completions', 'responses'])

/** 新增模型条目入参：id 必给，窗口可缺省（缺省 = 走 `DEFAULT_CONTEXT_WINDOW` 兜底） */
const ENTRY_INPUT = z.object({
  id: z.string(),
  contextWindow: z.number().optional()
})

/** 模型条目补丁：`null` = 显式清空（回到默认），缺省 = 保持原样 */
const ENTRY_PATCH = z.object({
  id: z.string().optional(),
  contextWindow: z.number().nullable().optional(),
  settings: z
    .object({
      maxOutputTokens: z.number().nullable().optional(),
      toolCall: z.boolean().optional(),
      imageInput: z.boolean().optional(),
      reasoning: z.boolean().optional(),
      apiStyle: API_STYLE.nullable().optional()
    })
    .optional()
})

export interface ModelEntryInput {
  id: string
  contextWindow?: number
}

export interface ModelSettingsPatch {
  maxOutputTokens?: number | null
  toolCall?: boolean
  imageInput?: boolean
  reasoning?: boolean
  apiStyle?: AiApiStyle | null
}

export interface ModelEntryPatch {
  id?: string
  contextWindow?: number | null
  settings?: ModelSettingsPatch
}

/** 正整数才算有效窗口；0 / 负数 / NaN 一律当没给（手改坏的输入不该把窗口钉成 0） */
function normalizeWindow(value: number | undefined | null): number | undefined {
  if (value == null) return undefined
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
}

/**
 * 把若干模型条目并进清单：**已在清单里的跳过**（不覆盖用户已配的窗口 / 能力），
 * 返回新清单与「加了哪些 / 跳过了哪些」，供工具如实回话。
 */
export function addModelEntries(
  current: readonly AiModelEntry[],
  input: readonly ModelEntryInput[]
): { models: AiModelEntry[]; added: string[]; skipped: string[] } {
  const models = [...current]
  const added: string[] = []
  const skipped: string[] = []
  for (const item of input) {
    const id = item.id?.trim()
    if (!id) continue
    if (models.some((entry) => entry.id === id)) {
      skipped.push(id)
      continue
    }
    const window = normalizeWindow(item.contextWindow)
    models.push({ id, ...(window !== undefined ? { contextWindow: window } : {}) })
    added.push(id)
  }
  return { models, added, skipped }
}

/**
 * 应用进阶设置补丁。缺省项**不落盘**（`true` = 删掉那个 key，与设置页同一口径），
 * 数据文件里只出现「被削过的能力」。
 */
export function applySettingsPatch(base: AiModelSettings | undefined, patch: ModelSettingsPatch): AiModelSettings {
  const next: AiModelSettings = { ...(base ?? {}) }
  if (patch.maxOutputTokens !== undefined) {
    const tokens = normalizeWindow(patch.maxOutputTokens)
    if (tokens === undefined) delete next.maxOutputTokens
    else next.maxOutputTokens = tokens
  }
  for (const key of ['toolCall', 'imageInput', 'reasoning'] as const) {
    const value = patch[key]
    if (value === undefined) continue
    if (value) delete next[key]
    else next[key] = false
  }
  if (patch.apiStyle !== undefined) {
    if (patch.apiStyle === null) delete next.apiStyle
    else next.apiStyle = patch.apiStyle
  }
  return next
}

/**
 * 改一个模型条目（改名时窗口 / 设置整条跟着搬走）。
 * 返回 `null` = 清单里没这个 id；`duplicate` = 改出来的新 id 已存在（清单不变）。
 */
export function patchModelEntry(
  models: readonly AiModelEntry[],
  modelId: string,
  patch: ModelEntryPatch
): { models: AiModelEntry[]; duplicate?: string } | null {
  const current = models.find((entry) => entry.id === modelId)
  if (!current) return null
  const nextId = patch.id?.trim() || current.id
  if (nextId !== current.id && models.some((entry) => entry.id === nextId)) {
    return { models: [...models], duplicate: nextId }
  }
  const entry: AiModelEntry = { id: nextId }
  if (current.name) entry.name = current.name === current.id ? nextId : current.name
  if (patch.contextWindow === null) {
    // 显式清空 = 不留 contextWindow，走默认兜底
  } else if (patch.contextWindow !== undefined) {
    const window = normalizeWindow(patch.contextWindow)
    if (window !== undefined) entry.contextWindow = window
  } else if (current.contextWindow !== undefined) {
    entry.contextWindow = current.contextWindow
  }
  const settings = patch.settings ? applySettingsPatch(current.settings, patch.settings) : current.settings
  if (settings && Object.keys(settings).length) entry.settings = settings
  return { models: models.map((item) => (item.id === modelId ? entry : item)) }
}

/**
 * 从清单里摘掉一个模型。返回 `null` = 没有这个 id。
 *
 * ⚠️ 与设置页一致：允许删到 0 个 —— 空清单的配置只是暂时不能用于对话，
 * 不会顺手把网关与 key 一起带走（那个动作是 `delete_model_config`）。
 */
export function removeModelEntry(models: readonly AiModelEntry[], modelId: string): AiModelEntry[] | null {
  if (!models.some((entry) => entry.id === modelId)) return null
  return models.filter((entry) => entry.id !== modelId)
}

/** 给模型看的配置摘要：**永远不含 apiKey 明文**，只报 hasApiKey */
export function summarizeModelConfig(view: ModelView): Record<string, unknown> {
  return {
    id: view.id,
    name: view.name,
    kind: view.kind,
    ...(view.baseURL ? { baseURL: view.baseURL } : {}),
    hasApiKey: !!view.hasApiKey,
    ...(view.apiStyle ? { apiStyle: view.apiStyle } : {}),
    models: (view.models ?? []).map((entry) => ({
      id: entry.id,
      ...(entry.name ? { name: entry.name } : {}),
      ...(entry.contextWindow ? { contextWindow: entry.contextWindow } : {}),
      ...(entry.settings && Object.keys(entry.settings).length ? { settings: entry.settings } : {})
    })),
    ...(view.readOnly ? { readOnly: true, ...(view.sourceName ? { sourceName: view.sourceName } : {}) } : {})
  }
}

/** 把模型清单压成一行 id，供审批文案 / 回话用 */
function idList(models: readonly AiModelEntry[]): string {
  return models.map((entry) => entry.id).join(', ') || '(empty)'
}

/** 保存类调用统一把异常转成人话（service 层抛的已经是中文原因） */
function rethrow(err: unknown): never {
  throw err instanceof Error ? err : new Error(String(err))
}

/** 构建模型配置工具集（只由全局助手装配，见文件头） */
export function buildModelTools(deps: ModelToolsDeps): ToolSet {
  return {
    list_model_configs: tool({
      description: 'List every saved model configuration (each = a gateway: provider kind + base URL + API key) with its model ids, context windows and advanced settings. API keys are never exposed, only hasApiKey. Use it to get ids before editing / deleting configs or models; readOnly=true entries come from plugins and can only be changed there.',
      inputSchema: z.object({}),
      execute: async () => {
        const list = deps.models.list().map(summarizeModelConfig)
        if (!list.length) {
          return 'No model configurations exist. To create one, use create_model_config (first ask the user for provider kind, Base URL, and API key).'
        }
        return JSON.stringify(list, null, 2)
      }
    }),

    fetch_upstream_models: tool({
      description: 'Fetch available model ids from the upstream gateway (GET {baseURL}/models). Pass id to reuse a saved configuration’s kind / base URL / key (empty apiKey = server uses the stored secret); or probe bare kind + baseURL + apiKey without saving. Lists can hold hundreds of ids: filter with keyword and cap with limit (default 80, max 500). Failures surface the upstream status and message. Read-only, no approval.',
      inputSchema: z.object({
        id: z
          .string()
          .optional()
          .describe('Id of a saved configuration (then kind / baseURL / apiKey are unnecessary)'),
        kind: PROVIDER_KIND.optional().describe(
          'Provider kind (each has its own /models protocol; required unless id is given)'
        ),
        baseURL: z.string().optional().describe('Upstream URL; defaults to the saved one, then the provider default'),
        apiKey: z.string().optional().describe('Ad-hoc key for a one-off probe (not persisted); defaults to the stored secret. Never echoed'),
        keyword: z.string().optional().describe('Case-insensitive substring filter on ids'),
        limit: z.number().optional().describe('Max entries returned (default 80, capped at 500)')
      }),
      execute: async ({ id, kind, baseURL, apiKey, keyword, limit }) => {
        const configId = id?.trim() || undefined
        let targetKind: AiProviderKind | undefined = kind
        let targetBase = baseURL?.trim() || undefined
        if (configId) {
          const saved = deps.models.list().find((item) => item.id === configId)
          if (!saved) return `Model configuration not found: ${configId} (use list_model_configs to get current ids).`
          if (saved.readOnly) {
            return `"${saved.name}" is registered by a plugin. The server does not have its secret, so models cannot be fetched here. Ask the user to check the plugin or add model ids manually in Settings → Models.`
          }
          targetKind = saved.kind
          targetBase = targetBase ?? saved.baseURL
        }
        if (!targetKind) {
          return 'Missing kind: provide either id (to use a saved configuration) or kind (openai / anthropic / deepseek / google / openai-compatible).'
        }
        let upstream: string[]
        try {
          upstream = await deps.models.probe({
            ...(configId ? { id: configId } : {}),
            kind: targetKind,
            ...(targetBase ? { baseURL: targetBase } : {}),
            ...(apiKey?.trim() ? { apiKey: apiKey.trim() } : {})
          })
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err)
          return `Fetch failed: ${message}\nIf the URL or key is wrong, update baseURL / apiKey and retry. Otherwise, report the reason to the user; do not repeatedly retry the same call.`
        }
        const kw = keyword?.trim().toLowerCase()
        const matched = kw ? upstream.filter((item) => item.toLowerCase().includes(kw)) : upstream
        const max = Math.min(Math.max(Math.floor(limit ?? 80), 1), 500)
        const shown = matched.slice(0, max)
        return JSON.stringify(
          {
            ok: true,
            total: upstream.length,
            matched: matched.length,
            returned: shown.length,
            models: shown,
            ...(matched.length > shown.length
              ? { note: `${matched.length - shown.length} more model(s) omitted; filter with keyword or increase limit (maximum 500).` }
              : {}),
            hint: 'After choosing ids, add them to a configuration with add_model_entries or include them when creating a configuration.'
          },
          null,
          2
        )
      }
    }),

    create_model_config: tool({
      description: 'Create a model configuration (one gateway). Models behind the same gateway + key share it. Only pass apiKey when the user explicitly provides it (stored encrypted; later reads only report presence) — never invent one; local gateways (Ollama / vLLM) usually need none. models may be omitted and added later. It appears in Settings → Models immediately, but **this turn keeps its model**. A confirmation card is shown first.',
      inputSchema: z.object({
        name: z.string().optional().describe('Display name (may be Chinese); defaults to the first model id'),
        kind: PROVIDER_KIND.describe(
          'Provider kind (relays, Ollama and vLLM are openai-compatible)'
        ),
        baseURL: z
          .string()
          .optional()
          .describe('Gateway URL, e.g. http://127.0.0.1:11434/v1; defaults to the provider default'),
        apiKey: z.string().optional().describe('API key (only when the user provides it; never invent one)'),
        apiStyle: API_STYLE.optional().describe('API style override; defaults per kind'),
        models: z
          .array(ENTRY_INPUT)
          .optional()
          .describe('Model entries (order is display order); optional — add later with add_model_entries')
      }),
      execute: async ({ name, kind, baseURL, apiKey, apiStyle, models }, options) => {
        const entries = models ?? []
        if (entries.some((item) => !item.id?.trim())) {
          return 'A model entry has an empty id. Every entry needs an id (the upstream model name, e.g. gpt-4o-mini).'
        }
        const { models: merged } = addModelEntries([], entries)
        const label = name?.trim() || merged[0]?.id || kind
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The model configuration was not created',
          command: `Create model configuration "${label}" (${kind}${baseURL?.trim() ? `, ${baseURL.trim()}` : ''}${
            apiKey?.trim() ? ', including the provided API key' : ''
          })${merged.length ? `, with models ${idList(merged)}` : ' (no models yet)'}`,
          toolCallId: options.toolCallId,
          toolName: 'create_model_config'
        })
        if (refused) return refused
        try {
          const saved = deps.models.save({
            name: name?.trim() || merged[0]?.id || '',
            kind,
            models: merged,
            ...(baseURL?.trim() ? { baseURL: baseURL.trim() } : {}),
            ...(apiStyle ? { apiStyle } : {}),
            ...(apiKey?.trim() ? { apiKey: apiKey.trim() } : {})
          })
          return JSON.stringify({
            ok: true,
            config: summarizeModelConfig(saved),
            note: 'Saved and visible in Settings → Models. This turn keeps using the current model; the new configuration is available next turn.'
          })
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    update_model_config: tool({
      description: 'Update a saved model configuration (the gateway itself: name / provider kind / base URL / API style / API key). **Pass only the fields to change; the rest stay as-is**; the model list is untouched (use update_model_entry / add_model_entries / remove_model_entry for models). Omitted apiKey keeps the stored secret (pass a new value to replace it; it can never be read back). An empty baseURL clears it in favour of the provider default; changing kind without baseURL clears the old URL too. Plugin-registered configs are read-only. A confirmation card is shown first.',
      inputSchema: z.object({
        id: z.string().describe('Configuration id (as returned by list_model_configs)'),
        name: z.string().optional().describe('New display name'),
        kind: PROVIDER_KIND.optional().describe('New provider kind'),
        baseURL: z
          .string()
          .optional()
          .describe('New base URL; empty string clears it in favour of the provider default'),
        apiStyle: API_STYLE.nullable().optional().describe('API style; null = follow the kind default'),
        apiKey: z
          .string()
          .optional()
          .describe('New API key (omit to keep the stored one; never pass one the user did not give)')
      }),
      execute: async ({ id, name, kind, baseURL, apiStyle, apiKey }, options) => {
        const config = findConfig(deps, id)
        if (typeof config === 'string') return config
        const nextKind = kind ?? config.kind
        const kindChanged = nextKind !== config.kind
        // baseURL 三态：缺省 = 保留（但换 kind 时清空，旧地址对新服务商没意义）；'' = 显式清空；其它 = 新地址
        const nextBase = baseURL === undefined ? (kindChanged ? undefined : config.baseURL) : baseURL.trim() || undefined
        const nextStyle = apiStyle === undefined ? config.apiStyle : apiStyle ?? undefined
        const changes: string[] = []
        if (name?.trim() && name.trim() !== config.name) changes.push(`Rename to "${name.trim()}"`)
        if (kindChanged) changes.push(`Change provider kind to ${nextKind}`)
        if (nextBase !== config.baseURL) changes.push(nextBase ? `Change Base URL to ${nextBase}` : 'Clear Base URL (use provider default)')
        if (nextStyle !== config.apiStyle) changes.push(`Change API style to ${nextStyle ?? 'provider default'}`)
        if (apiKey?.trim()) changes.push('Replace API key')
        if (!changes.length) return 'No fields to update. Provide at least one of name / kind / baseURL / apiStyle / apiKey.'
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The model configuration was not updated',
          command: `Update model configuration "${config.name}": ${changes.join('; ')}`,
          toolCallId: options.toolCallId,
          toolName: 'update_model_config'
        })
        if (refused) return refused
        try {
          // 网关字段先算成「生效后」的样子，再交给 carryOver —— 它按有值才带，空值即被清掉
          const effective: ModelView = { ...config, baseURL: nextBase, apiStyle: nextStyle }
          const saved = deps.models.save({
            ...carryOver(effective),
            id: config.id,
            name: name?.trim() || config.name,
            kind: nextKind,
            // 整份带回：saveModel 是整份重建，漏了就把模型全删了
            models: config.models ?? [],
            ...(apiKey?.trim() ? { apiKey: apiKey.trim() } : {})
          })
          return JSON.stringify({ ok: true, config: summarizeModelConfig(saved), note: 'Changes take effect next turn.' })
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    delete_model_config: tool({
      description: 'Delete a model configuration: base URL, API key and the whole model list are discarded and must be re-entered. Conversations bound to it break and need a new model choice — restate which config (and how many models it holds) before deleting. Plugin-registered configs cannot be deleted. A confirmation card is shown first.',
      inputSchema: z.object({
        id: z.string().describe('Configuration id (as returned by list_model_configs)')
      }),
      execute: async ({ id }, options) => {
        const config = findConfig(deps, id)
        if (typeof config === 'string') return config
        if (config.readOnly) return `"${config.name}" is registered by a plugin and cannot be deleted here. Disable or uninstall the plugin instead.`
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The model configuration was not deleted',
          command: `Delete model configuration "${config.name}" (${config.kind}${
            config.models?.length ? `, with ${config.models.length} model(s): ${idList(config.models)}` : ''
          }); the API key and Base URL will also be discarded`,
          toolCallId: options.toolCallId,
          toolName: 'delete_model_config'
        })
        if (refused) return refused
        try {
          deps.models.remove(config.id)
          return JSON.stringify({ ok: true, removed: config.name, note: 'Conversations using this configuration must select a new model before sending.' })
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    add_model_entries: tool({
      description: 'Add model ids to an existing configuration (usually after picking from fetch_upstream_models). **Ids already present are skipped and keep their context window and advanced settings.** New entries may carry contextWindow (optional; defaults otherwise). Existing models, gateway fields and the API key stay unchanged. A confirmation card is shown first.',
      inputSchema: z.object({
        configId: z.string().describe('Configuration id'),
        models: z.array(ENTRY_INPUT).describe('Model entries to add (at least one)')
      }),
      execute: async ({ configId, models }, options) => {
        const config = writableConfig(deps, configId)
        if (typeof config === 'string') return config
        if (!models.length) return 'No models were provided. Which ids should be added?'
        const { models: next, added, skipped } = addModelEntries(config.models ?? [], models)
        if (!added.length) return `These models are already in "${config.name}": ${skipped.join(', ')}. No changes made.`
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The models were not added',
          command: `Add models to configuration "${config.name}": ${added.join(', ')}${
            skipped.length ? ` (already present; skipped: ${skipped.join(', ')})` : ''
          }`,
          toolCallId: options.toolCallId,
          toolName: 'add_model_entries'
        })
        if (refused) return refused
        try {
          const saved = deps.models.save({ ...carryOver(config), id: config.id, name: config.name, kind: config.kind, models: next })
          return JSON.stringify({
            ok: true,
            added,
            skipped,
            models: summarizeModelConfig(saved).models,
            note: 'Changes take effect next turn.'
          })
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    update_model_entry: tool({
      description: 'Edit **one model entry** inside a configuration: its id (upstream model name, e.g. bumping versions), context window, or advanced settings (maxOutputTokens / toolCall / imageInput / reasoning / apiStyle). Pass only what changes; `contextWindow: null` or `settings.xxx: null` resets to default. **Do not switch toolCall off** — that model can no longer call tools (you would go mute too). A confirmation card is shown first.',
      inputSchema: z.object({
        configId: z.string().describe('Configuration id'),
        modelId: z.string().describe('Current model id to edit'),
        ...ENTRY_PATCH.shape
      }),
      execute: async ({ configId, modelId, id, contextWindow, settings }, options) => {
        const config = writableConfig(deps, configId)
        if (typeof config === 'string') return config
        if (contextWindow != null && normalizeWindow(contextWindow) === undefined) {
          return 'contextWindow must be a positive integer, or null to reset it to the default.'
        }
        const patched = patchModelEntry(config.models ?? [], modelId, { id, contextWindow, settings })
        if (!patched) return `Model "${modelId}" is not in "${config.name}" (use list_model_configs to get current ids).`
        if (patched.duplicate) return `Model "${patched.duplicate}" already exists in the list; changing the id would create a duplicate. Check whether it is the same model.`
        const changes: string[] = []
        const nextId = id?.trim() || modelId
        if (nextId !== modelId) changes.push(`Change id to ${nextId}`)
        if (contextWindow === null) changes.push('Reset context window to default')
        else if (contextWindow !== undefined) changes.push(`Change context window to ${normalizeWindow(contextWindow)}`)
        if (settings) changes.push(`Advanced settings: ${Object.keys(settings).join(' / ')}`)
        if (!changes.length) return 'No fields to update. Provide at least one of id / contextWindow / settings.'
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The model entry was not updated',
          command: `Update model "${modelId}" in configuration "${config.name}": ${changes.join('; ')}`,
          toolCallId: options.toolCallId,
          toolName: 'update_model_entry'
        })
        if (refused) return refused
        try {
          const saved = deps.models.save({ ...carryOver(config), id: config.id, name: config.name, kind: config.kind, models: patched.models })
          return JSON.stringify({ ok: true, models: summarizeModelConfig(saved).models, note: 'Changes take effect next turn.' })
        } catch (err) {
          rethrow(err)
        }
      }
    }),

    remove_model_entry: tool({
      description: 'Remove one model entry from a configuration (gateway, API key and other models stay). Emptying the list is allowed — that config just cannot be used for chat. Conversations bound to that model break. A confirmation card is shown first.',
      inputSchema: z.object({
        configId: z.string().describe('Configuration id'),
        modelId: z.string().describe('Model id to remove')
      }),
      execute: async ({ configId, modelId }, options) => {
        const config = writableConfig(deps, configId)
        if (typeof config === 'string') return config
        const next = removeModelEntry(config.models ?? [], modelId)
        if (!next) return `Model "${modelId}" is not in "${config.name}" (use list_model_configs to get current ids).`
        const refused = await guardMutation(deps, {
          needsConfirm: true,
          denied: 'The model was not removed',
          command: `Remove model ${modelId} from configuration "${config.name}"${next.length ? '' : ' (this will leave the configuration with no models)'}`,
          toolCallId: options.toolCallId,
          toolName: 'remove_model_entry'
        })
        if (refused) return refused
        try {
          const saved = deps.models.save({ ...carryOver(config), id: config.id, name: config.name, kind: config.kind, models: next })
          return JSON.stringify({ ok: true, models: summarizeModelConfig(saved).models, note: 'Changes take effect next turn.' })
        } catch (err) {
          rethrow(err)
        }
      }
    })
  }
}

/** 取一份配置视图（找得到才算数）；返回字符串 = 直接回给模型的说明 */
function findConfig(deps: ModelToolsDeps, id: string): ModelView | string {
  const found = deps.models.list().find((item) => item.id === id)
  if (!found) return `Model configuration not found: ${id} (use list_model_configs to get current ids).`
  return found
}

/** 取一份**可写**的配置；插件注册的只读项回一句说明 */
function writableConfig(deps: ModelToolsDeps, id: string): ModelView | string {
  const found = findConfig(deps, id)
  if (typeof found === 'string') return found
  if (found.readOnly) return `"${found.name}" is registered by a plugin and can only be changed in the plugin (it is read-only in Settings too).`
  return found
}

/**
 * 把「这次不打算改」的字段原样带回。
 *
 * `saveModel` 是**整份重建**：`baseURL` / `apiStyle` / `temperature` / `maxTokens` /
 * `contextMessages` 不传就从结果里消失，于是「加一个模型」会顺手把这几个参数抹掉。
 */
function carryOver(config: ModelView): Partial<ModelInput> {
  return {
    ...(config.baseURL ? { baseURL: config.baseURL } : {}),
    ...(config.apiStyle ? { apiStyle: config.apiStyle } : {}),
    ...(config.temperature !== undefined ? { temperature: config.temperature } : {}),
    ...(config.maxTokens !== undefined ? { maxTokens: config.maxTokens } : {}),
    ...(config.contextMessages !== undefined ? { contextMessages: config.contextMessages } : {})
  }
}
