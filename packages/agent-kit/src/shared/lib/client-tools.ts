/** Broker client-tool frames to the terminal that started the assistant request. */
import type { ChatStreamFrame, ClientToolSpec } from '@fizz/contracts/agent-api'
import type { AgentApi } from '@fizz/agent-client/api'
import { callTerminalTool, listTerminalToolSpecs } from '@fizz/agent-kit/shared/lib/terminal/terminal-mcp'

export function clientToolsFor(
  tabKey: string | null | undefined
): ClientToolSpec[] | undefined {
  if (!tabKey) return undefined
  const specs = listTerminalToolSpecs(tabKey)
  return specs.length ? specs : undefined
}

export async function handleClientToolCall(
  frame: ChatStreamFrame,
  api: AgentApi,
  boundTerminalTabKey: string | null | undefined
): Promise<void> {
  const callId = frame.clientToolCallId
  const name = frame.clientToolName
  if (!callId || !name) return
  try {
    if (!boundTerminalTabKey) throw new Error('本轮助手没有绑定可见终端')
    const result = await callTerminalTool(
      name,
      (frame.clientToolInput ?? {}) as Record<string, unknown>,
      boundTerminalTabKey
    )
    await api.resolveClientTool({ callId, ok: true, result })
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err)
    try {
      await api.resolveClientTool({ callId, ok: false, error })
    } catch (postErr) {
      console.warn('[client-tools] 回填失败：', postErr)
    }
  }
}
