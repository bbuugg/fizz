/**
 * 终端 CLI agent 托管 hook 的 HTTP 处理（与具体监听器无关）。
 *
 * 两处入口共用这一份实现：
 * - 主 Hono 应用的 `POST /api/agent-hooks/:terminalId` 路由（独立部署 / 兼容旧 URL）；
 * - `hook-server.ts` 起的专用回环回调端口（桌面端与独立服务端启动时都会起）。
 *
 * 不走用户 JWT（hook 是终端里的 CLI 子进程发起的），改用 PTY 启动时注入的
 * `FIZZ_AGENT_HOOK_TOKEN`（请求头 `x-fizz-hook-token` 或 `?token=`）做逐终端鉴权。
 * 每条回调都记进应用日志（`terminal` 命名空间），排查「为什么状态没变」时能直接看到
 * 收到了什么、落成了什么状态。
 */
import type { AgentHookEventInput } from '@fizz/workspace/terminal-agent'
import { appLog } from '@fizz/workspace'
import { applyTerminalHookEvent, verifyTerminalHookToken } from './agent-status'

/** 日志里的长文本截断：hook 的 message / prompt 可能很长，日志面板一行展示不下 */
function clip(value: string | undefined, max = 500): string | undefined {
  if (!value) return undefined
  return value.length > max ? `${value.slice(0, max)}…（共 ${value.length} 字）` : value
}

/** 把 hook 事件体整理成日志 detail（去掉空字段、截断长文本） */
function describeHookInput(input: AgentHookEventInput): string {
  const summary: Record<string, unknown> = { event: input.event }
  if (input.agentId) summary.agentId = input.agentId
  if (input.agentName) summary.agentName = input.agentName
  if (input.tool) summary.tool = input.tool
  if (input.model) summary.model = input.model
  if (input.sessionId) summary.sessionId = input.sessionId
  if (input.exitCode !== undefined) summary.exitCode = input.exitCode
  const message = clip(input.message)
  if (message) summary.message = message
  const prompt = clip(input.prompt)
  if (prompt) summary.prompt = prompt
  return JSON.stringify(summary, null, 2)
}

export async function handleAgentHookRequest(
  terminalId: string,
  request: Request
): Promise<Response> {
  const token =
    request.headers.get('x-fizz-hook-token') ??
    new URL(request.url).searchParams.get('token') ??
    undefined
  if (!verifyTerminalHookToken(terminalId, token ?? undefined)) {
    appLog.warn('terminal', `agent hook 鉴权失败（token 不匹配）：${terminalId}`, `请求：${request.url}`)
    return Response.json({ error: '无效的终端 hook token' }, { status: 401 })
  }
  let input: AgentHookEventInput | null = null
  try {
    input = (await request.json()) as AgentHookEventInput
  } catch {
    input = null
  }
  if (!input || typeof input.event !== 'string') {
    appLog.warn('terminal', `agent hook 请求体无效（缺少 event）：${terminalId}`)
    return Response.json({ error: '缺少 event' }, { status: 400 })
  }
  const status = applyTerminalHookEvent(terminalId, input)
  appLog.info(
    'terminal',
    `agent hook：${status?.agentName ?? input.agentId ?? 'CLI Agent'} · ${input.event} → ${status?.state ?? '?'}（${terminalId}）`,
    `终端：${terminalId}\n${describeHookInput(input)}${status?.message ? `\n状态文案：${clip(status.message)}` : ''}`
  )
  return Response.json({ ok: true, status })
}
