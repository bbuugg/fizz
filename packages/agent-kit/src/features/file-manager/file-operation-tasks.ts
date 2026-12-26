/**
 * 状态栏统一轮询的文件任务收尾。无需文件管理面板存活，也不依赖提交时的组件闭包。
 * 失败/取消可能已完成部分文件，同样刷新；首次读到已结束的快任务也不能漏掉。
 */
import type { BackgroundTaskView } from '@fizz/contracts/agent-api'
import { directoryChanged } from '../../shared/lib/file-transfer/jobs'

const finished = new Set<string>()
export function syncFileOperationTasks(tasks: BackgroundTaskView[]): void {
  const ids = new Set(tasks.filter(task => task.kind === 'file-operation').map(task => task.id))
  for (const id of finished) if (!ids.has(id)) finished.delete(id)
  let changed = false
  for (const task of tasks) {
    if (task.kind !== 'file-operation' || task.status === 'running' || finished.has(task.id)) continue
    finished.add(task.id)
    changed = true
  }
  // 文件动作可能涉及多个源/目标目录以及回收站，统一通知当前打开的本地视图。
  if (changed) directoryChanged('*')
}
