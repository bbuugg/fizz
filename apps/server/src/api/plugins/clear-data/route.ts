/** 清理只能由显式后台任务触发；断连不视为取消，破坏性阶段提交后不可中断。 */
import { parsePluginDataCategories } from '@fizz/plugin/plugin-data'
import { parseJsonBody, jsonError } from '@/app/api/_lib/auth'
import { startBackgroundTask } from '@/lib/server/background-tasks'
import { editingPlugin } from '@/lib/server/plugin-lifecycle'
import { discoverServerPlugins } from '@/lib/server/plugin-roots'
import { clearPluginData } from '@/lib/server/plugin-data'

export async function POST(request: Request): Promise<Response> {
  const body = await parseJsonBody<{ pluginId?: unknown; taskId?: unknown; categories?: unknown }>(request)
  if (typeof body?.pluginId !== 'string' || !body.pluginId.trim() ||
    typeof body.taskId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(body.taskId)) return jsonError(400, '清理参数不合法')
  let categories: ReturnType<typeof parsePluginDataCategories>
  try { categories = parsePluginDataCategories(body.categories) }
  catch { return jsonError(400, '请选择有效的数据清理类别') }
  const pluginId = body.pluginId.trim()
  if (editingPlugin(pluginId)) return jsonError(409, '插件正在变更')
  if (!(await discoverServerPlugins({ refresh: true })).some(item => item.id === pluginId)) return jsonError(404, '插件不存在或已卸载')
  const task = startBackgroundTask({
    id: body.taskId, kind: 'plugin-clear-data', title: '清除插件数据',
    run: (signal, log, _report, commit) => clearPluginData(pluginId, categories, { signal, log, commit }),
  })
  return Response.json({ taskId: task.id }, { status: 202 })
}
