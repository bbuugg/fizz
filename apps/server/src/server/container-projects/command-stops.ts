import type { AgentStreamEvent } from '@fizz/contracts/types'

/**
 * 同步维护宿主的单任务停止表。
 *
 * 派活工具的 `tool-result` 只代表句柄已返回，子智能体此时还在后台执行；它的停止入口要等
 * `subagent-end` 才能移除。命令 / web_fetch 则仍在普通 `tool-result` 到达时清理。
 */
export function trackContainerCommandStop(
  event: AgentStreamEvent,
  commandStops: Map<string, () => void>,
  stopInContainer: (toolCallId: string) => void
): void {
  if (
    event.type === 'tool-call' &&
    (event.toolName === 'run_command' || event.toolName === 'web_fetch' || event.toolName.startsWith('agent-'))
  ) {
    const toolCallId = event.toolCallId
    commandStops.set(toolCallId, () => {
      commandStops.delete(toolCallId)
      stopInContainer(toolCallId)
    })
    return
  }
  if (event.type === 'subagent-end') {
    commandStops.delete(event.toolCallId)
    return
  }
  if (event.type === 'tool-result' && !event.toolName.startsWith('agent-')) {
    commandStops.delete(event.toolCallId)
  }
}
