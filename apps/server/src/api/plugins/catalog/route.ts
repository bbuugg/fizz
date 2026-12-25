/** 只读插件库及安装状态。安装统一走 POST /api/plugins/install-task。 */
import { jsonError } from '@/app/api/_lib/auth'
import { listPluginCatalog } from '../../../server/plugin-catalog'

export async function GET(): Promise<Response> {
  try {
    return Response.json({ plugins: await listPluginCatalog() })
  } catch (err) {
    return jsonError(500, err instanceof Error ? err.message : String(err))
  }
}
