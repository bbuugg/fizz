/**
 * 内置插件：MCP 工具渐进加载（`tool_search` + `tool_call` + `deferLoading`）。
 *
 * ## 干什么
 *
 * 会话选中的 MCP 工具较多时，不再把它们的完整 schema 一次性塞进请求：
 * - 给这些工具打上 AI SDK 的 `deferLoading: true`（SDK 会一直把它们挡在 provider 的
 *   工具定义之外）；
 * - 注册一个常驻的 `tool_search`：模型按关键词检索，返回命中工具的名称、说明与
 *   inputSchema（JSON Schema），作为普通 tool-result 进入对话历史；
 * - 注册一个常驻的 `tool_call`：模型按返回的 name + arguments 调用真实 MCP 工具，
 *   由插件在这里分发执行。
 *
 * 为什么不用 AI SDK 的 `toolSearch()`：SDK 的「直接调用」模式会在检索命中后把工具加入
 * 下一步的 provider 工具定义。工具定义位于请求最前面，每搜出一个工具就改一次，prompt
 * 前缀缓存整段失效。这里让 provider 看到的工具列表在整轮 / 整个会话里保持恒定（内置工具
 * + `tool_search` + `tool_call`），检索结果只追加在消息末尾。
 *
 * 工具太少（`minTools` 以下）时不启用：多一次检索步不划算，连 `tool_search` / `tool_call`
 * 一起摘掉，避免白占工具位。内置工具（文件 / 命令 / 浏览器 / 待办 / 子智能体）永远不延迟。
 *
 * ## 为什么挂在 `decorate`
 *
 * 插件 apply 时看不见「本轮最终有哪些工具」（MCP 工具集可能还没登记，挂载顺序不定），
 * 只有装配期的整表变换 `ctx.tools.decorate` 能看到整张表，并把延迟集合交给 `tool_call`。
 *
 * ## 怎么认出 MCP 工具
 *
 * 1. 注册来源 `source === 'mcp'`（`apps/server/src/server/chat-turn.ts` 的 `rawToolsPlugin`）；
 * 2. 工具对象上的 `metadata.mcpServer`（`packages/mcp` 的 `buildMcpToolset` 打的标记，
 *    不发给模型）—— 两个信号任一命中即算。
 *
 * `tool_call` 只允许调用被延迟的 MCP 工具，不能借它绕到内置工具 / 带审批闸的工具。
 *
 * ## 提示词是函数段
 *
 * `apply` 时还不知道会不会真的延迟（阈值要等 decorate 才算得出来），所以提示词用
 * `() => state.active ? HINT : ''`：渲染时现读，未启用时是空段，`render()` 自动跳过。
 *
 * ## 停用它
 *
 * 设置 →「插件」里关掉「MCP 工具渐进加载」：整颗不挂，MCP 工具回到全部直出。
 *
 * ⚠️ 插件目录不 import `@fizz/*`（目录可能不在仓库里）；`ai` 是例外（宿主别名提供）。
 */
import {
  asSchema,
  dynamicTool,
  jsonSchema,
  type FlexibleSchema,
  type JSONSchema7
} from 'ai'

export const TOOL_SEARCH_NAME = 'tool_search'
export const TOOL_CALL_NAME = 'tool_call'
export const DEFAULT_MIN_TOOLS = 12
export const DEFAULT_MAX_RESULTS = 8
/** 设置项 `searchDescription` / `callDescription` 的默认值（`plugin.json` 同一份文案） */
export const DEFAULT_SEARCH_DESCRIPTION =
  'Search deferred MCP tools by keywords. Returns matched tool names, descriptions and inputSchema (JSON Schema). Invoke a matched tool with `tool_call`.'
export const DEFAULT_CALL_DESCRIPTION =
  "Invoke a deferred MCP tool returned by `tool_search`. `name` must match a tool name from the search result; `arguments` must follow that tool's inputSchema."

/** 提示词：仅在真的启用了渐进加载时注入（priority 6，排在内置提示词与 tool-intent 之后） */
export const MCP_SEARCH_HINT = [
  '- 部分 MCP 工具不会一开始就列出：需要它们时先调用 `tool_search`（用中文或英文关键词描述要做什么），它会返回匹配工具的名称、说明与参数 schema（inputSchema）。',
  '- 搜到工具后用 `tool_call` 调用：`name` 填搜索结果里的工具名，`arguments` 按返回的 inputSchema 填写。',
  '- 已经搜到且够用的工具直接用 `tool_call` 调用，不要重复检索。'
].join('\n')

export interface SearchCatalogEntry {
  name: string
  description?: string
  serverName?: string
  /** 该工具的 JSON Schema（已剔除 tool-intent 注入的展示字段），tool_search 返回给模型用 */
  inputSchema?: JSONSchema7
}

/** 一次装配内的状态：`decorate` 写入，`tool_search` / `tool_call` 与提示词函数段读取 */
export interface ToolSearchState {
  active: boolean
  catalog: SearchCatalogEntry[]
  /** 延迟工具名 → 工具对象（`tool_call` 分发与参数校验用） */
  deferred: Record<string, unknown>
}

interface PluginConfig {
  minTools?: unknown
  maxResults?: unknown
  /** 工具描述（设置页 textarea）；留空回退默认 */
  searchDescription?: unknown
  callDescription?: unknown
}

/**
 * 插件 ctx 的最小结构化类型（不 import `@fizz/plugin`）：只写用得到的几项。
 */
interface PluginCtx {
  inject(deps: string[], cb: (c: PluginCtx) => void | (() => void)): unknown
  ui: { setting(item: unknown): unknown }
  tools: {
    register(name: string, tool: unknown, opts?: unknown): unknown
    decorate(
      fn: (
        tools: Record<string, unknown>
      ) => Record<string, unknown> | Promise<Record<string, unknown>>
    ): unknown
    entries(): Array<{ name: string; registration?: { source?: string } }>
  }
  prompt: {
    section(id: string, text: string | (() => string), opts?: { priority?: number }): unknown
  }
}

/** 小写、按非字母数字切开（保留下划线两侧的英文词与连续 CJK 段） */
function tokenize(text: string): string[] {
  return text
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? []
}

/**
 * 自定义检索：按「工具名精确 > 名称子串 > server 名 > 描述子串/分词」加权打分。
 *
 * 不用 SDK 默认检索的原因：默认 `tokenize` 把中文整句当一个 token、描述只按分词命中，
 * 中文自然语言查询（「截图」「打开网页」）基本搜不到。这里补上子串匹配。
 */
export function searchCatalog(catalog: readonly SearchCatalogEntry[], query: string): string[] {
  const q = query.trim().toLowerCase()
  if (!q) return []
  const terms = [...new Set(tokenize(q))].filter((term) => term.length >= 2)
  const scored: Array<{ name: string; score: number }> = []
  for (const entry of catalog) {
    const name = entry.name.toLowerCase()
    // 撞名时工具名是 `server__tool`，短名部分单独参与匹配
    const short = name.includes('__') ? name.slice(name.lastIndexOf('__') + 2) : name
    const desc = (entry.description ?? '').toLowerCase()
    const server = (entry.serverName ?? '').toLowerCase()
    let score = 0
    if (name === q || short === q) score += 100
    if (q.length >= 2) {
      if (name.includes(q)) score += 20
      if (server.includes(q)) score += 12
      if (desc.includes(q)) score += 8
    }
    for (const term of terms) {
      if (name === term) score += 60
      else if (name.includes(term)) score += 12
      if (short !== name && short.includes(term)) score += 6
      if (server.includes(term)) score += 8
      if (desc.includes(term)) score += 3
    }
    if (score > 0) scored.push({ name: entry.name, score })
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
  return scored.map((match) => match.name)
}

function readDescription(tool: unknown): string | undefined {
  if (!tool || typeof tool !== 'object') return undefined
  const description = (tool as { description?: unknown }).description
  return typeof description === 'string' ? description : undefined
}

function readServerName(tool: unknown): string | undefined {
  if (!tool || typeof tool !== 'object') return undefined
  const metadata = (tool as { metadata?: unknown }).metadata
  if (!metadata || typeof metadata !== 'object') return undefined
  const server = (metadata as { mcpServer?: unknown }).mcpServer
  return typeof server === 'string' && server ? server : undefined
}

/** 与 plugins/tool-intent 的 INTENT_PROPERTY.description 一致；只用于从展示 schema 里剔除注入字段 */
const INJECTED_INTENT_DESCRIPTION =
  '这一步的意图：一句话（≤20 字，用用户的语言）说明要达成什么，会显示为工具卡标题'

/**
 * 从展示给模型的 schema 里剔除 tool-intent 注入的 `intent` 字段：它属于 `tool_call` 顶层，
 * 不该出现在目标工具自己的 `arguments` 里。只认注入时写死的那段说明，工具自己声明的
 * `intent` 参数原样保留。
 */
function stripInjectedIntent(schema: JSONSchema7): JSONSchema7 {
  if (schema.type !== undefined && schema.type !== 'object') return schema
  const properties = schema.properties
  if (!properties || typeof properties !== 'object') return schema
  const intent = (properties as Record<string, unknown>).intent
  if (!intent || typeof intent !== 'object') return schema
  if ((intent as { description?: unknown }).description !== INJECTED_INTENT_DESCRIPTION) {
    return schema
  }
  const { intent: _intent, ...rest } = properties as Record<string, JSONSchema7>
  const required = Array.isArray(schema.required)
    ? schema.required.filter((key) => key !== 'intent')
    : undefined
  return {
    ...schema,
    properties: rest as JSONSchema7['properties'],
    ...(required !== undefined ? { required } : {})
  }
}

async function readInputSchema(tool: unknown): Promise<JSONSchema7 | undefined> {
  if (!tool || typeof tool !== 'object') return undefined
  const raw = (tool as { inputSchema?: unknown }).inputSchema
  if (raw == null) return undefined
  try {
    const schema = asSchema(raw as FlexibleSchema<unknown>)
    const json = await schema.jsonSchema
    return json ? stripInjectedIntent(json) : undefined
  } catch {
    // 认不出的 schema：检索结果里不带 schema，调用时交给工具自己处理
    return undefined
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export interface DeferralOptions {
  /** 判定为 MCP 工具的名字集合（注册来源 `mcp` 与 metadata 标记合并后的结果） */
  mcpNames: ReadonlySet<string>
  minTools: number
}

export interface DeferralResult {
  tools: Record<string, unknown>
  active: boolean
  catalog: SearchCatalogEntry[]
  /** 延迟工具名 → 原工具对象（`tool_call` 分发用） */
  deferred: Record<string, unknown>
}

/**
 * 纯函数（异步是因为要解析 JSON Schema）：决定本轮是否启用渐进加载，并产出新的工具表。
 *
 * - 真正要延迟的数量 < `minTools`：原样返回（只把 `tool_search` / `tool_call` 从表里摘掉，
 *   不延迟任何工具）；
 * - 否则：要延迟的工具改为 `{ ...tool, deferLoading: true }`（展开保留装饰器注入的 schema
 *   与 metadata），两个常驻工具保留，并生成检索用的 catalog 与可分发工具表。
 */
export async function applyToolSearchDeferral(
  tools: Record<string, unknown>,
  options: DeferralOptions
): Promise<DeferralResult> {
  const deferred: string[] = []
  for (const [name, tool] of Object.entries(tools)) {
    if (name === TOOL_SEARCH_NAME || name === TOOL_CALL_NAME) continue
    if (!tool || typeof tool !== 'object') continue
    if (!options.mcpNames.has(name) && readServerName(tool) === undefined) continue
    deferred.push(name)
  }

  if (deferred.length < options.minTools) {
    const rest: Record<string, unknown> = { ...tools }
    let changed = false
    for (const name of [TOOL_SEARCH_NAME, TOOL_CALL_NAME]) {
      if (Object.hasOwn(rest, name)) {
        delete rest[name]
        changed = true
      }
    }
    return { tools: changed ? rest : tools, active: false, catalog: [], deferred: {} }
  }

  const out: Record<string, unknown> = { ...tools }
  const catalog: SearchCatalogEntry[] = []
  const deferredTools: Record<string, unknown> = {}
  for (const name of deferred) {
    const tool = tools[name]
    if (!tool || typeof tool !== 'object') continue
    out[name] = { ...(tool as object), deferLoading: true }
    deferredTools[name] = tool
    const description = readDescription(tool)
    const serverName = readServerName(tool)
    const inputSchema = await readInputSchema(tool)
    catalog.push({
      name,
      ...(description !== undefined ? { description } : {}),
      ...(serverName !== undefined ? { serverName } : {}),
      ...(inputSchema !== undefined ? { inputSchema } : {})
    })
  }
  return { tools: out, active: true, catalog, deferred: deferredTools }
}

function clampInt(value: unknown, fallback: number, min: number, max: number): number {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim()
        ? Number(value)
        : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.floor(n)))
}

/** 从注册表与工具对象两路收集 MCP 工具名 */
function collectMcpNames(ctx: PluginCtx, tools: Record<string, unknown>): Set<string> {
  const names = new Set<string>()
  try {
    for (const entry of ctx.tools.entries()) {
      if (entry.registration?.source === 'mcp') names.add(entry.name)
    }
  } catch {
    // 同名冲突由装配期统一报错，这里不抢跑
  }
  for (const [name, tool] of Object.entries(tools)) {
    if (readServerName(tool) !== undefined) names.add(name)
  }
  return names
}

/** 常驻检索工具：返回命中工具的 name / description / serverName / inputSchema */
function createSearchTool(state: ToolSearchState, maxResults: number, description: string) {
  return dynamicTool({
    description,
    inputSchema: jsonSchema({
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Keywords describing what you want to do (Chinese or English).'
        }
      },
      required: ['query']
    }),
    execute: async (input: unknown) => {
      const query = isPlainObject(input) && typeof input.query === 'string' ? input.query : ''
      if (!state.active) return { tools: [] }
      const byName = new Map(state.catalog.map((entry) => [entry.name, entry]))
      const names = searchCatalog(state.catalog, query).slice(0, maxResults)
      return {
        tools: names.flatMap((name) => {
          const entry = byName.get(name)
          if (!entry) return []
          return [
            {
              name: entry.name,
              ...(entry.description !== undefined ? { description: entry.description } : {}),
              ...(entry.serverName !== undefined ? { serverName: entry.serverName } : {}),
              ...(entry.inputSchema !== undefined ? { inputSchema: entry.inputSchema } : {})
            }
          ]
        })
      }
    }
  })
}

/** 常驻分发工具：按 name 找到延迟工具并真正执行，只放行延迟集合里的 MCP 工具 */
function createCallTool(state: ToolSearchState, description: string) {
  return dynamicTool({
    description,
    inputSchema: jsonSchema({
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Exact deferred tool name returned by tool_search.'
        },
        arguments: {
          type: 'object',
          description:
            'Arguments for the target tool, matching its inputSchema. Omit for tools without parameters.',
          additionalProperties: true
        }
      },
      required: ['name']
    }),
    execute: async (input: unknown, options?: unknown) => {
      if (!isPlainObject(input) || typeof input.name !== 'string' || !input.name.trim()) {
        return 'Missing `name`: call tool_search first, then pass the exact tool name to tool_call.'
      }
      const name = input.name.trim()
      if (name === TOOL_CALL_NAME || name === TOOL_SEARCH_NAME) {
        return `"${name}" cannot be called through tool_call.`
      }
      if (!state.active || !Object.hasOwn(state.deferred, name)) {
        return `Unknown deferred tool "${name}". Call tool_search first to find the exact tool name; only deferred MCP tools can be invoked through tool_call.`
      }
      if (input.arguments !== undefined && !isPlainObject(input.arguments)) {
        return `Invalid arguments for "${name}": \`arguments\` must be a JSON object.`
      }
      const entry = state.catalog.find((item) => item.name === name) ?? { name }
      return invokeDeferredTool(name, entry, state.deferred[name], input.arguments, options)
    }
  })
}

async function invokeDeferredTool(
  name: string,
  entry: SearchCatalogEntry,
  tool: unknown,
  rawArguments: unknown,
  options: unknown
): Promise<unknown> {
  const rawSchema =
    tool && typeof tool === 'object' ? (tool as { inputSchema?: unknown }).inputSchema : undefined
  let args: unknown = rawArguments ?? {}
  if (rawSchema !== undefined) {
    try {
      const schema = asSchema(rawSchema as FlexibleSchema<unknown>)
      if (schema.validate) {
        const result = await schema.validate(args)
        if (!result.success) {
          return `Invalid arguments for "${name}": ${result.error.message}. Expected inputSchema: ${JSON.stringify(entry.inputSchema)}`
        }
        args = result.value
      }
    } catch {
      // 认不出的 schema：跳过本地校验，交给工具自己处理
    }
  }
  const execute =
    tool && typeof tool === 'object' ? (tool as { execute?: unknown }).execute : undefined
  if (typeof execute !== 'function') return `Tool "${name}" has no execute function.`
  try {
    return await (execute as (input: unknown, options?: unknown) => unknown)(args, options)
  } catch (err) {
    return `[tool_call failed] ${name}: ${err instanceof Error ? err.message : String(err)}`
  }
}

export default {
  name: 'mcp-tool-search',
  inject: [],

  apply(ctx: PluginCtx, config?: PluginConfig) {
    const minTools = clampInt(config?.minTools, DEFAULT_MIN_TOOLS, 1, 100)
    const maxResults = clampInt(config?.maxResults, DEFAULT_MAX_RESULTS, 1, 20)
    const searchDescription =
      typeof config?.searchDescription === 'string' && config.searchDescription.trim()
        ? config.searchDescription.trim()
        : DEFAULT_SEARCH_DESCRIPTION
    const callDescription =
      typeof config?.callDescription === 'string' && config.callDescription.trim()
        ? config.callDescription.trim()
        : DEFAULT_CALL_DESCRIPTION

    const state: ToolSearchState = { active: false, catalog: [], deferred: {} }

    ctx.inject(['tools'], (c) => {
      const meta = {
        priority: 0,
        origin: 'builtin',
        source: 'builtin:mcp-tool-search',
        pluginId: 'mcp-tool-search'
      }
      c.tools.register(TOOL_SEARCH_NAME, createSearchTool(state, maxResults, searchDescription), {
        ...meta,
        label: '搜索工具',
        icon: 'search'
      })
      c.tools.register(TOOL_CALL_NAME, createCallTool(state, callDescription), {
        ...meta,
        label: '调用工具',
        icon: 'wrench'
      })
      c.tools.decorate(async (tools) => {
        const result = await applyToolSearchDeferral(tools, {
          mcpNames: collectMcpNames(c, tools),
          minTools
        })
        state.active = result.active
        state.catalog = result.catalog
        state.deferred = result.deferred
        return result.tools
      })
    })

    ctx.inject(['prompt'], (c) => {
      // 函数段：渲染时现读 state.active（apply 时还不知道会不会启用）
      c.prompt.section('mcp-tool-search', () => (state.active ? MCP_SEARCH_HINT : ''), {
        priority: 6
      })
    })
  }
}
