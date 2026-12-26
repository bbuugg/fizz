/**
 * 以**后台任务**方式安装插件（插件库、Git 或上传文件清单），返回 `{ taskId }` 供前端弹窗
 * 轮询 `GET /api/background-tasks/:id` 查看步骤与日志、调 `POST /api/background-tasks/:id/cancel` 取消。
 *
 * 为什么要走后台任务而不是长请求：desktop 的 IPC 桥不透传 `AbortSignal` 也不支持流式响应，
 * 关掉弹窗 / 断连不能等同于用户点了「取消安装」（AGENTS.md 耗时任务硬约束）。
 * 取消与日志全部由 `background-tasks.ts` 负责；`run` 结束前会等撤回清理做完才返回。
 */
import { startBackgroundTask } from '@/lib/server/background-tasks'
import { parseJsonBody } from '@/app/api/_lib/auth'
import { runPluginInstall, type PluginInstallTaskInput } from '@/lib/server/plugin-installer'

export async function POST(request: Request): Promise<Response> {
  const body = await parseJsonBody<{
    taskId?: string
    replaceId?: string
    source?: PluginInstallTaskInput['source']
    url?: string
    pluginId?: string
    files?: Array<{ path?: string; content?: string }>
  }>(request)

  let input: PluginInstallTaskInput
  let label: string
  if (body?.source === 'catalog' && typeof body.pluginId === 'string' && body.pluginId.trim()) {
    input = { source: 'catalog', pluginId: body.pluginId.trim() }
    label = input.pluginId
  } else if (body?.source === 'git' && typeof body.url === 'string' && body.url.trim()) {
    input = { source: 'git', url: body.url.trim() }
    label = 'Git 仓库'
  } else if (body?.source === 'upload' && Array.isArray(body.files) && body.files.length > 0) {
    input = { source: 'upload', files: body.files }
    label = '本地插件包'
  } else {
    return Response.json({ error: '安装参数不合法' }, { status: 400 })
  }

  const task = startBackgroundTask({
    id: typeof body.taskId === 'string' ? body.taskId.trim() || undefined : undefined,
    kind: 'plugin-install',
    title: `安装插件 ${label}`,
    detail: label,
    run: (signal, log, _report, commit) => runPluginInstall(input, {
      signal, log, commit, replaceId: typeof body.replaceId === 'string' ? body.replaceId : undefined
    })
  })
  return Response.json({ taskId: task.id }, { status: 202 })
}
