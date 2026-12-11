/**
 * 工具调用是否**真的执行成功了**（消息下方「本轮改动」汇总卡的准入判定）。
 *
 * ⚠️ **工具结果回填在 tool-call 上**（`parts.ts` 的 `applyEvent`：结果到了就把 `output` /
 * `isError` 合并进同 id 的 `tool-call` part，不单独留一条 `tool-result`）—— 所以成功与否
 * 要看 **tool-call 自己的 `output`**，别去找独立的 `tool-result`（落盘历史里没有）。
 *
 * 只认成功：`guardWrite` 的拒绝（只读模式 / 用户点拒绝）也是一条正常返回的文本结果
 * （不是 error），不判一下会把「没写成的文件」也列进改动里。成功结果一律以
 * `Created file` / `Updated file` / `The file … has been updated` 开头，旧历史里则是
 * 「已写入 / 已应用」（见 `packages/tools` 的 write / edit）。
 */
import type { AgentMessagePart } from '@fizz/contracts/types'

/** 工具调用 part 运行时携带的字段（合同类型没声明结果回填字段，与 `parts.ts` 同口径收窄） */
type ToolCallPart = Extract<AgentMessagePart, { type: 'tool-call' }> & {
  output?: unknown
  isError?: boolean
}

/**
 * 剥开工具结果的包装。结果在不同位置形状不同（回填在 tool-call 上的可能是字符串、
 * 也可能是 `{output: …}`），逐层剥到最里层 —— 与 `lib/tool-actions.ts` 的
 * `extractTargets` 同一套口径，别再写第二套。
 */
function unwrapToolOutput(output: unknown): unknown {
  let candidate = output
  if (
    candidate &&
    typeof candidate === 'object' &&
    'output' in (candidate as Record<string, unknown>)
  ) {
    candidate = (candidate as Record<string, unknown>).output
  }
  if (typeof candidate === 'string') {
    try {
      return JSON.parse(candidate)
    } catch {
      return candidate
    }
  }
  return candidate
}

export function toolCallSucceeded(part: AgentMessagePart): boolean {
  if (part.type !== 'tool-call') return false
  const call = part as ToolCallPart
  if (call.isError) return false
  const output = unwrapToolOutput(call.output)
  if (typeof output !== 'string') return false
  return (
    /^已(写入|应用)/.test(output) ||
    /<content>\n(Created file|Updated file)\n<\/content>/.test(output) ||
    /^The file .+ has been updated/.test(output)
  )
}
