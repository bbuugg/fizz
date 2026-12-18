/**
 * 会话证据的**宿主侧**工具：把原始消息摊平成「可按 id 找回来」的条目。
 *
 * 检索、分页和工具 schema 由 @fizz/mcp/history 统一提供。这里负责从消息抽取证据 ——
 * `AgentChatMessage` 的形状、工具结果挂在哪，只有这里说了算。
 */
import type { AgentChatMessage, HistoryEvidence } from '@fizz/contracts/types'
export type { HistoryEvidence }

/** 只供检查点输入使用，不改写原始工具历史；优先保留命令/测试证据和中间错误。 */
export function summarizeToolEvidence(toolName: string, text: string, budget = 2000): string {
  if (text.length <= budget) return text
  if (budget < 200) return text.slice(0, budget)
  const diagnosticTool = /^(run_command|terminal|exec|run|test|web_fetch)/i.test(toolName)
  const diagnosticBudget = diagnosticTool ? Math.floor(budget * 0.35) : 0
  let diagnostics = ''
  if (diagnosticBudget) {
    // 迭代行而非 split：超大日志不额外分配整份行数组。
    const patterns = [
      /\b(error|failed|failure|exception|exit code|timed out)\b|TS\d{4}|失败|错误/i,
      /\b(passed|tests?)\b|通过/i
    ]
    for (const pattern of patterns) {
      const lines = /[^\r\n]+/g
      let match: RegExpExecArray | null
      while ((match = lines.exec(text)) && diagnostics.length < diagnosticBudget) {
        if (pattern.test(match[0])) {
          const remaining = diagnosticBudget - diagnostics.length - 1
          if (remaining <= 0) break
          diagnostics += `${match[0].slice(0, Math.min(300, remaining))}\n`
        }
      }
    }
  }
  const marker = '\n[... omitted; retrieve original evidence by toolCallId ...]\n'
  const labels = diagnostics ? '\n[diagnostic evidence]\n' : ''
  const remaining = Math.max(0, budget - marker.length - labels.length - diagnostics.length)
  const head = Math.floor(remaining * 0.4)
  return `${text.slice(0, head)}${marker}${labels}${diagnostics}${text.slice(-(remaining - head))}`
}

/** 交给外部 Agent 前先过滤，搜索和分页都基于同一份脱敏文本。 */
export function externalHistoryEvidence(history: readonly AgentChatMessage[]): HistoryEvidence[] {
  const redact = (text: string) => text
    .replace(/\bBearer\s+[^\s"'\\,]+/gi, 'Bearer [redacted]')
    .replace(/\b(?:[\w-]*[_-])?(?:api[_-]?key|token|password|secret|authorization|cookie|accessToken|refreshToken)["']?\s*[:=]\s*(?:"(?:\\.|[^"\\])*"|'[^']*'|[^\s,;}]+)/gi, '[redacted]')
    .replace(/\bsk-[a-z0-9_-]{12,}/gi, '[redacted]')
    .replace(/data:[^,\s]{0,100};base64,[a-z0-9+/=_-]+/gi, '[binary]')
  return historyEvidence(history, (key, value) => {
    if (value && typeof value === 'object' && 'type' in value &&
        ['image', 'audio', 'file', 'reasoning', 'thinking'].includes(String(value.type))) return '[omitted]'
    if (/^(?:headers|env|api[_-]?key|accessToken|refreshToken|password|token|secret|authorization|cookie|base64|reasoning|thinking)$/i.test(key)) return '[redacted]'
    return typeof value === 'string' ? redact(value) : value
  }).map(entry => entry.toolCallId ? entry : { ...entry, text: redact(entry.text) })
}

export function historyEvidence(history: readonly AgentChatMessage[], filter?: (key: string, value: unknown) => unknown): HistoryEvidence[] {
  const entries: HistoryEvidence[] = []
  const pending = new Map<string, { entry: HistoryEvidence; input: unknown }>()
  for (const message of history) for (const part of message.parts) {
    const meta = { messageId: message.id, role: message.role }
    if (part.type === 'text') entries.push({ ...meta, text: part.text })
    if (part.type !== 'tool-call' && part.type !== 'tool-result') continue
    const { toolCallId, toolName, output } = part
    if (/(?:history_(search|read)|read_handoff_history)$/i.test(toolName)) continue
    const pair = part.type === 'tool-result' ? pending.get(toolCallId) : undefined
    const input = part.type === 'tool-call' ? part.input : pair?.input
    const failed = part.isError || (output && typeof output === 'object' && 'exitCode' in output &&
      typeof output.exitCode === 'number' && output.exitCode !== 0)
    const entry = pair?.entry ?? { ...meta, toolCallId, toolName, text: '' }
    entry.status = failed ? 'error' : output === undefined ? 'pending' : 'success'
    entry.text = JSON.stringify({ toolName, input, output }, filter)
    if (!pair) entries.push(entry)
    if (part.type === 'tool-call' && output === undefined) pending.set(toolCallId, { entry, input })
    else pending.delete(toolCallId)
  }
  return entries
}
