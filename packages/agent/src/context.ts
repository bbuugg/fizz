/**
 * token 估算与上下文用量统计。
 *
 * - 上游真实 usage 优先，估算只作兜底：圆环与 finish 统计共用这一套口径；
 * - token 估算带 CJK 加权，纯 ASCII 结果与 pi 原式逐字节一致；
 * - 请求环境指纹只描述模型可见内容，不含凭据。
 */
import { createHash } from 'node:crypto'
import { DEFAULT_CONTEXT_WINDOW } from '@fizz/contracts/types'
import type { AiModelConfig } from '@fizz/contracts/types'
import type { Message } from '@earendil-works/pi-ai'
import type { EngineContextMeasurement } from './engine'

/**
 * pi 的 `calculateContextTokens`（`core/compaction/compaction.ts`）：把一条助手消息的
 * `usage` 折成「发这条请求时上下文有多大」。
 *
 * ⚠️ 字段映射别照抄 pi 的四项相加：
 * - pi 的 `Usage` 把缓存拆在 `input` **之外**：`input + cacheRead + cacheWrite + output`；
 * - Fizz 流事件的 usage 里 `inputTokens` **已经包含**缓存命中的部分，
 *   `cachedInputTokens` 只是它的子集 —— 再加一遍就是重复计数。
 *
 * 所以等价式是 `totalTokens || inputTokens + outputTokens`。
 *
 * 这正是输入框圆环显示的数：最后一次请求上游**真实上报**的输入 + 输出，
 * 而不是本地按字符估出来的量。pi 的 `estimateContextTokens` 在此基础上再加
 * 「最后一条带 usage 的消息之后那些消息」的估算；一轮结束时后者为空，所以就是本函数。
 */
export function calculateContextTokens(usage: {
  totalTokens?: number
  inputTokens: number
  outputTokens: number
}): number {
  return usage.totalTokens || usage.inputTokens + usage.outputTokens
}

/** 计费可保留部分 usage，但上下文真值必须包含完整输入/输出，不能把缺失当 0。 */
export function measuredContextTokens(usage: unknown): number | undefined {
  if (!usage || typeof usage !== 'object') return undefined
  const u = usage as Record<string, unknown>
  const input = u.inputTokens ?? u.promptTokens
  const output = u.outputTokens ?? u.completionTokens
  if (typeof input !== 'number' || !Number.isFinite(input) || input <= 0 ||
      typeof output !== 'number' || !Number.isFinite(output) || output < 0) return undefined
  return input + output
}

/** 首步只复用实际相同的历史前缀；编辑、切模型后自然失效，允许真实下降。 */
export function reuseContextMeasurement(
  messages: Message[], environment: string,
  measurement: import('@fizz/contracts/types').TurnUsage['contextMeasurement']
): number | undefined {
  if (!measurement || measurement.environment !== environment ||
      !Number.isFinite(measurement.usedTokens) || measurement.usedTokens <= 0) return undefined
  // 新请求的尾部可以有连续用户消息，只在用户边界尝试，不拆工具调用组。
  let cut = messages.length
  while (cut > 0) {
    if (contextMessagesDigest(messages.slice(0, cut)) === measurement.messages) {
      return measurement.usedTokens + estimateMessagesTokens(messages.slice(cut))
    }
    if (messages[cut - 1]?.role !== 'user') break
    cut -= 1
  }
  return undefined
}

/**
 * 宽字符（CJK / 假名 / 谚文 / 全角符号）的个数。
 *
 * 只扫码点、不建数组：工具结果动辄几十万字符，`text.match(/…/g)` 会分配一个
 * 等长的字符串数组（纯中文时就是几十万个元素），在每步都跑的热路径上是纯粹的浪费。
 * `charCodeAt` 的循环没有分配，V8 能把它编成很紧的循环。
 */
function countWideChars(text: string): number {
  let wide = 0
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i)
    // 0x2E80 以下是 ASCII / 拉丁扩展 / 希腊 / 西里尔 —— 全是窄字符，先快速跳过
    if (c < 0x2e80) continue
    if (
      c <= 0x9fff || // CJK 部首、假名、CJK 统一表意文字
      (c >= 0xac00 && c <= 0xd7af) || // 谚文音节
      (c >= 0xf900 && c <= 0xfaff) || // CJK 兼容表意文字
      (c >= 0xfe30 && c <= 0xfe4f) || // CJK 兼容形式
      (c >= 0xff01 && c <= 0xff60) || // 全角 ASCII（，。：；！？等）
      (c >= 0xffe0 && c <= 0xffe6) // 全角符号（￥ ￡ 等）
    ) {
      wide += 1
    }
  }
  return wide
}

/**
 * token 估算：**CJK 加权的 pi 公式**。
 *
 * pi 原式是 `Math.ceil(chars / 4)` —— 为英文写的。一个汉字在 JS 字符串里只算 1 个
 * char，于是被估成 0.25 token，而主流分词器里它接近 1~1.5 token：**纯中文会话被
 * 低估 4~6 倍**（AGENTS.md 这种全文注入的中文文档、中文工具结果都吃这个亏）。
 *
 * 所以这里改成：宽字符按 1 token、其余按 4 字符 1 token。**纯 ASCII 的结果与 pi 逐字节
 * 相同**（`wide = 0` 时就是 `ceil(len / 4)`），只有中日韩内容会变准 —— 只是把同一把
 * 尺子换成和上游分词器一致的刻度。
 */
export function estimateTokens(text: string): number {
  if (!text) return 0
  const wide = countWideChars(text)
  return wide + Math.ceil((text.length - wide) / 4)
}

/** 一张图按 1200 token 估（pi 的 `ESTIMATED_IMAGE_CHARS = 4800` 字符 ÷ 4） */
const ESTIMATED_IMAGE_TOKENS = 1200

/**
 * 一条消息的 token 数，口径对齐 pi 的 `estimateTokens`（哪些部分算、哪些不算）：
 * 正文 + 思考 + toolCall 的 `name` 与 `JSON.stringify(arguments)` + 工具结果正文；
 * 图片按 `ESTIMATED_IMAGE_TOKENS` 直接计。
 *
 * ⚠️ 这里**直接产 token**，不再是「先数字符再除 4」：CJK 加权后除数是可变的
 * （见 `estimateTokens`），先合并字符数再除会把宽窄字符混在一起算错。
 */
function estimateMessageTokens(m: Message): number {
  const { content } = m
  if (typeof content === 'string') return estimateTokens(content)
  if (!Array.isArray(content)) return 0
  let tokens = 0
  for (const part of content) {
    switch (part.type) {
      case 'text': tokens += estimateTokens(part.text); break
      case 'thinking': tokens += estimateTokens(part.thinking); break
      case 'image': tokens += ESTIMATED_IMAGE_TOKENS; break
      case 'toolCall': tokens += estimateTokens(part.name + JSON.stringify(part.arguments)); break
    }
  }
  return tokens
}

/**
 * 一组消息的 token 数（导出：runAgent 要用它算「本轮实际请求的上下文」）。
 *
 * 逐条求和 —— 与 pi 的 `sumTokens` 一致（不是先把总字符数加完再除）。
 */
export function estimateMessagesTokens(messages: Message[]): number {
  let sum = 0
  for (const m of messages) sum += estimateMessageTokens(m)
  return sum
}

/** 键顺序不影响指纹；忽略 provider 元数据，只比较模型可见的协议内容。 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, v]) => `${JSON.stringify(key)}:${canonicalJson(v)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export function contextMessagesDigest(messages: Message[]): string {
  const normalized = messages.map((message) => ({
    role: message.role,
    ...(message.role === 'toolResult' ? { toolCallId: message.toolCallId, toolName: message.toolName, isError: message.isError } : {}),
    content: typeof message.content === 'string'
      ? [{ type: 'text', text: message.content }]
      : message.content.map((part) => {
          if (!('providerOptions' in part)) return part
          const { providerOptions: _providerOptions, ...content } = part
          return content
        })
  }))
  return createHash('sha256').update(canonicalJson(normalized)).digest('hex')
}

/** 不保存凭据；工具名、schema、系统指令及模型任一变化都会使测量失效。 */
export async function contextEnvironmentDigest(
  model: AiModelConfig, instructions: string, tools: Record<string, unknown>
): Promise<string> {
  const definitions = await Promise.all(Object.entries(tools).sort(([a], [b]) => a.localeCompare(b))
    .map(async ([name, definition]) => [name, await toolToText(definition)]))
  return createHash('sha256').update(canonicalJson({
    model: { id: model.id, kind: model.kind, model: model.model, baseURL: model.baseURL, apiStyle: model.apiStyle },
    instructions, tools: definitions
  })).digest('hex')
}

/** 单步真值只含输入与输出；工具结果是随后新增的尾部，统一按中文加权估算。 */
export function contextMeasurementTokens(measurement?: EngineContextMeasurement): number | undefined {
  const used = measuredContextTokens(measurement?.usage)
  return used !== undefined && measurement ? used + estimateMessagesTokens(measurement.toolMessages) : undefined
}

/** 步骤判据、请求基线和收尾共用：有效单步真值 → 可信 Pi 投影 → 历史测量 → 同前缀基线 → 全量估算。 */
export function measureContext(messages: Message[], options: {
  baseTokens: number
  measurement?: EngineContextMeasurement
  piTokens?: number
  piMeasured?: boolean
  baseline?: { messages: Message[]; used: number }
  previous?: import('@fizz/contracts/types').TurnUsage['contextMeasurement']
  environment?: string
}): number {
  const { baseTokens, measurement, piTokens, piMeasured, baseline, previous, environment } = options
  const measured = contextMeasurementTokens(measurement)
  if (measured !== undefined && measurement &&
      contextMessagesDigest(measurement.messages) === contextMessagesDigest(messages)) return measured
  if (piMeasured && piTokens !== undefined && Number.isFinite(piTokens) && piTokens > 0) return piTokens
  const restored = environment !== undefined ? reuseContextMeasurement(messages, environment, previous) : undefined
  if (restored !== undefined) return restored
  if (baseline && messages.length >= baseline.messages.length &&
      contextMessagesDigest(messages.slice(0, baseline.messages.length)) === contextMessagesDigest(baseline.messages)) {
    return baseline.used + estimateMessagesTokens(messages.slice(baseline.messages.length))
  }
  return baseTokens + estimateMessagesTokens(messages)
}

/**
 * 把一条工具定义折成「模型实际看到的那部分文本」：描述 + 入参 JSON Schema。
 *
 * 工具参数已是 Pi 使用的普通 JSON Schema；缺少参数时只计算描述。
 */
async function toolToText(tool: unknown): Promise<string> {
  if (!tool || typeof tool !== 'object') return ''
  const t = tool as { description?: unknown; parameters?: unknown }
  return [typeof t.description === 'string' ? t.description : '',
    t.parameters ? JSON.stringify(t.parameters) : ''].filter(Boolean).join('\n')
}

/**
 * 系统提示词 + 全部工具定义的 token 估算 —— 请求里**最容易被忽略的一块**。
 *
 * 它们不在 `messages` 里，但每次请求都要发出去，而且占比不小（项目约束文档 AGENTS.md
 * 是全文注入的 + 十来个工具的 schema）。圆环统计把它算上，口径才和上游真正收到的
 * 东西对得上；不算的话「估算 190k、上游说超了」这种错位会一直存在。
 */
export async function estimateBaseTokens(
  instructions: string,
  tools: Record<string, unknown>
): Promise<number> {
  let total = estimateTokens(instructions)
  for (const tool of Object.values(tools)) {
    // 渐进加载（内置插件 mcp-tool-search 的 deferLoading）：这些工具的 schema 本轮
    // 默认不下发，由 tool_call 分发执行。算进来会让圆环虚高。
    if (isDeferredTool(tool)) continue
    total += estimateTokens(await toolToText(tool))
  }
  return total
}

/** 宿主的 `deferLoading: true`：工具定义默认不随请求下发 */
function isDeferredTool(tool: unknown): boolean {
  return (
    !!tool &&
    typeof tool === 'object' &&
    (tool as { deferLoading?: unknown }).deferLoading === true
  )
}

/**
 * 服务端生效的**兜底窗口**：固定 `DEFAULT_CONTEXT_WINDOW`(200k)。
 *
 * 它只在「这个模型没有单独配上下文窗口」时生效 —— 模型自己的配置永远优先
 * （见 contracts 的 `resolveContextWindow`）。原先的 `FIZZ_CONTEXT_BUDGET`
 * 环境变量覆盖已移除，兜底值只保留这一个出处。
 *
 * 导出给 `GET /api/chat/context`：前端算「兜底分母」要用同一个数，两端口径才一致。
 */
export function defaultContextWindowFromEnv(): number {
  return DEFAULT_CONTEXT_WINDOW
}
