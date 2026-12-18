/**
 * CLI agent 目录与探测：`GET /api/terminal/agents`。
 * 返回已识别的终端型 agent（含本机 PATH 探测结果），供终端面板「运行 CLI Agent」入口使用。
 */
import { listCliAgents } from '@/lib/server/terminal/agent-catalog'

export async function GET() {
  return Response.json(await listCliAgents(), {
    headers: { 'Cache-Control': 'no-store' }
  })
}
