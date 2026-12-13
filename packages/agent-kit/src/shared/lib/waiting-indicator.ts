/**
 * 流式末条消息底部的状态判据与正文停更计时，调用处见 `chat-surface` 的 `StreamingStatusNotice`。
 */
import type { AgentMessagePart } from '@fizz/contracts/types'
import { isBlankPart, toolState } from '@fizz/agent-kit/shared/lib/parts'

/**
 * `status`：显示真状态行（正在思考… / 第 N 次重试 / 正在重连）；
 * `placeholder`：没什么可报，但**仍然占住那一行高度**（`ThinkingRow placeholder`）。
 */
export type WaitingIndicatorSlot = 'status' | 'placeholder'

function lastVisiblePart(parts: AgentMessagePart[]): AgentMessagePart | undefined {
  let index = parts.length - 1
  while (index >= 0 && isBlankPart(parts[index])) index--
  return parts[index]
}

/** 流里没有正文结束事件。只为正文启动一次性计时，新帧到达或本轮结束时由 effect 清理。 */
export function scheduleTextPause(
  parts: AgentMessagePart[],
  onPause: (snapshot: AgentMessagePart[]) => void
): (() => void) | undefined {
  if (lastVisiblePart(parts)?.type !== 'text') return
  const timer = setTimeout(() => onPause(parts), 1000)
  return () => clearTimeout(timer)
}

/**
 * 整轮还在跑，但**最后一段已经落地**、正在等模型下一步输出 —— 这时要在消息底部把最初那个
 * 「正在思考…」补回来，否则界面看着像已经结束了（用户要求：「思考结束了、工具调用结束了，
 * 下方应该显示刚开始那个思考中的效果，直到有其他消息或者停止」）。
 *
 * 判据只看**最后一段可见内容自己有没有「正在进行」的观感**，有就不补：
 * - 空白正文：与 `MessageParts` 同口径跳过；工具后偶发的空格 / 零宽字符不是正文在流；
 * - `text`：持续出字时只占位，同一份内容停留满一秒才补状态行；
 * - `reasoning`：思考条的触发器在 streaming 时自己闪着「正在思考…」（`ShimmerLabel`）；
 * - `compaction-summary` 还没收尾：摘要块自己闪着「正在压缩上下文…」。它下面再转一行
 *   「正在思考…」等于同时说两件事，而且说的还不是真的（这时跑的是摘要请求，不是模型在思考）；
 * - `tool-call` **还没出结果**：卡片上是 Running 徽章 —— 出了结果（`hasOutput`）才算落地；
 * - 孤儿 `tool-result`：落地。
 *
 * 这个判据顺带把「在等用户」的情况排掉了：`ask` 和「等审批」的工具都还没有
 * output，所以不会在那种时刻冒出「正在思考…」误导人。
 */
export function isWaitingNextStep(parts: AgentMessagePart[], textPaused = false): boolean {
  const last = lastVisiblePart(parts)
  // 还没有可见内容（含只收到空格 / 零宽字符）：仍在等模型，不能把初始状态行藏掉。
  if (!last) return true
  if (last.type === 'text') return textPaused
  if (last.type === 'reasoning') return false
  // 摘要收尾（after 落定）= 这一块落地了，之后才是真的在等模型下一步
  if (last.type === 'compaction-summary') return last.after !== undefined
  if (last.type === 'tool-call') return toolState(last).hasOutput
  return true
}

/** applyEvent 收到增量会换一份数组，即使思考追加在正文前，旧计时也会在本次渲染立即失效。 */
export function waitingIndicatorSlot(
  parts: AgentMessagePart[],
  pausedSnapshot: AgentMessagePart[] | null = null
): WaitingIndicatorSlot {
  return isWaitingNextStep(parts, parts === pausedSnapshot) ? 'status' : 'placeholder'
}
