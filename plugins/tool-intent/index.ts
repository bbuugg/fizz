/**
 * 内置插件：让模型为**每一次工具调用**写一句「这一步要干什么」（字段名 `intent`）。
 *
 * 它同时做三件事，缺一件体验就不成立：
 * 1. **schema 注入**（`ctx.tools.decorate`）：给每个工具补一个 `intent` 字段，排在**第一位**
 *    —— 入参是流式生成的，排后面的话标题要等整段 JSON 收完才变；
 * 2. **步骤标题**（`tool:annotate` 钩子）：从还在流式生成的半截 JSON 里把这句话抠出来，
 *    界面拿它当工具卡标题（`part.label`），第一帧就有标题；
 * 3. **提示词约定**（`ctx.prompt.section`）：告诉模型怎么填（一句话、不复述工具名）。
 *
 * 三件事必须在同一个插件里：关掉时 schema、标题、提示词一起消失，不会出现「教了但 schema
 * 里没有」的分裂。
 *
 * ## 为什么 schema 注入要放在插件里（而不是引擎）
 *
 * 引擎只提供**通用的整表变换**入口（`ctx.tools.decorate`），不认任何具体字段名；
 * `intent` 这个字段名与它的提取规则都只在本文件里出现。校验阶段会把 `intent` **摘掉**
 * （见下面的 `stripInjected`）：工具执行 / MCP 转发拿到的永远是干净的业务入参，
 * 界面与审批卡用的是引擎从 `tool:annotate` 算出的标题（`part.label` / 确认请求的 `label`）。
 *
 * ## 停用它
 *
 * 设置 →「插件」里关掉「工具意图」。关掉后：不再注入字段（每个工具省一份 schema tokens）、
 * 工具卡标题退回工具名、提示词里那条约定也不再出现；历史里已有的标题（`part.label`）不受影响。
 *
 * ⚠️ 容器型项目的运行时也内联本文件（`docker/container-project/runtime/entry.ts`），
 * 所以这里**只准用 `ai`**，不要 import `@fizz/*`。
 */
import {
  asSchema,
  jsonSchema,
  type FlexibleSchema,
  type JSONSchema7,
  type Schema,
  type ToolSet
} from 'ai'

/** 字段名（与 `packages/tools` 读审批文案、界面读 `part.label` 都无关：那两处不认字段名） */
export const TOOL_INTENT_FIELD = 'intent'

/** 系统提示词里的使用约定（与字段说明分工：这里说「怎么填」，schema 里只说「是什么」） */
export const INTENT_HINT = [
  '',
  '- 每次调用工具都要填 `intent`：一句话（≤20 字，用用户的语言）说明这一步要达成什么 —— 它就是工具卡的标题，不要复述工具名或参数。'
].join('\n')

/**
 * 注入给模型的字段说明。
 *
 * ⚠️ 这段话会在**每一个**工具的 schema 里各出现一次，所以刻意写得极短：它是
 * 「每个工具 +N tokens」的固定成本。完整约定在系统提示词里，只出现一次。
 */
const INTENT_PROPERTY: JSONSchema7 = {
  type: 'string',
  description: '这一步的意图：一句话（≤20 字，用用户的语言）说明要达成什么，会显示为工具卡标题'
}

/** 从**还在流式生成**的入参 JSON 里抠出 intent（完整 tool-call 到达前只能按文本抠） */
export function intentFromInputText(text: string): string {
  const matched = /"intent"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(text)
  if (!matched) return ''
  const raw = matched[1]!
  try {
    return JSON.parse(`"${raw}"`) as string
  } catch {
    // 半截（转义序列还没吐完）就先用原文，下一帧会覆盖
    return raw
  }
}

/**
 * 把 `intent` 塞进工具 schema 的**第一位**，校验后把它摘掉。
 *
 * 两个必须注意的点：
 * 1. **必须排第一位**：入参是流式生成的，排后面标题要等整段 JSON 收完才变；
 * 2. **校验后必须摘掉**：它只服务标题（引擎从流式入参/完整 JSON 里抠），不属于工具
 *    自己的入参 —— 留着会让 MCP server 按 `inputSchema` 校验时报
 *    「Invalid arguments」（历史上真的发生过）。原 schema 可能是 `.strict()`，
 *    所以先从对象里摘掉再交给原校验。
 * 3. 只处理对象入参；根上是 `$ref` 的、或工具自己已经声明了同名字段的，原样放行。
 */
export async function injectIntent(tools: Record<string, unknown>): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  for (const [name, entry] of Object.entries(tools)) {
    // 待办清单是模型给自己记进度用的，标题就是「更新待办清单」，再要一句意图只是噪音
    out[name] = name === 'todowrite' ? entry : await injectOne(entry as ToolSet[string])
  }
  return out
}

async function injectOne(entry: ToolSet[string]): Promise<ToolSet[string]> {
  const raw = (entry as { inputSchema?: FlexibleSchema<unknown> }).inputSchema
  let json: JSONSchema7
  try {
    // `jsonSchema` 可能是 PromiseLike（standard schema 那一路），统一 await 掉
    json = await asSchema(raw).jsonSchema
  } catch {
    return entry
  }
  if (!json || (json.type !== undefined && json.type !== 'object')) return entry
  if (typeof json.$ref === 'string') return entry
  const properties = (json.properties ?? {}) as Record<string, JSONSchema7>
  if (TOOL_INTENT_FIELD in properties) return entry

  const injected = jsonSchema(
    {
      ...json,
      properties: { [TOOL_INTENT_FIELD]: INTENT_PROPERTY, ...properties },
      // 放进 required 只是给模型的强提示：运行期校验只认 `validate`（下面那层），
      // 模型漏填不会让整轮报错，界面退回工具名当标题。
      required: [
        TOOL_INTENT_FIELD,
        ...((json.required ?? []) as string[]).filter((k: string) => k !== TOOL_INTENT_FIELD)
      ]
    },
    { validate: stripInjected(asSchema(raw)) }
  ) as FlexibleSchema<unknown>

  return { ...entry, inputSchema: injected } as ToolSet[string]
}

/** 先摘掉注入字段再做原校验（原 schema 可能是 `.strict()`，带着它会被判失败） */
function stripInjected(base: Schema<unknown>) {
  return async (value: unknown) => {
    const raw =
      value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
    const { [TOOL_INTENT_FIELD]: _intent, ...rest } = raw
    return base.validate ? base.validate(rest) : { success: true as const, value: rest }
  }
}

/**
 * 插件 ctx 的最小结构化类型（不 import `@fizz/plugin`）：插件目录可能不在仓库里，
 * 指望能解析到 workspace 包不可靠；`ai` 是例外（宿主别名提供）。
 */
interface PluginCtx {
  inject(deps: string[], cb: (c: PluginCtx) => void | (() => void)): unknown
  prompt: { section(id: string, text: string, opts?: { priority?: number }): unknown }
  tools: {
    decorate(fn: (tools: Record<string, unknown>) => Promise<Record<string, unknown>>): unknown
  }
  hooks: {
    on(
      name: string,
      listener: (
        info: { toolCallId: string; toolName: string; inputText: string; phase: string },
        next: () => { label?: string }
      ) => { label?: string }
    ): unknown
  }
}

export default {
  name: 'tool-intent',
  inject: [],

  apply(ctx: PluginCtx) {
    // 三半各自声明依赖：设置页那次 inspect 没有 hooks / prompt 也不会把整颗插件推迟
    ctx.inject(['tools'], (c) => {
      c.tools.decorate(injectIntent)
    })
    ctx.inject(['hooks'], (c) => {
      c.hooks.on('tool:annotate', (info, next) => {
        if (info.toolName === 'todowrite') return next()
        const label = intentFromInputText(info.inputText).trim()
        // around 范式：把下游的标注合进来，不覆盖别的插件给的字段
        return label ? { ...next(), label } : next()
      })
    })
    ctx.inject(['prompt'], (c) => {
      // priority > 0：排在装配产出的内置提示词之后（与「用户约定」同一套顺序语义）
      c.prompt.section('tool-intent', INTENT_HINT, { priority: 5 })
    })
  }
}
