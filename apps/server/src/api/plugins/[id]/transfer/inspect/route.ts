/**
 * 预览插件数据包：POST /api/plugins/:id/transfer/inspect  body `{ dataBase64, fileName? }`
 *
 * 只解析信封和插件归属，不执行插件代码、不回传数据集内容；先让用户确认再 apply。
 */
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { inspectPluginData } from '@/lib/server/plugin-transfer'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params
  const body = await parseJsonBody<{ dataBase64?: unknown }>(request)
  if (!body) return jsonError(400, '请求体不是合法 JSON')
  try {
    return Response.json(await inspectPluginData(id, body.dataBase64))
  } catch (err) {
    return jsonError(400, err instanceof Error ? err.message : String(err))
  }
}
