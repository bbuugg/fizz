/** 模型配置与 AI 偏好类型：设置页 / 服务端 / 内置 agent 共用一份归一化口径。 */
import type { ModelAuthMode, ModelOAuthCredentialStore } from './model-oauth'

export type AiProviderKind =
  | 'openai'
  | 'anthropic'
  | 'deepseek'
  | 'google'
  | 'openai-compatible'

/**
 * OpenAI 系接口风格：
 * - chat-completions：/v1/chat/completions，第三方兼容网关（Ollama/vLLM/中转）普遍支持
 * - responses：/v1/responses，OpenAI 官方新接口
 * 省略时按 kind 取默认：openai → responses，openai-compatible → chat-completions
 */
export type AiApiStyle = 'chat-completions' | 'responses'

/**
 * 单个模型的进阶设置（`AiModelEntry.settings`）。
 *
 * 为什么按**模型**而不是按配置：能力与上限是模型自己的属性 —— 同一个网关下
 * 128k 的便宜模型与 400k 的旗舰、支持视觉与不支持视觉的，可以并存。
 *
 * **所有字段都可缺省**，缺省语义见 `resolveModelSettings`（工具 / 图片 / 思考都开、
 * 输出不限、协议跟随配置）。
 */
export interface AiModelSettings {
  /**
   * 单次回复的最大输出 token（OpenAI 的 `max_output_tokens` / `max_completion_tokens`）。
   *
   * ⚠️ 不等于「上下文窗口」：OpenAI 协议里没有单独的 `max_input_tokens`，输入可用空间
   * = 窗口 − 输出。这里只钉输出上限；输入侧由同一个模型的 `contextWindow` 管。
   */
  maxOutputTokens?: number
  /** 是否允许向这个模型下发工具（缺省 true）。关掉 = 请求里一个工具都不带。 */
  toolCall?: boolean
  /** 是否接受图片输入（缺省 true）。关掉 = 发送时拒绝图片附件，历史里的图片被过滤。 */
  imageInput?: boolean
  /** 是否透传思考内容（缺省 true）。关掉 = `reasoning-delta` 不再下发，也就不进历史。 */
  reasoning?: boolean
  /** 这个模型的接口风格覆盖（仅 openai / openai-compatible 有意义）；缺省跟随配置 */
  apiStyle?: AiApiStyle
}

/**
 * 一份模型配置里的**一个模型**：id + 它自己的窗口与进阶设置。
 *
 * 之前这些是三个平行结构（`models: string[]` + `contextWindows` / `modelSettings` 两张
 * 按 id 索引的表），改 id 要同时搬三处，而且结构上允许 key 不在清单里。现在合成一个数组：
 * 顺序即展示顺序，删除 / 改名天然是整条搬走。
 */
export interface AiModelEntry {
  /** 上游模型 id（如 `gpt-4o`） */
  id: string
  /** 用户可编辑的展示名；缺省或留空时显示 id，不参与上游请求与会话绑定。 */
  name?: string
  /**
   * 上下文窗口上限（token）。缺省 = `DEFAULT_CONTEXT_WINDOW` 兜底。
   * 会话实际窗口可单独调低；ACP 会话不读它（上下文在 agent 侧管理）。
   */
  contextWindow?: number
  /** 进阶设置（工具 / 图片 / 思考 / 输出上限 / 协议覆盖）；缺省全部走默认值 */
  settings?: AiModelSettings
}

export interface AiModelConfig {
  id: string
  name: string
  kind: AiProviderKind
  /** 认证方式；缺省（含旧数据）按 apiKey。OAuth 模式下 apiKey / baseURL 不使用 */
  authMode?: ModelAuthMode
  /** OAuth 厂商（Pi 内置 provider id，见 MODEL_OAUTH_PROVIDERS）；仅 authMode === 'oauth' */
  oauthProvider?: string
  apiKey?: string
  /** 是否已保存 apiKey（脱敏展示用） */
  hasApiKey?: boolean
  baseURL?: string
  /**
   * 仅由 `AgentDomain.resolveModelConfig` 注入的运行时凭据读写口（不落盘、不进 ModelView）。
   *
   * OAuth 配置发给模型时由 Pi 运行时经它读写 / 刷新加密凭据；持久化层永远见不到它。
   */
  oauthStore?: ModelOAuthCredentialStore
  /**
   * 这份配置下**可选的模型清单**（同一网关 + 同一 key 下的多个模型共用一个配置，
   * 不必为每个模型抄一份 baseURL / apiKey）。顺序即展示顺序。
   *
   * **可以为空**：先把网关 / key 建好、模型之后再补，或者把模型全删光。
   * 空的配置不能用于对话（`resolveModelConfig` 会给出明确报错）。
   */
  models: AiModelEntry[]
  /**
   * 实现细节：provider 构造需要的 model 字段，保存时取清单第一项；清单为空时是空字符串。
   * **无「默认」语义** —— 对话用哪个模型由会话显式绑定（见
   * `AgentDomain.resolveModelConfig(id, modelId)`：解析时把它覆盖成「这一轮选中的那个」），
   * 下游构造 provider 的地方（`resolveModel(config)`、agent 构造）只读 `model` 一个字段，
   * 不必层层透传 modelId。
   */
  model: string
  /** 仅 openai / openai-compatible 有效；缺省按 kind 取默认 */
  apiStyle?: AiApiStyle
  temperature?: number
  maxTokens?: number
  /** 携带的历史消息条数 */
  contextMessages?: number
  createdAt: number
  updatedAt: number
}

/** 模型进阶设置缺省值（未配置的模型都按它走） */
export const DEFAULT_MODEL_SETTINGS = {
  toolCall: true,
  imageInput: true,
  reasoning: true
} as const

/** 解析后的模型进阶设置：布尔项一定有值，其余缺省不出现 */
export interface ResolvedModelSettings {
  maxOutputTokens?: number
  toolCall: boolean
  imageInput: boolean
  reasoning: boolean
  apiStyle?: AiApiStyle
}

/** 按模型 id 找清单里的那一条（找不到返回 undefined，不回退到第一个） */
export function findModelEntry(
  models: readonly AiModelEntry[] | undefined,
  modelId: string | undefined
): AiModelEntry | undefined {
  if (!modelId) return undefined
  return models?.find((entry) => entry.id === modelId)
}

/**
 * 解析某个模型的进阶设置：显式配置 > 缺省值。
 *
 * 非正数 / 非有限数的 `maxOutputTokens` 当「没配」（手改坏的 JSON 不该把输出钉成 0）；
 * 布尔项只有**显式 false** 才算关（缺省 / 坏值一律按开）。
 */
export function resolveModelSettings(
  models: readonly AiModelEntry[] | undefined,
  modelId: string | undefined
): ResolvedModelSettings {
  const raw = findModelEntry(models, modelId)?.settings
  const tokens = raw?.maxOutputTokens
  const maxOutputTokens =
    typeof tokens === 'number' && Number.isFinite(tokens) && tokens > 0 ? Math.floor(tokens) : undefined
  return {
    ...(maxOutputTokens !== undefined ? { maxOutputTokens } : {}),
    toolCall: raw?.toolCall !== false,
    imageInput: raw?.imageInput !== false,
    reasoning: raw?.reasoning !== false,
    ...(raw?.apiStyle === 'chat-completions' || raw?.apiStyle === 'responses'
      ? { apiStyle: raw.apiStyle }
      : {})
  }
}

/**
 * 把「按模型的协议覆盖」应用到整份配置上（`resolveModel` 只读 `model` 与 `apiStyle`）。
 *
 * 只处理 `apiStyle`：其余设置是**调用时**的参数（maxOutputTokens / 工具集 / 思考过滤），
 * 不能塞进配置对象。
 */
export function withModelApiStyle(config: AiModelConfig): AiModelConfig {
  const { apiStyle } = resolveModelSettings(config.models, config.model)
  if (!apiStyle || apiStyle === config.apiStyle) return config
  return { ...config, apiStyle }
}

/**
 * 模型没配上下文窗口时的兜底（token）。
 * 只在「这个模型没有单独配置」时生效（兜底值固定，不再由环境变量覆盖）。
 */
export const DEFAULT_CONTEXT_WINDOW = 200_000
/** 最小会话上下文窗口（token）；模型上限低于此值时仍以模型上限为准。 */
export const MIN_CONTEXT_WINDOW = 20_000

/**
 * 解析某个模型的上下文窗口：显式配置 > 兜底值。
 *
 * 非正数 / 非有限数一律当「没配」—— 手改坏的 JSON 不该让窗口变成 0 或 NaN。
 */
export function resolveContextWindow(
  models: readonly AiModelEntry[] | undefined,
  modelId: string | undefined,
  fallback: number = DEFAULT_CONTEXT_WINDOW
): number {
  return modelContextWindow(findModelEntry(models, modelId)?.contextWindow, fallback)
}

/** 列表遍历已有模型条目时直接归一化，避免每行重新查找。 */
export function modelContextWindow(raw: number | undefined, fallback: number = DEFAULT_CONTEXT_WINDOW): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return Math.floor(raw)
  return typeof fallback === 'number' && Number.isFinite(fallback) && fallback > 0
    ? Math.floor(fallback)
    : DEFAULT_CONTEXT_WINDOW
}

/**
 * 解析会话实际使用的上下文窗口：会话覆盖值（若有）会限制在 20k 与模型上限之间。
 * 无覆盖时跟随模型上限；模型未配置时使用 fallback。
 */
export function resolveEffectiveContextWindow(
  models: readonly AiModelEntry[] | undefined,
  modelId: string | undefined,
  sessionWindow: number | null | undefined,
  fallback: number = DEFAULT_CONTEXT_WINDOW
): number {
  const maximum = resolveContextWindow(models, modelId, fallback)
  if (typeof sessionWindow !== 'number' || !Number.isFinite(sessionWindow) || sessionWindow <= 0) {
    return maximum
  }
  const normalized = Math.floor(sessionWindow)
  return Math.max(Math.min(maximum, MIN_CONTEXT_WINDOW), Math.min(maximum, normalized))
}

// ---------- 技能（类型已迁至 @fizz/skills） ----------

/**
 * Agent 工具权限模式（在设置 →「通用」里切换，随每轮请求上送服务端）：
 *
 * - `full`     完全访问：读写文件、执行命令都不问（默认之外最省事，也最危险）；
 * - `confirm`  确认模式：**所有会改动东西的操作**（写文件 / 编辑文件 / 删除 / 执行命令）
 *              都先弹卡片等用户点「允许」，被拒绝时模型不会重试；
 * - `readonly` 只读模式：只允许看（列目录 / 读文件 / 搜索 / 读技能），
 *              任何写入与执行都被直接拒绝（工具回一条说明，让模型转告用户）。
 *
 * 默认是 `confirm`：宁可多问一句，也不要让 Agent 静默改盘。
 */
export type AiPermissionMode = 'full' | 'confirm' | 'readonly'

/**
 * 命令沙箱开关（设置 → AI → 偏好，默认 `off`）：
 *
 * - `off`：不套沙箱，命令按原样执行（与加这个开关之前完全一致）；
 * - `workspace-write`：命令经平台沙箱（Linux bwrap / macOS sandbox-exec）包一层，
 *   只允许写工作区与临时目录，越界写入被内核拒绝。
 *
 * 与 {@link AiPermissionMode} **正交**：权限档决定「要不要问」，沙箱决定「批准之后能写哪」。
 * 单独成开关而不是跟着权限档走，是因为没有可用后端的平台必须明确停在「不隔离」，
 * 不能假装隔离了。只看文件写入效果（不拦网络 / 进程）。
 */
export type CommandSandboxMode = 'off' | 'workspace-write'

/**
 * AI Agent 后端：
 * - 内置：内置 Agent 驱动（复用模型配置），工具由应用自己提供
 * - acp：连接外部 ACP agent（如 opencode），应用作为 ACP 客户端
 *
 * ⚠️ 历史数据兼容：早期这个值叫 `'ai-sdk'`，已存的旧会话里还是旧字符串；
 * 运行时判断一律是 `=== 'acp'`（else 即内置 Agent），旧值不受影响。
 */
export type AgentBackend = 'builtin' | 'acp'

/** 一轮绑定的模型目标：configId 为内置模型配置 id 或 ACP agent id。 */
export interface AgentTarget {
  backend: AgentBackend
  configId?: string
  /** 内置为配置内的上游模型 id；ACP 为 agent 广告的模型 id。 */
  modelId?: string
}

/**
 * 一轮内置 Agent 的思考强度，直接采用 Pi 的 thinking level。
 *
 * 缺省 / `undefined` = `off`；UI 滑块按 Pi 的七档 `off → max` 排列，不做兼容映射。
 * ACP 会话不使用这个字段：外部 Agent 的思考档走 `acpThoughtLevel`。
 */
export type AiReasoningEffort =
  | 'off'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'

/** 全部合法档位（配置 / HTTP 入参归一化用；UI 滑块展示 off→max 共七档） */
export const AI_REASONING_EFFORTS = [
  'off',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max'
] as const satisfies readonly AiReasoningEffort[]

/** 把任意输入归一成合法档位；非法 / 缺省 = `undefined` */
export function normalizeReasoningEffort(value: unknown): AiReasoningEffort | undefined {
  return typeof value === 'string' && (AI_REASONING_EFFORTS as readonly string[]).includes(value)
    ? (value as AiReasoningEffort)
    : undefined
}
