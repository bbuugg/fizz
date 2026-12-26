/** 手动重启只针对仍启用的插件。提交后必须完成回收，不以断连作为取消。 */
import { parseJsonBody, jsonError } from '@/app/api/_lib/auth'
import { startBackgroundTask } from '@/lib/server/background-tasks'
import { beginPluginEdit, editingPlugin } from '@/lib/server/plugin-lifecycle'
import { discoverServerPlugins } from '@/lib/server/plugin-roots'
import { getPluginRuntime, invalidatePluginRuntime } from '@/lib/server/plugin-runtime'

export async function POST(request: Request) {
  const body = await parseJsonBody<{ pluginId?: string; taskId?: string }>(request)
  if (typeof body?.pluginId !== 'string' || typeof body.taskId !== 'string' || !/^[a-zA-Z0-9-]{8,80}$/.test(body.taskId)) return jsonError(400, '重启参数不合法')
  const id = body.pluginId
  const descriptor = (await discoverServerPlugins({ refresh: true })).find(item => item.id === id && item.enabled)
  if (!descriptor) return jsonError(404, '插件不存在或已停用')
  if (editingPlugin(id)) return jsonError(409, '插件正在变更')
  const task = startBackgroundTask({
    id: body.taskId, kind: 'plugin-restart', title: `重启插件 ${id}`,
    async run(signal, log, _report, commit) {
      signal.throwIfAborted()
      const edit = beginPluginEdit(id)
      try {
        const current = (await discoverServerPlugins({ refresh: true })).find(item => item.id === id && item.enabled)
        if (!current) throw new Error('插件不存在或已停用')
        signal.throwIfAborted()
        commit()
        log(`停止插件 ${id}，回收任务和连接`)
        await invalidatePluginRuntime(id, { restart: false })
        log(`重新挂载 ${id}`)
        edit.allowMount()
        await getPluginRuntime(current)
        log('插件已就绪')
      } finally { edit.release() }
    }
  })
  return Response.json({ taskId: task.id }, { status: 202 })
}
