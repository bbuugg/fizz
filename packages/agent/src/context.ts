/**
 * token 估算与上下文用量统计。
 *
 * - 上游真实 usage 优先，估算只作兜底：圆环与 finish 统计共用这一套口径；
 * - token 估算带 CJK 加权，纯 ASCII 结果与 pi 原式逐字节一致；
 * - 请求环境指纹只描述模型可见内容，不含凭据。
 */
import { asSchema } from 'ai'
import { createHash } from 'node:crypto'
import { DEFAULT_CONTEXT_WINDOW } from '@fizz/contracts/types'
import type { AiModelConfig } from '@fizz/contracts/types'
import type { ModelMessage } from 'ai'
import { toolOutputFiles, toolOutputText } from './tool-output'

/**
 * pi 的 `calculateContextTokens`（`core/compaction/compaction.ts`）：把一条助手消息的
 * `usage` 折成「发这条请求时上下文有多大」。
 *
 * ⚠️ 字段映射别照抄 pi 的四项相加：
 * - pi 的 `Usage` 把缓存拆在 `input` **之外**：`input + cacheRead + cacheWrite + output`；
 * - fizz 拿到的 AI SDK usage 里 `inputTokens` **已经包含**缓存命中的部分，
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
  messages: ModelMessage[], environment: string,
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
function estimateMessageTokens(m: ModelMessage): number {
  const { content } = m
  if (typeof content === 'string') return estimateTokens(content)
  if (!Array.isArray(content)) return 0
  let tokens = 0
  for (const part of content as Array<{ type: string } & Record<string, unknown>>) {
    switch (part.type) {
      case 'text':
      // pi 把 thinking 也算进上下文（它确实占 token）
      case 'reasoning':
        tokens += estimateTokens(String(part.text ?? ''))
        break
      case 'image':
        tokens += ESTIMATED_IMAGE_TOKENS
        break
      case 'file':
        if (String(part.mediaType ?? '').startsWith('image/')) tokens += ESTIMATED_IMAGE_TOKENS
        break
      case 'tool-call':
        tokens += estimateTokens(
          String(part.toolName ?? '') + JSON.stringify(part.input ?? {})
        )
        break
      case 'tool-result':
        tokens += estimateTokens(toolOutputText(part.output))
        tokens += toolOutputFiles(part.output).filter(file => /^image(?:\/|$)/.test(file.mediaType)).length * ESTIMATED_IMAGE_TOKENS
        break
      default:
        break
    }
  }
  return tokens
}

/**
 * 一组消息的 token 数（导出：runAgent 要用它算「本轮实际请求的上下文」）。
 *
 * 逐条求和 —— 与 pi 的 `sumTokens` 一致（不是先把总字符数加完再除）。
 */
export function estimateMessagesTokens(messages: ModelMessage[]): number {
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

export function contextMessagesDigest(messages: ModelMessage[]): string {
  const normalized = messages.map((message) => ({
    role: message.role,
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

/**
 * 上下文占用的**唯一口径**：有可用真值就用真值（+ 其后的增量估算），没有才全量估算。
 *
 * 全仓只准用这一个式子回答「现在多满」：圆环与用量统计都走它，数字因此永远对得上。
 *
 * 为什么真值优先：
 * - 上游报的 usage 是**唯一的事实**，估算只是它的近似；
 * - 估算的分词刻度（CJK 加权）各家差 20%~50%，一旦用它当判据，就会「估算说超了其实没超」。
 *
 * 为什么还要估算：真值只覆盖**已经发出去的那一次**，其后的新增（本轮新消息、刚产出的
 * 工具结果）只能估 —— 这是 `realWithTail` 里 tail 的部分。
 *
 * @param realWithTail 真值 + 其后新增内容的估算；没有真值时传 0
 * @param fallbackEstimate 一条真值都没有时的全量估算（首轮）
 */
export function contextUsed(realWithTail: number, fallbackEstimate: number): number {
  return realWithTail > 0 ? realWithTail : fallbackEstimate
}

/**
 * 把一条工具定义折成「模型实际看到的那部分文本」：描述 + 入参 JSON Schema。
 *
 * 拿不到 schema（不是 AI SDK 工具 / schema 是懒加载的 thenable 且 await 失败 / 转换抛错）
 * 就只算描述：宁可低估，也不要因为一个估不准的工具把整轮对话搞挂。
 */
async function toolToText(tool: unknown): Promise<string> {
  if (!tool || typeof tool !== 'object') return ''
  const t = tool as { description?: unknown; inputSchema?: unknown }
  const parts: string[] = [typeof t.description === 'string' ? t.description : '']
  if (t.inputSchema) {
    try {
      const schema = asSchema(t.inputSchema as never) as { jsonSchema?: unknown }
      const raw = schema?.jsonSchema
      const resolved =
        raw && typeof (raw as PromiseLike<unknown>).then === 'function'
          ? await (raw as PromiseLike<unknown>)
          : raw
      if (resolved) parts.push(JSON.stringify(resolved))
    } catch {
      // 认不出来的 schema：只留描述（见函数注释）
    }
  }
  return parts.filter(Boolean).join('\n')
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
    // 渐进加载（内置插件 mcp-tool-search / AI SDK deferLoading）：这些工具的 schema 本轮
    // 默认不下发，由 tool_call 分发执行。算进来会让圆环虚高。
    if (isDeferredTool(tool)) continue
    total += estimateTokens(await toolToText(tool))
  }
  return total
}

/** AI SDK 的 `deferLoading: true`：工具定义默认不随请求下发 */
function isDeferredTool(tool: unknown): boolean {
  return (
    !!tool &&
    typeof tool === 'object' &&
    (tool as { deferLoading?: unknown }).deferLoading === true
  )
}

/**
 * 服务端生效的**兜底窗口**：环境变量 `FIZZ_CONTEXT_BUDGET` > `DEFAULT_CONTEXT_WINDOW`(200k)。
 *
 * 它只在「这个模型没有单独配上下文窗口」时生效 —— 模型自己的配置永远优先
 * （见 contracts 的 `resolveContextWindow`）。保留环境变量的意义是 dev 逃生门：
 * 接一个从没配过的本地模型时，不改代码就能把兜底值调小 / 调大。
 *
 * 导出给 `GET /api/chat/context`：前端算「兜底分母」要用同一个数，两端口径才一致。
 */
export function defaultContextWindowFromEnv(): number {
  const env = process.env.FIZZ_CONTEXT_BUDGET
  if (env) {
    const n = Number(env)
    if (Number.isFinite(n) && n > 0) return Math.floor(n)
  }
  return DEFAULT_CONTEXT_WINDOW
}
