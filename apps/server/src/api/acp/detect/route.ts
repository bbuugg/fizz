/**
 * 扫 PATH 上已装的 ACP agent（只读探测，给设置页「一键添加」用）。
 * GET /api/acp/detect
 */
import { detectAcpAgents } from '@/lib/server/acp-detect'

export async function GET() {
  return Response.json(await detectAcpAgents())
}
