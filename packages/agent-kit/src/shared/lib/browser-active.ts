/**
 * 服务端 `browser:active` 瞬时事件 → 待打开的会话 id（纯函数，有单测）。
 *
 * 外部 ACP Agent 调用 `fizz-browser` MCP 时，上报的工具名可能是外层包装
 * （如 CodeBuddy 的 `DeferExecuteTool`），真实工具名藏在入参里；前端不能只靠
 * SSE `tool-result` 的工具名判断该不该弹出浏览器面板。服务端在浏览器 MCP
 * 真正执行成功后广播 `browser:active`，这里只负责挑会话 id。
 */
import type { ServerEvent } from '@fizz/agent/event-types'

export function browserActiveConversationId(event: ServerEvent): string | undefined {
  return event.type === 'browser:active' ? event.conversationId : undefined
}
