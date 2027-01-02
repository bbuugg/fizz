/** 跨 Agent 的有界交接。结构化历史优先；文本仅是明确标注的历史资料，不伪造工具调用。 */
import type { AgentChatMessage } from '@fizz/workspace/message-types'
import { buildHandoff } from './handoff-context'

/** 只对明确的「会话不存在 / 方法不支持」重建；busy、鉴权、断连等结果未知时拒绝猜测。 */
export function canRecreateSession(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const value = error as { code?: unknown; message?: unknown; cause?: unknown }
  if (value.cause) return canRecreateSession(value.cause)
  if (value.code === -32601) return true
  if (typeof value.message !== 'string') return false
  // 不使用 session.*expired / 裸 not supported：两者也会命中认证、模型和连接错误。
  return /\b(?:unknown|missing|expired) session\b/i.test(value.message) ||
    /\bsession(?:\s+["'][^"']+["'])?\s+(?:(?:is|was|has)\s+)?(?:not found|missing|unknown|expired)\b/i.test(value.message) ||
    /\bsession\/(?:load|resume)["']?\s*(?::\s*)?(?:is\s+)?(?:not supported|not found)\b/i.test(value.message) ||
    /^method not found\b/i.test(value.message.trim())
}

export function historySince(messages: AgentChatMessage[], coveredThrough?: string): AgentChatMessage[] {
  const index = coveredThrough ? messages.findIndex((m) => m.id === coveredThrough) : -1
  return messages.slice(index + 1)
}

export function renderHandoff(messages: AgentChatMessage[], budget = 48_000): string {
  return buildHandoff(messages, budget).text
}
