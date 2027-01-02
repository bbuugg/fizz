/**
 * 通用插件后台任务端口（`ctx.tasks`）的宿主实现。
 *
 * 后台登记与隔离由本模块负责；持久化调度由 createManagedTasks 组合此登记表与续轮服务。
 */
import { withPluginCallContext, type PluginDescriptor, type PluginTasksService } from '@fizz/plugin'
import type { ActivePluginTask } from '@fizz/plugin/plugin-task'
import { domain } from './state'
import { getBackgroundTask, startBackgroundTask } from './background-tasks'

interface ActivePluginTaskEntry extends Omit<ActivePluginTask, 'conversationId'> {
  conversationId?: string
  cancel: () => Promise<unknown>
}

const active = new Map<string, ActivePluginTaskEntry>()

/** 插件启动一个后台任务；立即返回，不等任务结束 */
export function createPluginTasksService(descriptor: Pick<PluginDescriptor, 'id'>): Omit<PluginTasksService, 'define'> {
  return {
    async start(input) {
      if (!/^[a-zA-Z0-9-]{8,80}$/.test(input.id)) throw new Error('任务 id 非法')
      if (active.has(input.id) || getBackgroundTask(input.id)?.view().status === 'running') {
        throw new Error('任务仍在运行 / Task is still running')
      }
      const conversation = input.conversationId === undefined ? undefined : domain.getConversation(input.conversationId)
      if (input.conversationId !== undefined && !conversation) throw new Error('会话不存在 / Conversation not found')
      if (input.conversationId !== undefined && [...active.values()].some(entry => entry.conversationId === input.conversationId)) {
        throw new Error('当前会话已有运行中的插件任务')
      }
      const workspace = conversation ? domain.getWorkspace(conversation.workspaceId) : undefined
      const callContext = {
        language: domain.getLanguage() === 'en' ? ('en' as const) : ('zh' as const),
        ...(workspace
          ? {
              workspace: {
                path: workspace.path ?? '',
                ...(workspace.name ? { name: workspace.name } : {}),
                ...(workspace.remote ? { remote: true } : {})
              }
            }
          : {})
      }
      const startedAt = Date.now()
      const handle = startBackgroundTask({
        id: input.id,
        ...(input.conversationId === undefined ? {} : { sessionId: input.conversationId }),
        kind: input.kind || 'plugin-task',
        title: input.title,
        run: async (signal, log) => {
          try {
            await withPluginCallContext(callContext, () =>
              input.run({
                signal,
                log: (message) => log(message)
              })
            )
          } finally {
            const entry = active.get(input.id)
            if (entry?.startedAt === startedAt) active.delete(input.id)
          }
        }
      })
      active.set(input.id, {
        id: input.id,
        pluginId: descriptor.id,
        conversationId: input.conversationId,
        kind: input.kind || 'plugin-task',
        title: input.title,
        startedAt,
        cancel: handle.cancel
      })
    },

    async cancel(id) {
      const entry = active.get(id)
      if (entry?.pluginId !== descriptor.id) return
      await entry.cancel()
    },

    isRunning(id) {
      return active.get(id)?.pluginId === descriptor.id
    }
  }
}

/** 取消某个插件（或全部）的后台任务：插件停用 / 卸载 / 运行时重建时调用 */
export async function cancelPluginTasks(pluginId?: string): Promise<void> {
  await Promise.all([...active.values()]
    .filter(entry => !pluginId || entry.pluginId === pluginId)
    .map(entry => entry.cancel()))
}

/** 当前活动的插件后台任务（通用只读视图，供宿主侧兜底展示 / 清理） */
export function listActivePluginTasks(conversationId: string): ActivePluginTask[] {
  if (!domain.getConversation(conversationId)) throw new Error('会话不存在')
  return [...active.values()]
    .filter((entry) => entry.conversationId === conversationId)
    .map(({ cancel: _cancel, ...view }) => ({ ...view, conversationId }))
}

/** 宿主兜底停止：插件停用/卸载后仍能取消会话里正在跑的插件后台任务 */
export async function cancelActivePluginTask(conversationId: string, id: string): Promise<void> {
  if (!domain.getConversation(conversationId)) throw new Error('会话不存在')
  const entry = active.get(id)
  if (!entry || entry.conversationId !== conversationId) throw new Error('任务不存在')
  await entry.cancel()
}
