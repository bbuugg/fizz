/**
 * 终端 CLI agent 托管 hook 回调：`POST /api/agent-hooks/:terminalId`。
 *
 * 鉴权与事件应用都在 `handleAgentHookRequest` 里（与专用 hook 回调端口共用同一份实现，
 * 见 `apps/server/src/server/terminal/agent-hook-http.ts`）。路由在 app.ts 的
 * `isPublicPath` 中放行，不走用户 JWT。
 */
import { handleAgentHookRequest } from '@/lib/server/terminal/agent-hook-http'

type Context = { params: Promise<{ terminalId: string }> }

export async function POST(request: Request, { params }: Context) {
  const { terminalId } = await params
  return handleAgentHookRequest(terminalId, request)
}
