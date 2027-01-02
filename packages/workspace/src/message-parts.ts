/** 对话 parts 合并助手：流式增量、工具结果回填、历史归一化与压缩摘要折叠。 */
import type { AgentStreamEvent, DelegationStreamEvent } from '@fizz/agent/types'
import type { AgentChatMessage, AgentMessagePart } from './message-types'
import { ERROR_TEXT_PREFIX } from './message-types'
import type { AcpToolCallContent } from '@fizz/acp'

/**
 * 流式增量并入 parts：接进**本步内最近的一条同类型 part**，不一个字一个 part。
 *
 * 「本步」的边界是工具调用：往回找的路上撞到 `tool-call` 就另起一段 ——
 * 那是被切开的另一段过程，正文不该跨过工具卡继续长。错误块（`⚠️ ` 前缀）同样是边界，
 * 否则一段正常回答会被并进错误提示里，跟着一起渲染成错误。
 *
 * 为什么不是「只接最后一条」（2026-11 修）：ACP 侧（以及部分网关）会把思考与正文
 * **交替**流出来 —— `[思考两字][正文三字][思考两字]…`。只认最后一条时每一小段各自成
 * 一条 part，而渲染端按「连续的同类 part 成组」画：
 * - 流式中每段思考都被单独包成一个「思考过程」分组，一段话被拆成十几个 markdown 段落；
 * - 整轮结束后除最后一小段正文，其余全被收进折叠条 —— 正文等于被藏了。
 * 往回找同类那条接着写，两种流交替回来就是「一条思考 + 一条正文」。
 *
 * 前后端共用这一份：服务端收口消息、前端拼运行中的实时预览，
 * 两处的合并口径必须一致，否则「跑的时候」和「跑完之后」的卡片会跳一下。
 */
export function appendPartDelta(
  parts: AgentMessagePart[],
  type: 'text' | 'reasoning' | 'compaction-summary',
  delta: string
): void {
  if (!delta) return
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index]
    if (!part) continue
    // file 也是「位置性」内容：跨过它把后文并进它前面那段，图片在时间线上的位置
    // 就整体往前挪了（表现为「先说完话，图又跑到开头」）。遇到就收手，另起一段。
    if (part.type === 'tool-call' || part.type === 'file') break
    // 错误块不接增量（见上面注释）；判据与渲染端的 `isErrorText` 同一口径
    if (part.type === 'text' && part.text.trimStart().startsWith(ERROR_TEXT_PREFIX)) break
    if (part.type !== type) continue
    // 复制替换而不是原地改：调用方（前端 store）每帧做的是浅拷贝数组，
    // 共享的 part 对象被原地改会「追溯」污染上一帧的快照。
    parts[index] = { ...part, text: part.text + delta }
    return
  }
  parts.push({ type, text: delta })
}

/**
 * 折叠上下文压缩事件：与 `appendPartDelta` 同一套合并口径，额外把首帧的 `before`
 * / 末帧的 `after` 写到摘要 part 上。服务端落盘（`agent-parts.ts`）与前端 live
 * 渲染（`lib/parts.ts`）共用，两端不会写岔。
 */
export function foldCompactionEvent(
  parts: AgentMessagePart[],
  event: Extract<AgentStreamEvent, { type: 'compaction-delta' | 'compaction-end' | 'compaction-abort' }>
): void {
  if (event.type === 'compaction-abort') {
    for (let index = parts.length - 1; index >= 0; index -= 1) {
      const part = parts[index]
      if (part?.type === 'compaction-summary' && part.after === undefined) parts.splice(index, 1)
    }
    return
  }
  if (event.type === 'compaction-delta') {
    const last = parts.at(-1)
    // 一次失败后再次压缩 / 已完成的压缩之后再压缩，都要另起一份临时摘要。
    if (event.before !== undefined || last?.type !== 'compaction-summary' || last.after !== undefined) {
      parts.push({ type: 'compaction-summary', text: event.delta })
    } else appendPartDelta(parts, 'compaction-summary', event.delta)
    if (event.before === undefined) return
  }
  const patch =
    event.type === 'compaction-delta' ? { before: event.before } : {
      after: event.after,
      retainedFrom: event.retainedFrom,
      ...(event.compactedThrough ? { compactedThrough: event.compactedThrough } : {}),
      ...(event.tailBudgetMet !== undefined ? { tailBudgetMet: event.tailBudgetMet } : {})
    }
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index]
    if (part?.type !== 'compaction-summary') continue
    parts[index] = { ...part, ...patch }
    return
  }
}

/** 重试只回滚失败步骤的输出；成功压缩已改写请求前缀，不能跟着被抹掉。 */
export function preserveCompactionSummary(
  parts: AgentMessagePart[],
  rolledBack: AgentMessagePart[]
): AgentMessagePart[] {
  let summary: AgentMessagePart | undefined
  for (const part of parts) {
    if (part.type === 'compaction-summary' && part.after !== undefined && part.retainedFrom) summary = part
  }
  return summary && !rolledBack.includes(summary) ? [...rolledBack, summary] : rolledBack
}

/** 工具调用开始：先落一条 part，结果回来时用 `foldToolResult` 回填 */
export function appendToolCallPart(
  parts: AgentMessagePart[],
  call: { toolCallId: string; toolName: string; input: unknown }
): void {
  parts.push({
    type: 'tool-call',
    toolCallId: call.toolCallId,
    toolName: call.toolName,
    input: call.input
  })
}

/**
 * 工具结果回填到对应的 `tool-call` 上。
 *
 * 不另起一条 `tool-result`：主对话落盘的就是「结果挂在调用上」，渲染端也只认这一种。
 * 找不到对应调用（事件乱序 / 已被裁剪掉）就静默丢弃 —— 结果单独飘着没有意义。
 */
export function foldToolResult(
  parts: AgentMessagePart[],
  result: { toolCallId: string; output: unknown; isError?: boolean }
): void {
  for (let index = parts.length - 1; index >= 0; index -= 1) {
    const part = parts[index]
    if (!part || part.type !== 'tool-call' || part.toolCallId !== result.toolCallId) continue
    parts[index] = settledToolCall(part, result)
    return
  }
}

function settledToolCall(
  part: Extract<AgentMessagePart, { type: 'tool-call' }>,
  result: { output: unknown; isError?: boolean }
): Extract<AgentMessagePart, { type: 'tool-call' }> {
  // 替换而不修改旧快照；工具结束后不再保留实时输出和流式入参。
  const { liveOutput: _live, inputText: _input, ...call } = part
  return { ...call, output: result.output, ...(result.isError ? { isError: true } : {}) }
}


/** 只在反序列化边界接受旧的独立结果，不让它进入新消息或流式快照。 */
type StoredPart = AgentMessagePart | Extract<DelegationStreamEvent, { type: 'tool-result' }>

function normalizeStoredParts(parts: StoredPart[]): AgentMessagePart[] {
  const out: AgentMessagePart[] = []
  const calls = new Map<string, number>()
  for (const part of parts) {
    if (part?.type === 'tool-result') {
      const index = calls.get(part.toolCallId)
      const call = index === undefined ? undefined : out[index]
      if (index !== undefined && call?.type === 'tool-call' && call.output === undefined) {
        out[index] = settledToolCall(call, part)
      }
      continue
    }
    if (part?.type === 'tool-call') {
      calls.set(part.toolCallId, out.length)
      if (Array.isArray(part.delegation?.parts)) {
        out.push({ ...part, delegation: { ...part.delegation, parts: normalizeStoredParts(part.delegation.parts) } })
        continue
      }
    }
    out.push(part)
  }
  return out
}

/** 每条消息独立配对。普通历史不复制工具输出，也不改写原始快照。 */
export function normalizeHistoryMessages(messages: AgentChatMessage[]): AgentChatMessage[] {
  return messages.map(message => {
    const parts: StoredPart[] = message?.parts
    if (!Array.isArray(parts) || !parts.some(p => p?.type === 'tool-result' || (p?.type === 'tool-call' && p.delegation))) return message
    return { ...message, parts: normalizeStoredParts(parts) }
  })
}


/**
 * ACP 工具内容（`toolCall.content`）跨多次 update 的合并口径。
 *
 * ACP 的 `tool_call_update` 只带变化字段，但真实 agent 并不都按「整份 content 替换」发：
 * CodeBuddy 在初始 `tool_call` 里给 `{ type: 'diff' }`，跑完的 `tool_call_update` 却只再推
 * 一份**结果文本** —— 直接后到覆盖，diff 就在工具完成的那一刻消失（文件改动汇总、卡片里
 * 的前后对比、路径跳转全都没了）。
 *
 * 这里把 diff 当作这次调用的「事实」保留：后到的新 diff 按路径覆盖旧的，没带 diff 的
 * update 只替换非 diff 内容（结果文本仍能显示，但不会把 diff 顶掉）。
 */
export function mergeAcpToolContent(
  previous: AcpToolCallContent[] | undefined,
  incoming: AcpToolCallContent[] | undefined,
): AcpToolCallContent[] | undefined {
  if (!incoming) return previous
  if (!previous?.length) return incoming
  const incomingDiffs = incoming.filter((item) => item.type === 'diff')
  if (incomingDiffs.length === 0) {
    const keptDiffs = previous.filter((item) => item.type === 'diff')
    return keptDiffs.length ? [...keptDiffs, ...incoming] : incoming
  }
  // 同一路径的新 diff 覆盖旧的；不在本次清单里的旧 diff 保留（一次调用可能报多个文件）
  const replaced = new Set(incomingDiffs.map((item) => item.path ?? ''))
  const keptDiffs = previous.filter(
    (item) => item.type === 'diff' && !replaced.has(item.path ?? ''),
  )
  return [...keptDiffs, ...incoming]
}

/**
 * 运行中插话把一轮助手回复切成多段时，**后继各段**的落盘 id。
 *
 * 以「那条插话 user 消息的 id」为键、而不是用序号，是刻意的：插话消息的 id 两端本来就
 * 共享 —— 服务端在 `POST /api/chat/steer` 里生成，客户端从响应体与随后的 `user-injected`
 * 事件里各拿到一次。用序号的话两端还得对「哪些边界产出了非空段」达成一致（服务端遇到
 * 空段会跳过不落盘），一次错位后面全错；用 id 作键则每段各算各的，天然对齐。
 *
 * ⚠️ **两端必须调同一个函数**（服务端落盘 = `chat-turn.ts` 的 persistAssistant，
 * 客户端建占位 = `conversation.ts` 的 `user-injected` 分支），否则插话轮次照样重挂载。
 */
export function assistantSliceId(
  baseId: string,
  steerMessageId: string,
): string {
  return `${baseId}-s@${steerMessageId}`;
}
