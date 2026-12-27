/**
 * 导出插件选中的数据集：POST /api/plugins/:id/transfer/export  body `{ datasets: string[] }`
 *
 * 返回单文件 JSON（base64）；文件只含当前插件的声明数据集，不与全局迁移包混用。
 * 插件停用 / 安全模式 / 数据集未注册 / 体积超限都由 `plugin-transfer.ts` 拒绝。
 */
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'
import { exportPluginData } from '@/lib/server/plugin-transfer'

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
): Promise<Response> {
  const { id } = await params
  const body = await parseJsonBody<{ datasets?: unknown }>(request)
  if (!body) return jsonError(400, '请求体不是合法 JSON')
  try {
    return Response.json(await exportPluginData(id, body.datasets))
  } catch (err) {
    return jsonError(400, err instanceof Error ? err.message : String(err))
  }
}
