import { pluginBreaker } from '@fizz/plugin/loader'
import { parseJsonBody, jsonError } from '@/app/api/_lib/auth'
import { discoverServerPlugins } from '@/lib/server/plugin-roots'
import { clearPluginDiagnostics, readPluginDiagnostics } from '../../../server/plugin-diagnostics'

/** 只读已收集的快照，不因打开诊断面板而启动或重启插件。 */
export async function POST(request: Request) {
  const body = await parseJsonBody<{ pluginId?: string; action?: string }>(request)
  const id = body?.pluginId
  if (typeof id !== 'string' || !id || (body?.action !== 'read' && body?.action !== 'clear')) {
    return jsonError(400, '日志参数不合法')
  }
  if (!(await discoverServerPlugins()).some(plugin => plugin.id === id)) return jsonError(404, '插件不存在')
  if (body.action === 'clear') clearPluginDiagnostics(id)
  const retryAt = pluginBreaker.status().find(item => item.id === id && item.retryAt > Date.now())?.retryAt
  return Response.json({ ...readPluginDiagnostics(id), retryAt }, { headers: { 'Cache-Control': 'no-store' } })
}
