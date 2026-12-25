/** 插件活动后台任务：只读列表 + 停止兜底（插件停用/卸载后仍能取消正在跑的宿主后台任务）。 */
import { cancelActivePluginTask, listActivePluginTasks } from '@/lib/server/plugin-tasks'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    return Response.json(listActivePluginTasks((await params).id))
  } catch (error) {
    return jsonError(404, error instanceof Error ? error.message : String(error))
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const input = await parseJsonBody<{ id: string }>(request)
  if (!input || typeof input.id !== 'string') return jsonError(400, '任务操作非法')
  try {
    const conversationId = (await params).id
    await cancelActivePluginTask(conversationId, input.id)
    return Response.json({ ok: true })
  } catch (error) {
    return jsonError(400, error instanceof Error ? error.message : String(error))
  }
}
