/** 插件长任务真源：不持有 runner。进程重启一律暂停，不重放可能有副作用的工具。 */
import type { PluginConversationTask } from '@fizz/contracts'
import type { JsonStore } from './store'

export function recoverPluginTasks(tasks: PluginConversationTask[]): PluginConversationTask[] {
  return tasks.filter(task => task && typeof task.id === 'string' && typeof task.conversationId === 'string')
    .map(task => task.status === 'running'
      ? { ...task, status: 'paused', reason: '服务已重启，请检查现场后恢复 / Service restarted; inspect before resuming' }
      : task)
}

export class PluginTaskDomain {
  constructor(private readonly store: JsonStore) {}

  list(conversationId: string): PluginConversationTask[] {
    return structuredClone((this.store.snapshot().pluginTasks ?? []).filter(task => task.conversationId === conversationId))
  }

  get(id: string): PluginConversationTask | undefined {
    const task = this.store.snapshot().pluginTasks?.find(task => task.id === id)
    return task ? structuredClone(task) : undefined
  }

  latest(pluginId: string, conversationId: string): PluginConversationTask | null {
    const tasks = this.store.snapshot().pluginTasks ?? []
    const task = tasks.filter(task => task.pluginId === pluginId && task.conversationId === conversationId).at(-1)
    return task ? structuredClone(task) : null
  }

  async save(task: PluginConversationTask): Promise<void> {
    this.store.mutate(data => {
      const tasks = data.pluginTasks ??= []
      const index = tasks.findIndex(item => item.id === task.id)
      if (index < 0) tasks.push(structuredClone(task))
      else tasks[index] = structuredClone(task)
    })
    await this.store.flushCore()
  }
}
