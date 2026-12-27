/**
 * 导入插件数据包：POST /api/plugins/:id/transfer/apply
 * body `{ dataBase64, datasets: string[] }`
 *
 * 按数据集回报导入结果（added / updated / skipped / message / error）；单个数据集失败
 * 不影响其余数据集，也不让整次请求变成 5xx。
 */
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { applyPluginData } from '@/lib/server/plugin-transfer'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params
  const body = await parseJsonBody<{ dataBase64?: unknown; datasets?: unknown }>(request)
  if (!body) return jsonError(400, '请求体不是合法 JSON')
  try {
    return Response.json(await applyPluginData(id, body.dataBase64, body.datasets))
  } catch (err) {
    return jsonError(400, err instanceof Error ? err.message : String(err))
  }
}
