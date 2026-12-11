/**
 * 会话证据的**宿主侧**工具：把原始消息摊平成「可按 id 找回来」的条目。
 *
 * 检索 / 分页 / 工具 schema 都在内置插件 `plugins/conversation-history` 里（它通过
 * `ctx.conversation` 拿到这里的产物）；这里是引擎唯一需要那份知识的地方 ——
 * `AgentChatMessage` 的形状、工具结果挂在哪，只有这里说了算。
 */
import type { AgentChatMessage } from '@fizz/contracts/types'

export interface HistoryEvidence {
  messageId: string
  toolCallId?: string
  text: string
}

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

export function historyEvidence(history: readonly AgentChatMessage[]): HistoryEvidence[] {
  return history.flatMap((message) => message.parts.flatMap((part): HistoryEvidence[] => {
    if (part.type === 'text') return [{ messageId: message.id, text: part.text }]
    if (part.type === 'tool-result') return [{ messageId: message.id, toolCallId: part.toolCallId,
      text: JSON.stringify({ toolName: part.toolName, output: part.output }) }]
    if (part.type !== 'tool-call') return []
    return [{ messageId: message.id, toolCallId: part.toolCallId,
      text: JSON.stringify({ toolName: part.toolName, input: part.input, output: part.output }) }]
  }))
}
