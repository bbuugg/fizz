/** 只接受已登记的本机工作区 ID；规则被删除不影响按工作区访问历史。 */
import { domain } from './state'
import { appLog, TriggerRunError } from '@fizz/workspace'

export function triggerRunWorkspace(id: string): string {
  const workspace = domain.getWorkspace(id)
  if (!workspace || workspace.removedAt) throw new TriggerRunError(404, '工作区不存在')
  if (!workspace.path || workspace.remote || workspace.container) throw new TriggerRunError(400, '命令 / 脚本历史只支持本机工作区')
  return workspace.path
}

export function triggerRunResponseError(err: unknown): Response {
  if (err instanceof TriggerRunError) return Response.json({ error: err.message }, { status: err.status })
  if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return Response.json({ error: '运行记录或工作区目录不存在' }, { status: 404 })
  appLog.error('task', '读取或清理定时任务历史失败', err instanceof Error ? err.message : String(err))
  return Response.json({ error: '读取或清理运行历史失败，请检查工作区目录和磁盘权限' }, { status: 500 })
}
