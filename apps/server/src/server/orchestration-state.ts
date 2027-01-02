/** 启动恢复与正常编排共用的纯状态转换，不依赖服务端单例。 */
import type { OrchestrationTask } from '@fizz/workspace/orchestration'
import type { CoreData } from '@fizz/workspace'

type WorkerData = Pick<CoreData, 'orchestrationTasks' | 'orchestrationDispatches'>

export function refreshTaskDependencies(data: WorkerData): void {
  const tasks = data.orchestrationTasks ?? []
  const byId = new Map(tasks.map(task => [task.id, task]))
  const downstream = new Map<string, OrchestrationTask[]>()
  const blocked: OrchestrationTask[] = []
  for (const task of tasks) {
    if (task.status !== 'pending' && task.status !== 'ready') continue
    const deps = task.dependsOn.map(id => byId.get(id))
    if (deps.some(dep => !dep || ['blocked', 'failed', 'cancelled'].includes(dep.status))) {
      task.status = 'blocked'
      blocked.push(task)
    } else {
      task.status = deps.every(dep => dep?.status === 'completed') ? 'ready' : 'pending'
      for (const id of task.dependsOn) {
        const children = downstream.get(id) ?? []
        children.push(task)
        downstream.set(id, children)
      }
    }
  }
  // 导入的任务不一定按依赖顺序排列，继续传播到所有下游。
  for (const task of blocked) {
    for (const child of downstream.get(task.id) ?? []) {
      if (child.status === 'blocked') continue
      child.status = 'blocked'
      blocked.push(child)
    }
  }
}

/** 仅冷启动调用。旧 PTY 无法恢复，不给历史会话发送唤醒通知。 */
export function recoverInterruptedWorkers(data: WorkerData): void {
  const now = Date.now()
  const tasks = new Map(data.orchestrationTasks?.map(task => [task.id, task]))
  for (const d of data.orchestrationDispatches ?? []) {
    if (d.detachedAt === undefined && d.processEndedAt === undefined) {
      if (d.origin === 'adopted') d.detachedAt = now
      else d.processEndedAt = now
    }
    if (d.status !== 'running') continue
    d.status = 'failed'
    d.endedAt = now
    d.error = '服务重启，Worker 连接已中断'
    delete d.awaitingInstruction
    const task = tasks.get(d.taskId)
    if (task?.status === 'dispatched') {
      task.status = 'failed'
      task.updatedAt = now
      task.error = d.error
    }
  }
  refreshTaskDependencies(data)
}
