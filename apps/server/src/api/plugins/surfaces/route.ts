/**
 * 插件界面清单：GET /api/plugins/surfaces
 *
 * 插件界面只有前端半一条路：清单来自各插件 `plugin.json` 的 `client.surfaces`，
 * 前端据此渲染「插件」侧栏列表并在主区域开标签页，bundle 由 `GET /api/plugins/client` 取。
 *
 * 不缓存：清单本来就该是**当下**的（插件启停 / 安装卸载 / 改清单后立即反映）。
 */
import type { PluginSurfacesResult } from '@fizz/contracts/agent-api'
import { listPluginSurfaces } from '@/lib/server/plugin-ui'

export async function GET(): Promise<Response> {
  const { surfaces, fileOpeners, commands, palette, errors, enabledPluginIds, pluginClients } =
    await listPluginSurfaces()
  const body: PluginSurfacesResult = { surfaces, fileOpeners, commands, palette, enabledPluginIds, pluginClients }
  if (errors.length) {
    for (const err of errors) console.warn('[server] 插件界面清单：', err)
  }
  return Response.json(body)
}
