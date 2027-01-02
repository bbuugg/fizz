/**
 * 历史消息 -> 模型消息的转换。
 *
 * **独立成文件的原因**：本文件对 Pi 只有 type-only import，运行时只引 contracts 的纯函数
 * （quote-pointer / browser 契约）与 step-context，可直接做纯函数测试；prompt.ts 对
 * `@fizz/tools` 有运行时 import，整文件不可独立加载。附件转换由同目录
 * `model-messages.attachments.test.ts` 与容器运行时的 `attachments.test.ts` 共同覆盖。
 *
 * 工具过程必须用**原生 tool-call / tool-result 结构**，不能压成
 * `[调用工具 xxx]` / `[工具 xxx 返回] xxx` 这类纯文本摘要 ——
 * 模型会把这个格式当成「助手的说话方式」，在自己的正文里照抄出来
 * （实测：多步工具链后开始输出 `[调用工具 read]` 这种假调用文本）。
 *
 * 一轮里的工具过程是扁平交错的（text, call, result, text, call, result…），
 * 按「一批 tool-call 及其全部结果」切成若干段：每段 = assistant（文本 + tool-call）
 * + tool（结果），与模型 API 要求的消息顺序一致。
 */
import type { Message, AssistantMessage, TextContent, ImageContent, ToolCall, ToolResultMessage } from '@earendil-works/pi-ai'
import { quotesToPlainText } from './quote-pointer'
import { NATIVE_HISTORY, type NativeHistory, type NativeHistoryEntry } from '@fizz/workspace/native-history'
import { isToolContentOutput } from '@fizz/workspace/browser-types'
import { LOOP_GUARD_MARKER, STEP_CONTEXT_MARKER } from './step-context'

/**
 * Agent 消息（渲染端历史的结构化镜像，与 `@fizz/workspace/message-types` 的 `AgentMessagePart`
 * 同构 —— **两边改动必须同步**，否则 server 侧全量 typecheck 会红）。
 */
export type AgentMessagePart =
  | { type: 'text'; text: string }
  | {
      /**
       * 附件（图片 / 文档）：`url` 是**取文件的地址**，落盘形态与存储无关。
       * 组装模型消息时由 `resolveAttachment` 读取字节并内联 base64，不把地址发给模型。
       */
      type: 'file'
      url: string
      mediaType: string
      name: string
    }
  | { type: 'reasoning'; text: string }
  /**
   * 只有成功结束且 retainedFrom 可解析的摘要才能替换历史。
   * `compactedThrough` = 轮内压缩的锚点（那一轮里到这条 tool-call 为止的过程也已被摘要覆盖）。
   */
  | {
      type: 'compaction-summary'
      text: string
      before?: number
      after?: number
      retainedFrom?: string
      compactedThrough?: string
      /** false 表示不可再安全切分的尾部仍超过预算；缺省表示未设置预算。 */
      tailBudgetMet?: boolean
    }
  | {
      type: 'tool-call'
      toolCallId: string
      toolName: string
      input: unknown
      toolAdapterId?: string
      toolAdapterProfile?: string
      /**
       * 工具结果。**落盘形状是回填在 tool-call 上**（没有独立的 tool-result part，
       * 见 `apps/server/src/server/agent-parts.ts`），缺省 = 没有结果。
       */
      output?: unknown
      isError?: boolean
    }
  | {
      type: 'tool-result'
      toolCallId: string
      toolName: string
      output: unknown
      isError?: boolean
    }

/** 没有原生签名的历史助手消息。Pi transport 只补当前模型身份，不编造思考签名。 */
export function historyAssistant(content: AssistantMessage['content']): AssistantMessage {
  return { role: 'assistant', content, timestamp: 0, api: 'fizz-history', provider: 'fizz-history', model: '',
    stopReason: content.some(p => p.type === 'toolCall') ? 'toolUse' : 'stop',
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } }
}

/**
 * 轮内压缩：摘要已经覆盖了「`retainedFrom` 那一轮里、到 `through` 这条调用为止」的过程，
 * 这一段不再回传（否则刷新后上下文又涨回压缩前）。
 *
 * 找不到锚点（那一轮被编辑过）就整段保留 —— 宁可多带，不能丢没被摘要的内容。
 */
function dropCompactedParts(parts: AgentMessagePart[], through: string): AgentMessagePart[] {
  const end = parts.findIndex((part) => part.type === 'tool-call' && part.toolCallId === through)
  return end < 0 ? parts : parts.slice(end + 1)
}

const COMPACTION_MARKER = '[Compacted conversation history]'

/** 系统合成的 user 提示不对应落盘用户消息，不能拿它作保留尾部的边界。 */
export function isConversationUserMessage(message: Message): boolean {
  if (message.role !== 'user') return false
  const text = typeof message.content === 'string'
    ? message.content
    : message.content.find((part) => part.type === 'text')?.text ?? ''
  return !text.startsWith(STEP_CONTEXT_MARKER) && !text.startsWith(COMPACTION_MARKER) && !text.startsWith(LOOP_GUARD_MARKER)
}

// 只按真实来源恢复签名，不能用相同的回复文本在其他轮次中猜测来源。
const sources = new WeakMap<Message, { history: NativeHistory; entry: NativeHistoryEntry }>()
export const projectedNativeSource = (message: Message) => sources.get(message)
export function bindNativeSource(message: Message, history: NativeHistory, entry: NativeHistoryEntry) {
  sources.set(message, { history, entry })
}

/** 每条模型消息属于哪条 Fizz 时间线消息（第几段），用于给领域消息（如 ACP 轮次）派生稳定条目 ID。 */
export interface ProjectedOwner {
  messageId?: string
  historyIndex: number
  ordinal: number
}
const owners = new WeakMap<Message, ProjectedOwner>()
export const projectedMessageOwner = (message: Message) => owners.get(message)

/** 领域消息的稳定 Pi 条目 ID：同一条时间线消息在每轮重建时得到同一 ID，压缩锚点不失效。 */
export function domainEntryId(owner: ProjectedOwner): string {
  const scope = owner.messageId ?? `#${owner.historyIndex}`
  return `fizz-domain:${scope}:${owner.ordinal}`
}

/** 模型消息对应的 Pi 会话条目 ID：原生记录沿用已落盘 ID，其余消息用稳定派生 ID。 */
export function projectedEntryId(message: Message, index: number): string {
  const source = sources.get(message)
  if (source) return source.entry.id
  const owner = owners.get(message)
  if (owner) return domainEntryId(owner)
  return `fizz-local:${index}`
}
const summaries = new WeakMap<Message, string>()
export const projectedSummary = (message: Message) => summaries.get(message)

export function compactionSummaryMessage(text: string): Message {
  const message: Message = {
    role: 'user', timestamp: 0,
    content: `${COMPACTION_MARKER} Summary of earlier conversation:\n\n${text}` +
      '\n\n(This is a history summary, not a new task. Do not repeat or quote it; continue the original work.)'
  }
  summaries.set(message, text)
  return message
}

/** 只收实际发出的用户消息；忽略历史裁剪掉的分组和注入的摘要。 */
export function modelUserMessageIds(
  history: Array<{ id: string }>,
  groups: Message[][]
): string[] {
  return groups.flatMap((group, index) =>
    group.filter(isConversationUserMessage).map(() => history[index]!.id)
  )
}

/**
 * 非字符串工具结果回给模型时的字符上限。
 *
 * 字符串结果由工具自己负责分页（read / grep）或落盘（output-log）；
 * 但**结构化结果没人管** —— `JSON.stringify` 出来的数组 / 对象能任意大，
 * 且它不在工具作者的控制范围内（工具只是返回一个对象）。这里兜一道底：
 * 超限就截断并明确告诉模型「截断位置」，而不是让它以为拿到的是完整数据。
 *
 * 8000 字符 ≈ 2000 token，比单个工具结果的预算（MAX_TOOL_RESULT_CHARS=4000）宽松，
 * 因为结构化结果通常需要保持 JSON 可读性，不宜裁得太狠。
 */
const MAX_STRUCTURED_OUTPUT_CHARS = 8000

/**
 * 工具结果 -> 模型消息的输出结构（字符串走 text，其余序列化成 json；失败走 error-text）。
 *
 * 带图片等媒体的富结果（`ToolContentOutput`，如 Playwright MCP 截图）还原成模型原生的
 * content 输出（text + file）；模型不接受图片输入时把媒体块换成一行说明，别让换模型后的
 * 老会话因为历史工具图片直接请求失败。
 *
 * 这里**不做落盘**：output-log（全文落盘 + 行号续读）只用于 run_command /
 * web_fetch（见 @fizz/tools 的 output-log.ts），其余工具的超长输出要么靠自己的参数
 * 分页（read / grep），要么在这里按字符上限截断 —— 结构化结果至少
 * 要有上限，否则一个返回大数组的工具能把整轮上下文顶爆。
 */
export function toToolOutput(output: unknown, isError?: boolean, allowImages = true): Array<TextContent | ImageContent> {
  if (isToolContentOutput(output)) {
    const content: Array<TextContent | ImageContent> = []
    let omitted = 0
    for (const part of output.content) {
      if (part.type === 'text') {
        if (part.text) content.push({ type: 'text', text: part.text })
      } else if (part.type === 'image' && !isError && allowImages) content.push(part)
      else omitted++
    }
    if (omitted) content.push({ type: 'text', text: isError
      ? `(${omitted} media output(s) omitted from failed tool result.)`
      : `(${omitted} image(s) omitted because image input is disabled for the current model.)` })
    return content
  }
  const raw = typeof output === 'string' ? output : JSON.stringify(output) ?? String(output)
  const text = typeof output !== 'string' && raw.length > MAX_STRUCTURED_OUTPUT_CHARS
    ? `${raw.slice(0, MAX_STRUCTURED_OUTPUT_CHARS)}\n… (Structured output truncated: ${raw.length} characters total; first ${MAX_STRUCTURED_OUTPUT_CHARS} retained. Narrow the result with more specific parameters.)` : raw
  return [{ type: 'text', text }]
}

/** 图片内联字节，文档由宿主提取文字；无法读取或类型不支持时省略并附说明。 */
export type ResolvedAttachment =
  /** 把字节直接塞进请求体：Pi provider 负责内联编码，provider 不再回连我们的地址 */
  | { kind: 'inline'; bytes: Uint8Array }
  /** 文档提取结果（含文件名、截断说明），作为原生文本 part，不把 DOCX 字节塞给模型。 */
  | { kind: 'text'; text: string }
  /** 不发这一条（读不到 / 太大），`note` 会作为一行说明进上下文 */
  | { kind: 'omit'; note?: string }

/** 附件的最小描述（与 `UploadFileRef` / file part 同构，两边都传得进来） */
export interface UploadLikeFile {
  url: string
  mediaType: string
  name: string
}

/**
 * 附件读取策略：给一条附件，返回内联字节、提取的文档正文或省略说明。
 *
 * 返回 `undefined` = 不知道 / 不归我管，只允许解析已内联的 base64，不回退到 URL。
 * 抛错被当成「读取失败」，降级成一行说明而不是让整轮炸掉。
 */
export type ResolveAttachment = (file: UploadLikeFile) => Promise<ResolvedAttachment | undefined>

/**
 * 一轮请求里内联附件的**总字节**上限（按 URL 去重后累加）。
 *
 * 15MB 的原始字节在请求体里会膨胀成约 20MB（base64 ×4/3）—— 给 Anthropic 的 32MB
 * body 上限留出正文与工具结果的余量。超过就从**最旧**的附件开始降级成一行说明：
 * 用户刚发的图更可能被追问，老图看一眼就够。
 *
 * ⚠️ 这不是「省 token」的闸：token 由像素决定，跟内联与否无关（见 `toMessages`
 * 的说明）；它挡的是**每轮重发**把请求体顶爆。
 */
export const MAX_INLINE_TOTAL_BYTES = 15 * 1024 * 1024
/** 文档文本也要有整轮限制，避免许多小文件把上下文占满。 */
const MAX_ATTACHMENT_TEXT_CHARS = 100_000

/**
 * 整轮共享的内联预算：一次 run 建一个，主历史与运行中插话共用同一份。
 *
 * `counted` 用来**跨多次组装去重**：同一张图在 `toMessages` 与插话里各出现一次
 * （或一轮内重建两次上下文），只应该扣一次预算，否则第二次会被误判成超限。
 */
export interface InlineBudget {
  remainingBytes: number
  remainingTextChars: number
  /** 已经扣过预算的附件 URL */
  counted: Set<string>
}

export function createInlineBudget(maxBytes: number = MAX_INLINE_TOTAL_BYTES): InlineBudget {
  return { remainingBytes: maxBytes, remainingTextChars: MAX_ATTACHMENT_TEXT_CHARS, counted: new Set() }
}

/** 规划后的单条附件 */
export interface PlannedAttachment {
  file: UploadLikeFile
  resolved: ResolvedAttachment
}

async function resolveOne(
  file: UploadLikeFile,
  resolve: ResolveAttachment | undefined
): Promise<ResolvedAttachment> {
  try {
    const resolved = await resolve?.(file)
    if (resolved) return resolved
    // 容器宿主已把附件转成 data URL；只做本地 base64 解码，绝不请求远程地址。
    const prefix = `data:${file.mediaType};base64,`
    if (file.url.startsWith(prefix) && file.mediaType.startsWith('image/')) {
      const binary = atob(file.url.slice(prefix.length))
      if (binary.length) return { kind: 'inline', bytes: Uint8Array.from(binary, (char) => char.charCodeAt(0)) }
    }
    return { kind: 'omit', note: `(Attachment "${file.name}" could not be read and was not sent.)` }
  } catch {
    return { kind: 'omit', note: `(Attachment "${file.name}" could not be read and was not sent.)` }
  }
}

/**
 * 把一批附件解析成「内联 / 文本 / 省略」，并扣一遍字节与文字预算。
 *
 * 预算**从后往前**分配（`files` 的调用方按「旧 → 新」排列）：超限时先牺牲最旧的，
 * 而不是先到先得把最新的挤掉。
 */
export async function planAttachments(
  files: UploadLikeFile[],
  opts?: { resolveAttachment?: ResolveAttachment; budget?: InlineBudget; omitCounted?: boolean }
): Promise<PlannedAttachment[]> {
  const planned: PlannedAttachment[] = new Array(files.length)
  const budget = opts?.budget
  const seenInBatch = new Set<string>()
  // 从新到旧串行读取，重复项在读取 / 解压前跳过，避免 Promise.all 同时展开全部历史文档。
  for (let i = files.length - 1; i >= 0; i--) {
    const file = files[i]
    if (budget && (seenInBatch.has(file.url) || (opts?.omitCounted && budget.counted.has(file.url)))) {
      planned[i] = { file, resolved: { kind: 'omit', note: `(Duplicate attachment "${file.name}"; sent only once this turn.)` } }
      continue
    }
    const item = { file, resolved: await resolveOne(file, opts?.resolveAttachment) }
    planned[i] = item
    if (!budget || item.resolved.kind === 'omit') continue
    seenInBatch.add(file.url)
    if (budget.counted.has(file.url)) continue
    if (item.resolved.kind === 'text' && item.resolved.text.length > budget.remainingTextChars) {
      item.resolved = { kind: 'omit', note: `(Document "${file.name}" exceeds this turn's text limit and was not sent.)` }
      continue
    }
    const size = item.resolved.kind === 'inline' ? item.resolved.bytes.byteLength : new TextEncoder().encode(item.resolved.text).byteLength
    if (size > budget.remainingBytes) {
      item.resolved = {
        kind: 'omit',
         note: `(Attachment "${item.file.name}" exceeds this turn's size limit and was not sent.)`
      }
      continue
    }
    budget.counted.add(item.file.url)
    budget.remainingBytes -= size
    if (item.resolved.kind === 'text') budget.remainingTextChars -= item.resolved.text.length
  }
  return planned
}

/**
 * 规划好的附件 -> 模型 part（+ 需要附在正文里的说明）。
 *
 * 形状写错**不会报错**，附件会被静默丢掉，所以这里集中一处产出、两条路
 * （历史组装 / 运行中插话）都调它。
 */
export function attachmentsToParts(
  planned: PlannedAttachment[]
): { parts: Array<ImageContent | TextContent>; notes: string[] } {
  const parts: Array<ImageContent | TextContent> = []
  const notes: string[] = []
  for (const { file, resolved } of planned) {
    if (resolved.kind === 'omit') {
       notes.push(resolved.note ?? `(Attachment "${file.name}" was not sent this turn.)`)
      continue
    }
    if (resolved.kind === 'text') {
      parts.push({ type: 'text', text: resolved.text })
      continue
    }
    if (resolved.kind === 'inline') {
      if (!file.mediaType.startsWith('image/')) {
        notes.push(`(Attachment "${file.name}" has an unsupported type and was not sent.)`)
        continue
      }
      parts.push({
        type: 'image',
        data: Buffer.from(resolved.bytes).toString('base64'),
        mimeType: file.mediaType
      })
      continue
    }
  }
  return { parts, notes }
}

/** 单批附件的快捷入口（运行中插话用：一条消息，不存在跨消息的预算排序） */
export async function attachmentParts(
  files: UploadLikeFile[],
  opts?: {
    resolveAttachment?: ResolveAttachment
    budget?: InlineBudget
    /** 插话已与现有历史同发：已内联过的附件不应再重复占请求体。 */
    omitCounted?: boolean
  }
): Promise<{ parts: Array<ImageContent | TextContent>; notes: string[] }> {
  const planned = await planAttachments(files, opts)
  return attachmentsToParts(planned)
}

/**
 * 渲染端对话历史 -> 模型消息。
 *
 * `resolveAttachment` 由宿主读取附件字节；未提供时仅接受已内联的 base64 data URL。
 * 读取失败会降级为说明，不把远程 URL 交给模型自行抓取。
 *
 * ⚠️ **内联 base64 不占额外 token**：图片 token 由 provider 按**像素**计，传 URL 还是
 * 传字节算出来是同一个数；变的只是请求体大小（×4/3，且每轮重发）。所以真正的闸是
 * `MAX_INLINE_TOTAL_BYTES`（每轮总量），不是单条消息。
 */
export async function toModelMessageGroups(
  history: Array<{ id?: string; role: 'user' | 'assistant'; parts: AgentMessagePart[]; [NATIVE_HISTORY]?: NativeHistory }>,
  opts?: {
    resolveAttachment?: ResolveAttachment
    /** 整轮共享的内联预算；不传 = 不限总量（调用方自己保证） */
    inlineBudget?: InlineBudget
    /**
     * 这个模型能不能收图片（`AiModelSettings.imageInput`）。缺省 true。
     *
     * 关掉时历史里的图片附件被**过滤成一行说明**，不是整条消息丢掉 —— 用户换过模型之后
     * 老会话仍要能继续跑（那些图片是当时模型真看过的，新模型看不见就说一句）。
     * 新消息里的图片在发送时就被拒绝（见 server 的 startTurn），不会走到这里。
     */
    allowImages?: boolean
  }
): Promise<Message[][]> {
  /**
   * 先一次性规划**整段历史**的附件：预算要按「整轮、从新到旧」分配，
   * 逐条消息各规划一次会变成按时间先到先得 —— 最旧的图反而挤掉最新的。
   */
  const perMessage = new Map<number, { kept: UploadLikeFile[]; omittedImages: number }>()
  const flat: UploadLikeFile[] = []
  for (let i = 0; i < history.length; i++) {
    const msg = history[i]
    if (msg.role !== 'user' || msg[NATIVE_HISTORY]) continue
    const allFiles = msg.parts.filter(
      (p): p is Extract<AgentMessagePart, { type: 'file' }> => p.type === 'file'
    )
    // 模型不收图片：摘掉 image/* 并附一行说明
    const kept =
      opts?.allowImages === false
        ? allFiles.filter((f) => !f.mediaType.startsWith('image/'))
        : allFiles
    perMessage.set(i, { kept, omittedImages: allFiles.length - kept.length })
    flat.push(...kept)
  }
  const planned = await planAttachments(flat, {
    resolveAttachment: opts?.resolveAttachment,
    budget: opts?.inlineBudget
  })
  const plannedByMessage = new Map<number, PlannedAttachment[]>()
  {
    let cursor = 0
    for (const [index, entry] of perMessage) {
      plannedByMessage.set(index, planned.slice(cursor, cursor + entry.kept.length))
      cursor += entry.kept.length
    }
  }

  // 摘要的展示位置不是切点：只替换它实际覆盖的 head，保留尾部及当前助手已完成的工具。
  // 旧版无边界 / 失败半份摘要无法证明覆盖范围，安全回退原文，不猜切点。
  // 轮内压缩（带 `compactedThrough`）例外：摘要所在的那一轮里，锚点之前的过程已被覆盖。
  let firstIndex = 0
  let compactSummary: string | undefined
  /** 轮内压缩：摘要所在的消息下标 + 它覆盖到的 toolCallId（含），见 `dropCompactedParts` */
  let summaryIndex = -1
  let compactedThrough: string | undefined
  for (let i = 0; i < history.length; i += 1) {
    for (const part of history[i]!.parts) {
      if (part.type !== 'compaction-summary' || part.after === undefined ||
          !part.retainedFrom || !part.text.trim()) continue
      const boundary = history.findIndex((msg, index) =>
        index < i && msg.role === 'user' && msg.id === part.retainedFrom
      )
      if (boundary < 0) continue
      firstIndex = boundary
      compactSummary = part.text
      summaryIndex = i
      compactedThrough = part.compactedThrough
    }
  }

  // 原生记录也按从新到旧分配图片预算；不能让旧图先占满额度。
  const nativeImages = new Map<NativeHistoryEntry, Set<number>>()
  for (let i = history.length - 1; i >= firstIndex; i--) {
    const entries = history[i]![NATIVE_HISTORY]?.messages ?? []
    const cut = compactedThrough && i <= summaryIndex ? entries.findIndex(e => {
      const m = e.message as Message
      return m.role === 'toolResult' && m.toolCallId === compactedThrough
    }) : -1
    for (let j = entries.length - 1; j > cut; j--) {
      const entry = entries[j]!
      const message = entry.message as Message
      if (!Array.isArray(message.content)) continue
      const kept = new Set<number>()
      for (let k = message.content.length - 1; k >= 0; k--) {
        const part = message.content[k]!
        if (part.type !== 'image' || opts?.allowImages === false) continue
        const key = `native:${entry.id}:${k}`
        const size = Math.floor(part.data.length * 3 / 4) - (part.data.endsWith('==') ? 2 : part.data.endsWith('=') ? 1 : 0)
        const budget = opts?.inlineBudget
        if (budget && !budget.counted.has(key)) {
          if (size > budget.remainingBytes) continue
          budget.remainingBytes -= size
          budget.counted.add(key)
        }
        kept.add(k)
      }
      nativeImages.set(entry, kept)
    }
  }

  const groups: Message[][] = history.map(() => [])
  for (let i = firstIndex; i < history.length; i++) {
    const msg = history[i]
    const messages = groups[i]!
    const native = msg[NATIVE_HISTORY]
    if (native) {
      let entries = native.messages
      if (compactedThrough && i <= summaryIndex) {
        const cut = entries.findIndex(e => { const m = e.message as Message; return m.role === 'toolResult' && m.toolCallId === compactedThrough })
        if (cut >= 0) entries = entries.slice(cut + 1)
      }
      const pending = new Map<string, string>()
      const complete = () => {
        for (const [toolCallId, toolName] of pending) messages.push({ role: 'toolResult', toolCallId, toolName,
          isError: true, timestamp: 0, content: [{ type: 'text', text: 'This tool call did not complete (it was aborted or the conversation ended).' }] })
        pending.clear()
      }
      for (const entry of entries) {
        const message = structuredClone(entry.message) as Message
        if (message.role === 'toolResult') {
          if (!pending.delete(message.toolCallId)) continue
        } else {
          complete()
          if (message.role === 'assistant') for (const part of message.content) {
            if (part.type === 'toolCall') pending.set(part.id, part.name)
          }
        }
        if ('content' in message && Array.isArray(message.content)) {
          // 原生图片同样受当前模型能力与整轮字节预算约束，不重新读取附件或重建正文。
          const filtered = [] as typeof message.content
          for (const [index, part] of message.content.entries()) {
            if (part.type !== 'image') { filtered.push(part as never); continue }
            if (nativeImages.get(entry)?.has(index)) filtered.push(part as never)
            else filtered.push({ type: 'text', text: '(Image omitted by current model capability or attachment budget.)' } as never)
          }
          message.content = filtered as never
        }
        sources.set(message, { history: native, entry })
        messages.push(message)
      }
      complete()
      continue
    }
    if (msg.role === 'user') {
      // 引用链接 / 旧版指针行只服务渲染端（跳转 / 高亮），进模型上下文只是噪音：
      // 还原成 `> 原文`（有批注再补一行），模型看到的就是一段普通引用
      const text = quotesToPlainText(
        msg.parts
          .map((p) => (p.type === 'text' ? p.text : ''))
          .join('')
          .trim()
      )
      const entry = perMessage.get(i)
      const omittedImages = entry?.omittedImages ?? 0
      const omittedNote =
        omittedImages > 0
          ? `(${omittedImages} image(s) omitted because image input is disabled for the current model.)`
          : ''
      const { parts, notes } = attachmentsToParts(plannedByMessage.get(i) ?? [])
      if (parts.length === 0) {
        const body = [text, omittedNote, ...notes].filter(Boolean).join('\n')
        if (body) messages.push({ role: 'user', content: body, timestamp: 0 })
        continue
      }
      // 有附件：content 升级为数组（Pi 的用户消息原生支持），附件在前文本在后
      const content: Array<ImageContent | TextContent> = [...parts]
      if (text) content.push({ type: 'text', text })
      if (omittedNote) content.push({ type: 'text', text: omittedNote })
      for (const note of notes) content.push({ type: 'text', text: note })
      messages.push({ role: 'user', content, timestamp: 0 })
      continue
    }

    let content: Array<TextContent | ToolCall> = []
    let results: ToolResultMessage[] = []
    /** 已发出、还没配到结果的 toolCallId */
    const pending = new Set<string>()

    const flush = () => {
      // 有调用没结果（用户中止 / 工具没跑完）：补一条占位结果，
      // 否则 assistant 里的 tool-call 在协议上找不到配对，请求会被 provider 拒掉
      for (const id of pending) {
        const call = content.find(
          (p): p is ToolCall => p.type === 'toolCall' && p.id === id
        )
        if (call) {
          results.push({
            role: 'toolResult', timestamp: 0, isError: true,
            toolCallId: id, toolName: call.name,
            content: [{ type: 'text', text: 'This tool call did not complete (it was aborted or the conversation ended).' }]
          })
        }
      }
      pending.clear()
      if (content.length) {
        const assistant = historyAssistant(content)
        messages.push(assistant)
      }
      if (results.length) messages.push(...results)
      content = []
      results = []
    }

    const visible = compactedThrough && i <= summaryIndex
      ? dropCompactedParts(msg.parts, compactedThrough)
      : msg.parts
    for (const part of visible) {
      if (part.type === 'compaction-summary') {
        continue
      }
      if (part.type === 'text') {
        if (part.text.trim()) content.push({ type: 'text', text: part.text })
      } else if (part.type === 'tool-call') {
        content.push({
          type: 'toolCall', id: part.toolCallId, name: part.toolName,
          arguments: (part.input ?? {}) as ToolCall['arguments']
        })
        /**
         * ⚠️ 落盘形状把结果**回填在 tool-call 的 `output` 上**（没有独立的
         * tool-result part，见 `apps/server/src/server/agent-parts.ts`）。
         *
         * 只认 `tool-result` 的话，历史里每个工具调用都会掉进 pending、被补成
         * 「未执行完成」占位 —— 下一轮模型会真的以为上一轮的工具全被中止了
         * （实测：问「刚才工具返回的是什么」，模型答「被中止了、输出是空的」）。
         */
        if (part.output !== undefined) {
          results.push({
            role: 'toolResult', timestamp: 0, isError: part.isError ?? false,
            toolCallId: part.toolCallId, toolName: part.toolName,
            content: toToolOutput(part.output, part.isError, opts?.allowImages !== false)
          })
          if (!pending.size) flush()
        } else {
          pending.add(part.toolCallId)
        }
      } else if (part.type === 'tool-result') {
        // 孤儿结果（找不到对应调用）：丢弃，否则同样过不了 provider 校验
        if (!pending.has(part.toolCallId)) continue
        pending.delete(part.toolCallId)
        results.push({
          role: 'toolResult', timestamp: 0, isError: part.isError ?? false,
          toolCallId: part.toolCallId, toolName: part.toolName,
          content: toToolOutput(part.output, part.isError, opts?.allowImages !== false)
        })
        // 这一批调用全部有结果了，收束成一段
        if (pending.size === 0) flush()
      }
      // reasoning：思考内容不回传（对模型无价值，部分 provider 还要求签名才能回传）
    }
    flush()
  }
  // 每条 Fizz 消息产出的模型消息按顺序绑定归属，领域消息据此获得稳定 Pi 条目 ID。
  for (let i = 0; i < history.length; i++) {
    const messageId = history[i]!.id
    groups[i]!.forEach((message, ordinal) => {
      owners.set(message, { ...(typeof messageId === 'string' && messageId ? { messageId } : {}), historyIndex: i, ordinal })
    })
  }
  if (compactSummary !== undefined) groups[firstIndex]!.unshift(compactionSummaryMessage(compactSummary))
  return groups
}

/** 转换完整历史；分组入口由需要保留原始消息边界的调用方使用。 */
export async function toModelMessages(
  history: Array<{ id?: string; role: 'user' | 'assistant'; parts: AgentMessagePart[] }>,
  opts?: {
    resolveAttachment?: ResolveAttachment
    inlineBudget?: InlineBudget
    allowImages?: boolean
  }
): Promise<Message[]> {
  return (await toModelMessageGroups(history, opts)).flat()
}
