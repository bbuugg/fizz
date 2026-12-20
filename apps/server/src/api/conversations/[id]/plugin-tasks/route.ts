/** 插件任务只读视图与生命周期控制；策略启动仍由插件 RPC 提供。 */
import { controlPluginTask, listPluginTasks } from '@/lib/server/plugin-tasks'
import { jsonError, parseJsonBody } from '@/app/api/_lib/auth'

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try { return Response.json(listPluginTasks((await params).id)) }
  catch (error) { return jsonError(404, error instanceof Error ? error.message : String(error)) }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const input = await parseJsonBody<{ id: string; action: 'pause' | 'resume' | 'stop'; authorized?: boolean }>(request)
  if (!input || typeof input.id !== 'string' || !['pause', 'resume', 'stop'].includes(input.action)) return jsonError(400, '任务操作非法')
  try { return Response.json(await controlPluginTask((await params).id, input.id, input.action, input.authorized)) }
  catch (error) { return jsonError(400, error instanceof Error ? error.message : String(error)) }
}
