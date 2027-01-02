/** 在线插件目录（fizz-plugins 组织）；`?refresh=1` 强制重新拉取，失败返回错误由前端保留旧列表。 */
import { jsonError } from '@/app/api/_lib/auth'
import { listOnlinePluginCatalog } from '../../../server/plugin-registry'
import { getGithubAccessToken } from '../../../server/github-oauth'

export async function GET(request: Request): Promise<Response> {
  try {
    const refresh = new URL(request.url).searchParams.get('refresh') === '1'
    return Response.json({
      plugins: await listOnlinePluginCatalog({ refresh, githubToken: getGithubAccessToken() })
    })
  } catch (err) {
    return jsonError(502, err instanceof Error ? err.message : String(err))
  }
}
