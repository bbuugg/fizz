/**
 * ACP 外部 agent 的历史正文归一化。
 *
 * 引用（行内链接 `./fizz-quote?…` / 旧版指针行）只服务渲染端：批注藏在地址的 `c` 参数里，
 * 原样发给外部 agent 时模型只看到链接 label（原文），会把批注整段忽略。
 * 与内置会话（`model-messages.ts`）同一口径，发出去前还原成 `> 原文` + `批注：…`。
 *
 * 不能放进 `packages/acp`：ACP 层不能反向依赖 contracts（见 `scripts/check-boundaries.mjs`），
 * 所以由调用方在构造 `runAcpAgent` 的历史时归一化。
 */
import { quotesToPlainText } from '@fizz/agent/quote-pointer'
import type { AgentChatMessage } from '@fizz/workspace/message-types'

export function acpHistory(messages: AgentChatMessage[]): AgentChatMessage[] {
  return messages.map((message) => {
    if (message.role !== 'user') return message
    return {
      ...message,
      parts: message.parts.map((part) =>
        part.type === 'text' ? { ...part, text: quotesToPlainText(part.text) } : part
      )
    }
  })
}
