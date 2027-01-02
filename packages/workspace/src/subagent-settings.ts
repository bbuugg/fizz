/** 子智能体偏好与归一化：默认关闭，步数 / 模型按 id 配置。 */

// ---------------------------------------------------------------------------
// 子智能体（subagent）偏好
// ---------------------------------------------------------------------------

/**
 * 可派活的子智能体 id。
 *
 * 内置三个（`explorer` / `reviewer` / `image_reader`，定义在 `packages/agent` 的
 * `SUBAGENT_SPECS`），其余是用户在设置页自建的（`custom-<8hex>`，定义随设置落盘，
 * 见 `SubagentDefinition`）。
 *
 * ⚠️ 刻意放在 `contracts`：这个类型被渲染端（展示清单 / 开关）与主进程（建 subagent）
 * 共用，而 `contracts` 必须保持**零引擎依赖**——从 `@fizz/agent` import 会把整条
 * provider 依赖链带进浏览器产物（同 `resolve-model` 不进根入口的原因）。
 */
export type SubagentId = string

/** 内置子智能体 id（它们的指令 / 工具白名单在代码里，不随设置落盘） */
export const BUILTIN_SUBAGENT_IDS: readonly string[] = ['explorer', 'reviewer', 'image_reader']

/**
 * 子智能体**可以选择**的全部内置工具（设置页「可用工具」的勾选清单）。
 *
 * 不在清单里的（`browser_*`、`mcp__*`、`ask`、会话级客户端工具）本来就不属于子 run 的
 * 装配范围，列出来只会让用户勾了不生效。插件提供的工具也不在这里：它们由父轮通用透传
 * 给子 run，可不可用由插件自己决定。
 */
export const SUBAGENT_TOOL_KEYS = [
  'read',
  'write',
  'edit',
  'glob',
  'grep',
  'run_command',
  'skill',
  'web_fetch'
] as const
export type SubagentToolKey = (typeof SUBAGENT_TOOL_KEYS)[number]

/** 最多允许几个自定义子智能体（防止设置页长成一片森林） */
export const SUBAGENT_MAX_DEFINITIONS = 20
/** 名称 / 用途 / 指令的长度上限（超长直接截断，不报错 —— 手改坏的数据也要能读） */
export const SUBAGENT_NAME_MAX = 40
export const SUBAGENT_DESCRIPTION_MAX = 500
export const SUBAGENT_INSTRUCTIONS_MAX = 4000

/**
 * 用户自建的子智能体。
 *
 * `description` 就是派活工具（`agent-<id>`）发给父模型的 description ——
 * 父模型靠它决定「什么时候该把活派给谁」，所以它比名称重要得多。
 */
export interface SubagentDefinition {
  /** `custom-<8hex>`，客户端生成、服务端校验（不撞内置、不重复） */
  id: string
  /** 显示名（派活卡 / 设置页 / 过程面板）；也会随 `subagent-start` 事件落盘 */
  name: string
  /** 用途：派活工具的 description，写清「什么活派给它」 */
  description: string
  /** 子智能体的系统提示词补充（边界、输出格式） */
  instructions?: string
  /**
   * 这个子智能体可用的工具白名单（`SUBAGENT_TOOL_KEYS` 的子集）。
   *
   * 允许为空（= 不给任何工具，例如只靠首条消息里的图片回答的读图子智能体）。
   */
  tools: string[]
  /** 步数上限；缺省 = 80 */
  maxSteps?: number
  /** 专用模型（成对出现才生效；缺省 = 全局子智能体模型 → 父模型） */
  modelConfigId?: string | null
  modelId?: string | null
}

/**
 * 子智能体步数上限的可设范围。
 *
 * 下限 1 是「至少能查一次」；上限 128 是防手滑：步数直接换算成 provider 调用次数，
 * 填 1000 就是在设置里埋一个烧钱的开关。默认值（80）必须落在范围内，
 * 所以这里不能压到 64 以下。真需要更大时改这个常量，而不是放开输入。
 */
export const SUBAGENT_MIN_STEPS = 1
export const SUBAGENT_MAX_STEPS = 128

/**
 * 某个子智能体的专用模型引用。
 *
 * 两个字段必须**同时**存在才生效（只有一半时按「没配」处理，见
 * `normalizeSubagentModels`）：`modelConfigId` 指一份模型配置，`modelId` 是这份配置
 * 的 `models[]` 里的条目 id。语义与 `SubagentDefinition.modelConfigId/modelId` 一致，
 * 区别只是这里按 id 索引，免得为「内置子智能体也能单独配模型」再动定义清单。
 */
export interface SubagentModelRef {
  modelConfigId: string
  modelId: string
}

/**
 * 会话标题生成用哪一档模型（全局一份，设置 →「模型」里选）。
 *
 * 这一项**就是开关**：不配（`null`）= 不自动生成标题，**不回落会话自己的模型**；
 * 配了则内置模型会话与 ACP 会话都用它 —— 新会话的第一条消息发出去后起名。
 *
 * 为什么需要单独配：标题是一次极短的后台请求，用一个便宜的小模型就够；让它跟着
 * 会话自己的大模型走，等于每开一个新会话都多烧一次贵模型的调用。
 */
export type ConversationTitleModelSetting =
  | { configId: string; modelId: string; acpAgentId?: never; acpModelId?: never }
  | { acpAgentId: string; acpModelId?: string; configId?: never; modelId?: never }

/** 收敛：ACP 给 acpAgentId；内置需 configId + modelId 两半齐全；空串 / 手改坏了按「没配」处理 */
export function normalizeConversationTitleModel(
  value: unknown
): ConversationTitleModelSetting | null {
  if (!value || typeof value !== 'object') return null
  const input = value as { acpAgentId?: unknown; acpModelId?: unknown; configId?: unknown; modelId?: unknown }
  const acpAgentId = typeof input.acpAgentId === 'string' ? input.acpAgentId.trim() : ''
  if (acpAgentId) {
    const acpModelId = typeof input.acpModelId === 'string' ? input.acpModelId.trim() : ''
    return { acpAgentId, ...(acpModelId ? { acpModelId } : {}) }
  }
  const configId = typeof input.configId === 'string' ? input.configId.trim() : ''
  const modelId = typeof input.modelId === 'string' ? input.modelId.trim() : ''
  return configId && modelId ? { configId, modelId } : null
}

/**
 * 子智能体偏好：**默认关闭**。
 *
 * 为什么默认关：这改变的是**模型的行为**（父 agent 会多几个 `agent-*` 工具，
 * 并学会把活派出去），不是修 bug、不是补能力。默认打开等于我们替用户决定他
 * 的模型怎么干活，所以必须是 opt-in。
 *
 * 与 `SkillSettings` 同款定位：技能内容在磁盘上，这里只记用户选了什么。
 */
export interface SubagentSettings {
  /** 启用的子智能体 id（内置 ∪ 自定义）；空 = 一个都不派（缺省） */
  enabled: SubagentId[]
  /** 用户自建的子智能体（内置三个不在这里） */
  definitions?: SubagentDefinition[]
  /**
   * 用户对**系统内置**子智能体的覆盖（key 只允许 `BUILTIN_SUBAGENT_IDS`）。
   *
   * 只覆盖名称 / 用途 / 指令 / 工具白名单这四项；内置独有的能力字段（`readsImages` /
   * `webFetch` / `preferredModelId`）由引擎按规格保留，不在这里出现。
   * **模型与步数仍只认 `models[id]` / `maxSteps[id]`** —— 两处都能配同一件事时，
   * 排查「为什么改了没生效」永远得先问「你到底改在哪」，所以这里刻意不重复。
   *
   * `{}` / 缺省 = 全部使用系统默认；删除某个 key = 该项恢复默认。
   */
  overrides?: Partial<Record<SubagentId, SubagentDefinition>>
  /**
   * 子智能体专用模型（可选）：某个模型配置下的某个模型。
   *
   * `null` / 缺省 = 沿用父会话模型。两个字段必须同时存在才生效；配置被删 / 模型被移除时
   * 服务端**退回父模型**并记一条日志（不因为子智能体的偏好不可用而拖垮整轮）。
   * 某个子智能体在 `models[id]` / 定义里另有模型时以它为准，这里的值只作兜底。
   */
  modelConfigId?: string | null
  /** 见 `modelConfigId`；两者成对使用 */
  modelId?: string | null
  /**
   * 每个子智能体**自己**的模型（按 id）。内置与自定义都认。
   *
   * 优先级：`models[id]` > 自定义定义里的 `modelConfigId/modelId` > 上面的全局
   * `modelConfigId/modelId`（兜底）> 父会话模型。
   *
   * 为什么要两张表：自定义子智能体的模型跟定义一起落盘（弹窗里配），内置的模型没有
   * 「定义」可挂，只能挂在这里 —— 而老数据里没有这个字段，读不到就一路退回父模型，
   * 所以是纯增量、不需要 `DATA_VERSION` 迁移。
   */
  models?: Partial<Record<SubagentId, SubagentModelRef>>
  /**
   * 每个子智能体自己的步数上限（搜索 / 读文件 / 每次工具调用各算一步）。
   *
   * 缺省 = 内置用 `SUBAGENT_META[id].defaultMaxSteps`、自定义用定义里的值。
   */
  maxSteps?: Partial<Record<SubagentId, number>>
}

export const DEFAULT_SUBAGENT_SETTINGS: SubagentSettings = { enabled: [] }

/**
 * 给 UI 用的展示元数据（名称 + 一句话说明）。
 *
 * ⚠️ 刻意**放在 contracts** 而不是 `packages/agent`：渲染端（web / desktop 共用
 * `@fizz/agent-kit`）不能依赖 `@fizz/agent` —— 那会把引擎 + 整条 provider
 * 依赖链进浏览器产物。agent 侧的真源是 `SUBAGENT_SPECS`，两边新增时同步改。
 *
 * 只含**内置**三项；自定义子智能体的名称在 `SubagentSettings.definitions` 里。
 */
export const SUBAGENT_META: Record<
  string,
  {
    name: string
    hint: string
    /**
     * 默认步数上限。**这里是真源**：`packages/agent` 的 `SUBAGENT_SPECS` 直接引用它，
     * 设置页拿它当输入框的占位符（用户没改过时看到的就是「默认 80」）。
     */
    defaultMaxSteps: number
  }
> = {
  explorer: {
    name: '侦察',
    hint: '只读：定位符号、查找用法并汇总。',
    // 80 步 = 十来次搜索 + 二三十次读文件还留着收尾余量：大仓库里定位、跨文件核对、
    // 发现方向不对再换一条路，这些都很吃步数。用不完会提前收尾，不额外花钱。
    defaultMaxSteps: 80
  },
  reviewer: {
    name: '审查',
    hint: '只读：检查改动并列出问题。',
    // 审查要「读改动 + 读被调用方」两遍，还要顺着调用链看几层；与小步数不同，
    // 审查的价值恰恰在于看完，宁可多给。
    defaultMaxSteps: 80
  },
  image_reader: {
    name: '读图',
    // 设置页与派活卡都会显示这句：把「需要视觉模型」和「不必自己开图片输入」讲清楚
    hint: '只读：把图片交给视觉模型，换回图中信息。需要能读图的模型。',
    // 读图子智能体**没有任何工具**（图片是首条消息里的 ImagePart，不是靠工具取的），
    // 正常一次就答完；留 4 步只是给个别模型的自我修正余量，不设 1 是怕它第一步只写了
    // 半句就交出话轮。步数在这里仍然有意义：`stopWhen` 是硬闸。
    defaultMaxSteps: 4
  }
}

/**
 * 系统内置子智能体的**生效视图**：服务端把 `SUBAGENT_SPECS` 与用户覆盖合成后下发。
 *
 * 为什么不在渲染端算：内置定义的真源在 `@fizz/agent`，渲染端不能依赖那个包（会把引擎
 * 与 provider 依赖链带进浏览器产物）。所以由服务端算好，设置页只负责渲染与提交覆盖。
 */
export interface BuiltinSubagentView {
  id: SubagentId
  /** 生效名称（覆盖优先） */
  name: string
  /** 生效用途（派活工具的描述，覆盖优先） */
  description: string
  /** 生效指令（覆盖优先） */
  instructions?: string
  /** 生效的工具白名单（覆盖优先；允许为空） */
  tools: string[]
  /** 是否被用户覆盖过（决定「恢复默认」是否可点） */
  overridden: boolean
}

/** 单个自定义子智能体的归一化：手改坏的数据文件也要能读，一律收敛而不是抛错 */
function normalizeDefinition(raw: unknown): SubagentDefinition | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Partial<SubagentDefinition> & Record<string, unknown>
  const id = typeof item.id === 'string' ? item.id.trim().toLowerCase() : ''
  // 只认自定义前缀 + 安全字符：内置 id 由代码定义，不允许被设置里的数据顶替
  if (!/^custom-[a-z0-9-]{1,32}$/.test(id)) return null
  if (BUILTIN_SUBAGENT_IDS.includes(id)) return null
  const name = typeof item.name === 'string' ? item.name.trim().slice(0, SUBAGENT_NAME_MAX) : ''
  const description =
    typeof item.description === 'string'
      ? item.description.trim().slice(0, SUBAGENT_DESCRIPTION_MAX)
      : ''
  if (!name || !description) return null
  const instructions =
    typeof item.instructions === 'string' && item.instructions.trim()
      ? item.instructions.slice(0, SUBAGENT_INSTRUCTIONS_MAX)
      : undefined
  const rawTools = Array.isArray(item.tools) ? item.tools : []
  const picked = new Set(rawTools.filter((t): t is string => typeof t === 'string'))
  // 按白名单顺序输出：UI 的勾选顺序与落盘顺序一致，diff 才稳定
  const tools = SUBAGENT_TOOL_KEYS.filter((key) => picked.has(key))
  const maxStepsRaw = typeof item.maxSteps === 'number' ? Math.trunc(item.maxSteps) : undefined
  const maxSteps =
    maxStepsRaw !== undefined &&
    Number.isFinite(maxStepsRaw) &&
    maxStepsRaw >= SUBAGENT_MIN_STEPS &&
    maxStepsRaw <= SUBAGENT_MAX_STEPS
      ? maxStepsRaw
      : undefined
  const modelConfigId =
    typeof item.modelConfigId === 'string' && item.modelConfigId.trim()
      ? item.modelConfigId.trim()
      : null
  const modelId =
    typeof item.modelId === 'string' && item.modelId.trim() ? item.modelId.trim() : null
  return {
    id,
    name,
    description,
    ...(instructions !== undefined ? { instructions } : {}),
    // 允许为空：用户可以明确不给这个子智能体任何工具
    tools,
    ...(maxSteps !== undefined ? { maxSteps } : {}),
    ...(modelConfigId && modelId ? { modelConfigId, modelId } : {})
  }
}

/** 归一化整份自定义清单：去重、限量、丢掉坏条目 */
export function normalizeSubagentDefinitions(value: unknown): SubagentDefinition[] {
  if (!Array.isArray(value)) return []
  const out: SubagentDefinition[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    const def = normalizeDefinition(raw)
    if (!def || seen.has(def.id)) continue
    seen.add(def.id)
    out.push(def)
    if (out.length >= SUBAGENT_MAX_DEFINITIONS) break
  }
  return out
}

/**
 * 内置子智能体覆盖的归一化。
 *
 * 与自定义定义的区别只有两处：
 * - key 必须是 `BUILTIN_SUBAGENT_IDS` 里的一员（自定义 id 混进来直接丢）；
 * - **允许没有工具**（`image_reader` 本来就是零工具），不走 `['read','glob','grep']` 兜底。
 *
 * `maxSteps` / `modelConfigId` / `modelId` 一律忽略：内置的模型与步数唯一真源是
 * `SubagentSettings.models[id]` / `maxSteps[id]`，覆盖表里再来一份只会两处打架。
 */
function normalizeBuiltinOverrides(
  value: unknown
): Partial<Record<SubagentId, SubagentDefinition>> | undefined {
  if (!value || typeof value !== 'object') return undefined
  const input = value as Record<string, unknown>
  const out: Partial<Record<SubagentId, SubagentDefinition>> = {}
  for (const id of BUILTIN_SUBAGENT_IDS) {
    const raw = input[id]
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Partial<SubagentDefinition> & Record<string, unknown>
    const name = typeof item.name === 'string' ? item.name.trim().slice(0, SUBAGENT_NAME_MAX) : ''
    const description =
      typeof item.description === 'string'
        ? item.description.trim().slice(0, SUBAGENT_DESCRIPTION_MAX)
        : ''
    if (!name || !description) continue
    const instructions =
      typeof item.instructions === 'string' && item.instructions.trim()
        ? item.instructions.slice(0, SUBAGENT_INSTRUCTIONS_MAX)
        : undefined
    const rawTools = Array.isArray(item.tools) ? item.tools : []
    const picked = new Set(rawTools.filter((t): t is string => typeof t === 'string'))
    // 按白名单顺序输出；**空数组合法**（内置的读图子智能体就是零工具）
    const tools = SUBAGENT_TOOL_KEYS.filter((key) => picked.has(key))
    out[id] = {
      id,
      name,
      description,
      ...(instructions !== undefined ? { instructions } : {}),
      tools
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * 步数收敛：只留合法 id + `[SUBAGENT_MIN_STEPS, SUBAGENT_MAX_STEPS]` 内的整数。
 *
 * 越界的整条**丢掉**（回到默认值），而不是夹到最近边界 —— 用户填 500 想要的是「更多」，
 * 悄悄给 64 会让他以为设置生效了却依旧中途停下。
 */
function normalizeMaxSteps(
  value: unknown,
  validIds: ReadonlySet<string>
): Partial<Record<SubagentId, number>> | undefined {
  if (!value || typeof value !== 'object') return undefined
  const input = value as Record<string, unknown>
  const out: Partial<Record<SubagentId, number>> = {}
  for (const id of validIds) {
    const raw = input[id]
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue
    const steps = Math.trunc(raw)
    if (steps < SUBAGENT_MIN_STEPS || steps > SUBAGENT_MAX_STEPS) continue
    out[id] = steps
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * 每个子智能体专用模型的收敛。
 *
 * 与 `normalizeMaxSteps` 同口径：只留合法 id；**成对且非空**才留下（只有一半 = 没配）。
 * 与步数不同的是这里不能「回默认值」—— 模型指向另一份配置，猜一个等于替用户换网关，
 * 所以坏数据直接丢掉、让它退回兜底链。
 */
function normalizeSubagentModels(
  value: unknown,
  validIds: ReadonlySet<string>
): Partial<Record<SubagentId, SubagentModelRef>> | undefined {
  if (!value || typeof value !== 'object') return undefined
  const input = value as Record<string, unknown>
  const out: Partial<Record<SubagentId, SubagentModelRef>> = {}
  for (const id of validIds) {
    const raw = input[id]
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Partial<SubagentModelRef>
    const modelConfigId = typeof item.modelConfigId === 'string' ? item.modelConfigId.trim() : ''
    const modelId = typeof item.modelId === 'string' ? item.modelId.trim() : ''
    if (!modelConfigId || !modelId) continue
    out[id] = { modelConfigId, modelId }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** 收敛：手改坏的数据文件 / 老版本缺字段都不该让读接口抛错 */
export function normalizeSubagentSettings(value: unknown): SubagentSettings {
  const input = (value ?? {}) as SubagentSettings
  const definitions = normalizeSubagentDefinitions(input.definitions)
  const validIds = new Set<string>([
    ...BUILTIN_SUBAGENT_IDS,
    ...definitions.map((d) => d.id)
  ])
  const raw = input.enabled
  const enabled = Array.isArray(raw)
    ? [...new Set(raw.filter((id): id is string => typeof id === 'string' && validIds.has(id)))]
    : []
  const modelConfigId =
    typeof input.modelConfigId === 'string' && input.modelConfigId.trim()
      ? input.modelConfigId.trim()
      : null
  const modelId =
    typeof input.modelId === 'string' && input.modelId.trim() ? input.modelId.trim() : null
  const maxSteps = normalizeMaxSteps(input.maxSteps, validIds)
  const models = normalizeSubagentModels(input.models, validIds)
  const overrides = normalizeBuiltinOverrides(input.overrides)
  return {
    enabled,
    ...(definitions.length > 0 ? { definitions } : {}),
    // 成对才生效：只有一半时服务端会退回父模型，这里也直接收敛成「没配」
    ...(modelConfigId && modelId ? { modelConfigId, modelId } : {}),
    ...(maxSteps ? { maxSteps } : {}),
    ...(models ? { models } : {}),
    ...(overrides ? { overrides } : {})
  }
}


// ---------- 主机脚本（scripts）----------
//
// 一段可以「一键在某台主机上执行」的命令文本（照搬 dogi 的 scripts 功能）。
// **全局一份**（不按项目），集合 + 分组落服务端数据目录，
// 经 state-ws 全量快照推给渲染端。
//
// 脚本分组只有**一层**且不可嵌套（未分组恒在首位）——
// dogi 的脚本分组只承担「归类 + 排序」，不需要多级树。
