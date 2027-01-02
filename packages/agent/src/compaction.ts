/**
 * 上下文压缩：把较早的对话历史换成一段**流式生成**的摘要。
 *
 * 缺省在窗口占用 80% 时触发（设置可覆盖），按目标 token 预算与安全步骤边界选择保留尾部。
 * 摘要通过 `onDelta` 逐帧吐出，调用方转成 `compaction-delta` 事件喂给前端 ——
 * 渲染与思考完全同一套折叠块，只有图标和标题不同。
 *
 * 四条硬约束：
 * 1. **切分点必须落在安全边界**：轮边界（用户消息）或步骤边界（assistant 消息之前），
 *    tool-call / tool-result 配对不被拆开（拆开会让 provider 400，或让模型以为上一轮工具全被
 *    中止）。一轮长任务自己就占满窗口时切点落进这一轮内部，见 `splitForCompaction`；
 * 2. **压缩失败必须降级**：返回 undefined，调用方撤销临时摘要、保持原上下文继续跑。
 *    压缩是为了不让对话挂掉，绝不能反过来成为新的挂点；
 * 3. **不另立 token 口径**：判断与统计都走 `context.ts` 的 `estimateMessagesTokens`；
 * 4. **压过的必须能原样重建**：整轮压缩记 `retainedFrom`，轮内压缩再记 `compactedThrough`
 *    （摘要覆盖到哪条工具调用），落盘后 `toModelMessageGroups` 据此丢掉已被摘要覆盖的过程。
 */
import type { Message } from '@earendil-works/pi-ai'
import { DEFAULT_COMPACTION_MAX_OUTPUT_TOKENS } from '@fizz/workspace/prefs'
import { compactionSummaryMessage, isConversationUserMessage } from './model-messages'

/** 摘要上限：它每轮都要发，不能让它自己把窗口吃掉 */
export const COMPACT_MAX_OUTPUT_TOKENS = DEFAULT_COMPACTION_MAX_OUTPUT_TOKENS

/** 摘要请求里单条工具结果的截断长度（字符）：远超这个数没有摘要价值 */

export interface CompactSplit {
  /** 要被摘要替换掉的历史 */
  head: Message[]
  /** 原样保留的尾部 */
  tail: Message[]
  /**
   * **轮内压缩**的锚点：摘要覆盖到这条 tool-call（含）为止，之后的过程才是 `tail`。
   * undefined = 整轮压缩（`head` 是某个 user 边界之前的全部消息，落盘按 `retainedFrom` 重建）。
   */
  compactedThrough?: string
}

export interface CompactResult {
  /** 摘要全文 */
  text: string
  /** 原样保留的尾部消息（调用方把它接在摘要消息后面） */
  kept: Message[]
  /** 保留尾部从哪条用户消息开始；落盘重建用它定位，不能用摘要的展示位置当切点。 */
  retainedFrom?: string
  /** 轮内压缩锚点（见 `CompactSplit`）；整轮压缩没有 */
  compactedThrough?: string
  beforeTokens: number
  afterTokens: number
}

export interface CompactOptions {
  /** 模型配置；所有摘要请求都由 Pi 引擎发起。 */
  piModel: import('@fizz/workspace/model-settings').AiModelConfig
  piWindow?: number
  /** 系统提示词与工具定义的已知固定开销；不包含在 afterTokens 中。 */
  baseTokens?: number
  /** 活跃 SDK 会话在当前步骤边界测得的用量；手动压缩从原生历史重算。 */
  piTokens?: number
  piSession?: import('./pi-history').PiSessionState
  piExtensions?: readonly import('@earendil-works/pi-coding-agent').ExtensionFactory[]
  /** 即将发出去的完整消息数组 */
  messages: Message[]
  /** 与 messages 中真实用户消息同序的 id（不含压缩摘要、系统预算提醒）。 */
  userMessageIds?: string[]
  /** 摘要输出上限。 */
  maxOutputTokens?: number
  /** 已确定要压、摘要请求即将发出时调一次（参数 = 压缩前 token）：调用方据此立刻亮出「正在压缩」 */
  onStart?: (before: number) => void
  /** 每生成一段摘要就调一次（调用方转成 SSE 事件）；第二参数是压缩前 token */
  onDelta: (delta: string, before: number) => void
  /** 预算不可满足时的明确诊断；此时原上下文保持不变。 */
  onFailure?: (message: string) => void
  signal?: AbortSignal
}


/**
 * 跑一次流式压缩。成功返回摘要与保留的尾部；失败（网络 / 空输出 / 中止）返回 undefined。
 *
 * 所有摘要请求都由 Pi 引擎发起；调用方负责在失败时保持原上下文不变。
 */
export async function compactContext(opts: CompactOptions): Promise<CompactResult | undefined> {
  if (opts.signal?.aborted) return
  try {
    const { withPiCompaction } = await import('./pi-compaction')
    return await withPiCompaction(opts, compactPrepared)
  } catch {
    return undefined
  }
}

async function compactPrepared(opts: CompactOptions, pi: import('./pi-compaction').PiPlan): Promise<CompactResult | undefined> {
  const configuredOutputLimit = opts.maxOutputTokens ?? COMPACT_MAX_OUTPUT_TOKENS
  const { head, tail, compactedThrough } = pi.split
  if (head.length === 0) return undefined
  const maxOutputTokens = Math.max(1, Math.floor(configuredOutputLimit))
  const keptUsers = tail.filter(isConversationUserMessage).length
  // Pi 切点落在轮内时尾部可能不含用户消息：锚点取最后一条被摘要覆盖的用户消息。
  const retainedFrom = opts.userMessageIds?.at(keptUsers > 0 ? -keptUsers : -1)
  if (opts.userMessageIds && (!opts.userMessageIds.length || !retainedFrom)) return undefined

  const beforeTokens = pi.before
  opts.onStart?.(beforeTokens)

  const text = await pi.summarize(pi.split, maxOutputTokens, beforeTokens, '', undefined)
  if (opts.signal?.aborted) return
  if (!text.trim()) return undefined

  const summaryMessage = compactionSummaryMessage(text.trim())
  const afterTokens = pi.estimate([summaryMessage, ...tail])
  return {
    text: text.trim(),
    kept: tail,
    ...(retainedFrom ? { retainedFrom } : {}),
    ...(compactedThrough ? { compactedThrough } : {}),
    beforeTokens,
    afterTokens
  }
}
