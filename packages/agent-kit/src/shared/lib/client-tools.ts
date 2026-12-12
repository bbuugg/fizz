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
  boundTerminalTabKey: string | null | undefined,
  signal?: AbortSignal
): Promise<void> {
  const callId = frame.clientToolCallId
  const name = frame.clientToolName
  if (!callId || !name) return
  try {
    if (!boundTerminalTabKey) throw new Error('本轮助手没有绑定可见终端')
    const result = await callTerminalTool(
      name,
      (frame.clientToolInput ?? {}) as Record<string, unknown>,
      boundTerminalTabKey,
      {
        ...(signal ? { signal } : {}),
        ...(frame.clientToolDeadline !== undefined ? { deadline: frame.clientToolDeadline } : {})
      }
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

/** 一轮一份：取消立即生效，重复帧不重放写入；HTTP 结束/停止时由 signal 撤掉所有等待。 */
export function createClientToolHandler(
  api: AgentApi,
  boundTerminalTabKey: string | null | undefined,
  signal: AbortSignal
): (frame: ChatStreamFrame) => Promise<void> {
  const calls = new Map<string, AbortController>()
  const seen = new Set<string>()
  return async (frame) => {
    const id = frame.clientToolCallId
    if (!id) return
    if (frame.type === 'client-tool-cancel') {
      seen.add(id)
      calls.get(id)?.abort()
      return
    }
    if (seen.has(id) || signal.aborted) return
    seen.add(id)
    const controller = new AbortController()
    calls.set(id, controller)
    const signals = [signal, controller.signal]
    if (frame.clientToolDeadline !== undefined) {
      signals.push(AbortSignal.timeout(Math.max(0, Math.ceil(frame.clientToolDeadline - Date.now()))))
    }
    try {
      await handleClientToolCall(frame, api, boundTerminalTabKey, AbortSignal.any(signals))
    } finally {
      calls.delete(id)
    }
  }
}
