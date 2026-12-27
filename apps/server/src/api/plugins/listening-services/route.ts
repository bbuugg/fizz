/**
 * 插件监听中的服务列表：GET /api/plugins/listening-services。
 *
 * 数据来自底层 `net.Server.prototype.listen` 真值观测（进程内插件）+ 子进程 runner 上报聚合，
 * 不依赖插件主动注册或实现约定 RPC；不在 `isPublicPath` 白名单内，走宿主默认鉴权。
 */
import type { PluginListeningServicesResponse } from '@fizz/contracts/agent-api'
import { listPluginListeningServices } from '@fizz/plugin/listen-registry'

export async function GET(): Promise<Response> {
  const body: PluginListeningServicesResponse = { services: listPluginListeningServices() }
  return Response.json(body, { headers: { 'cache-control': 'no-store' } })
}
