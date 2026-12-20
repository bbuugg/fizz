/** 插件长任务宿主。RPC 只创建任务；独立 task context 持有执行，绝不依赖浏览器或 RPC 请求存活。 */
import { createAppContext, PluginStorageService, PluginStreamService, type PluginDescriptor, type PluginTasksService, type PluginTaskRuntime } from '@fizz/plugin'
import { loadPluginModule } from '@fizz/plugin/loader'
import { PluginTaskDomain } from '@fizz/workspace'
import type { PluginConversationTask, PluginTaskLimits } from '@fizz/contracts'
import { domain, emitServerEvent, store } from './state'
import { discoverServerPlugins, pluginDataDir, withRuntimeConfig } from './plugin-roots'
import { abortRun, findActiveByConversation } from './chat-run'
import { agentPrefs } from './prefs'
import { startBackgroundTask } from './background-tasks'
import { executePluginTask, taskBudgetReason } from './plugin-task-runner'

const tasks = new PluginTaskDomain(store)
// 同一进程同一个任务最多一份执行；RPC context 销毁不回收它。
const executions = new Map<string, { cancel: () => Promise<unknown> }>()
const mutations = new Map<string, Promise<unknown>>()

/** 跨 RPC context 的同会话互斥：恢复在 await 发现插件时，停止不能被旧快照覆盖。 */
function serialize<T>(conversationId: string, run: () => Promise<T>): Promise<T> {
  const previous = mutations.get(conversationId) ?? Promise.resolve()
  const next = previous.catch(() => {}).then(run)
  mutations.set(conversationId, next)
  void next.finally(() => { if (mutations.get(conversationId) === next) mutations.delete(conversationId) }).catch(() => {})
  return next
}

function limitsOf(limits: PluginTaskLimits): PluginTaskLimits {
  const number = (name: keyof PluginTaskLimits, value: number, max: number): number => {
    if (!Number.isSafeInteger(value) || value < 1 || value > max) {
      throw new Error(`任务预算非法（${name} 需为 1–${max} 的整数）/ Invalid task budget: ${name} must be an integer between 1 and ${max}`)
    }
    return value
  }
  return {
    maxRounds: number('maxRounds', limits.maxRounds, 100),
    maxDurationMs: number('maxDurationMs', limits.maxDurationMs, 86400000),
    maxTokens: number('maxTokens', limits.maxTokens, 5000000)
  }
}

async function validate(task: PluginConversationTask): Promise<PluginDescriptor> {
  const conversation = domain.getConversation(task.conversationId)
  if (!conversation || conversation.workspaceId !== task.workspaceId) throw new Error('会话不存在 / Conversation not found')
  const workspace = domain.getWorkspace(task.workspaceId)
  if (!workspace || workspace.removedAt || workspace.remote || workspace.container || conversation.backend !== 'builtin') {
    throw new Error('长任务首期只支持本机内置 Agent / Tasks require a local built-in Agent')
  }
  if (agentPrefs().permissionMode !== 'full') throw new Error('长任务需要完全访问权限，请先切换权限档 / Full access is required')
  if (!conversation.configId || !conversation.modelId) throw new Error('请先选择模型 / Select a model first')
  domain.resolveModelConfig(conversation.configId, conversation.modelId)
  const descriptors = await discoverServerPlugins({ workspaceId: task.workspaceId, workspacePath: workspace.path })
  const descriptor = descriptors.find(item => item.id === task.pluginId && item.enabled)
  if (!descriptor) throw new Error('插件已停用或删除 / Plugin disabled or removed')
  return descriptor
}

function launch(task: PluginConversationTask): void {
  if (executions.has(task.id)) throw new Error('任务仍在收尾，请稍后恢复 / Task is still finishing')
  const lastUserId = (): string | undefined => domain.getConversation(task.conversationId)?.messages.findLast(message => message.role === 'user')?.id
  let expectedUserId = lastUserId()
  const handle = startBackgroundTask({
    id: task.id, sessionId: task.conversationId, kind: 'plugin-task', title: task.title,
    run: async (signal, log) => {
      const ctx = createAppContext(`plugin-task:${task.id}`)
      try {
        const descriptor = await validate(task)
        const service = createPluginTasksService(descriptor, task.workspaceId)
        ctx.set('tasks', service)
        ctx.set('storage', new PluginStorageService(ctx, pluginDataDir(descriptor.id)))
        ctx.set('stream', new PluginStreamService(ctx, (event, data) => {
          emitServerEvent({ type: 'plugin-event', pluginId: descriptor.id, event, data, at: Date.now() })
        }))
        const plugin = await loadPluginModule(descriptor.file)
        ctx.plugin(plugin, withRuntimeConfig([descriptor])[0]!.config)
        const handler = service.definitions.get(task.kind)
        if (!handler) throw new Error('插件未注册任务类型 / Task handler not registered')
        await executePluginTask(task.id, handler, signal, log, {
          repository: tasks,
          validate: async current => {
            await validate(current)
            if (lastUserId() !== expectedUserId || findActiveByConversation(current.conversationId) || domain.getConversationQueue(current.conversationId).length) {
              throw new Error('用户消息优先，目标已暂停 / User messages take priority; task paused')
            }
          },
          turn: async (current, text, turnPlugin, turnSignal, guard) => {
            const { startTurn } = await import('./chat-turn')
            let settle!: () => void
            const settled = new Promise<void>(resolve => { settle = resolve })
            const userMessageId = `task-user-${current.id}-${current.rounds}`
            const started = await startTurn({ conversationId: current.conversationId, text,
              userMessageId,
              assistantMessageId: `task-${current.id}-${current.rounds}`, permissionMode: 'full' }, {
              guard: () => guard() && agentPrefs().permissionMode === 'full' && !domain.getConversationQueue(current.conversationId).length &&
                (lastUserId() === expectedUserId || lastUserId() === userMessageId),
              plugins: turnPlugin ? [{ plugin: turnPlugin }] : [],
              onSettled: settle,
              onRun: run => {
                const abort = (): void => { abortRun(run) }
                turnSignal.addEventListener('abort', abort, { once: true })
                if (turnSignal.aborted) abort()
                void run.done.finally(() => turnSignal.removeEventListener('abort', abort))
              }
            })
            if (!started.ok) throw new Error(started.message)
            expectedUserId = userMessageId
            await started.run.done
            await settled
            // 插话会把助手消息分段，usage 在最后一段，不能只看基准 id。
            const messages = domain.getConversation(current.conversationId)?.messages ?? []
            const userIndex = messages.findIndex(message => message.id === userMessageId)
            let tokens = 0
            for (const message of messages.slice(userIndex + 1)) {
              if (message.role === 'user' && !started.run.frames.some(frame => frame.event?.type === 'user-injected' && frame.event.message.id === message.id)) break
              if (message.role === 'assistant') tokens += message.usage?.totalTokens ?? 0
            }
            return { finishReason: started.run.finishReason ?? 'error', permissionMode: started.run.permissionMode,
              userIntervened: lastUserId() !== expectedUserId || started.run.frames.some(frame => frame.event?.type === 'user-injected') || !!findActiveByConversation(current.conversationId) || domain.getConversationQueue(current.conversationId).length > 0,
              tokens }
          }
        })
      } catch (error) {
        const current = tasks.get(task.id)
        if (current?.status === 'running') await tasks.save({ ...current, status: 'paused', reason: error instanceof Error ? error.message : String(error), updatedAt: Date.now() })
        log(error instanceof Error ? error.message : String(error), 'error')
      } finally {
        try { await ctx.dispose() }
        finally { executions.delete(task.id) }
      }
    }
  })
  executions.set(task.id, { cancel: handle.cancel })
}

export function createPluginTasksService(descriptor: Pick<PluginDescriptor, 'id'>, workspaceId?: string): PluginTasksService & {
  definitions: Map<string, (runtime: PluginTaskRuntime) => Promise<void>>
} {
  const definitions = new Map<string, (runtime: PluginTaskRuntime) => Promise<void>>()
  const assertScope = (conversationId: string): void => {
    if (!workspaceId || domain.getConversation(conversationId)?.workspaceId !== workspaceId) throw new Error('任务会话不在当前项目 / Task conversation is outside this workspace')
  }
  return {
    definitions,
    define: (kind, handler) => { definitions.set(kind, handler) },
    get: conversationId => { assertScope(conversationId); return tasks.latest(descriptor.id, conversationId) },
    start: input => serialize(input.conversationId, async () => {
      assertScope(input.conversationId)
      if (input.authorized !== true) throw new Error('请先明确授权长任务 / Explicit authorization required')
      if (!/^[a-zA-Z0-9-]{8,80}$/.test(input.id)) throw new Error('任务 id 非法')
      if (!definitions.has(input.kind)) throw new Error('任务类型未注册')
      if (tasks.get(input.id)) throw new Error('任务 id 已存在')
      if (JSON.stringify(input.data).length > 32000) throw new Error('任务检查点过大')
      if (tasks.list(input.conversationId).some(task => ['running', 'paused', 'waiting'].includes(task.status))) throw new Error('当前会话已有目标，请先恢复或停止 / Resume or stop the existing task first')
      const task: PluginConversationTask = { id: input.id, pluginId: descriptor.id, kind: input.kind,
        conversationId: input.conversationId, workspaceId: workspaceId!, title: input.title.slice(0, 200), data: input.data,
        limits: limitsOf(input.limits), status: 'running', rounds: 0, tokens: 0, elapsedMs: 0, createdAt: Date.now(), updatedAt: Date.now() }
      await validate(task)
      assertScope(input.conversationId)
      // 异步发现后再次检查；同时点两次启动也只能建立一个目标。
      const latest = tasks.latest(descriptor.id, input.conversationId)
      if (latest && ['running', 'paused', 'waiting'].includes(latest.status)) throw new Error('当前会话已有目标')
      if (tasks.get(input.id)) throw new Error('任务 id 已存在')
      if (findActiveByConversation(input.conversationId)) throw new Error('请等当前轮结束后启动目标 / Wait for the current turn')
      await tasks.save(task)
      launch(task)
      return tasks.get(task.id)!
    }),
    control: (conversationId, id, action, authorized) => serialize(conversationId, async () => {
      assertScope(conversationId)
      const task = tasks.get(id)
      if (!task || task.pluginId !== descriptor.id || task.conversationId !== conversationId) throw new Error('任务不存在')
      if (action === 'resume') {
        if (!['paused', 'waiting', 'failed'].includes(task.status)) throw new Error('任务不能恢复')
        if (executions.has(id)) throw new Error('任务仍在收尾，请稍后恢复 / Task is still finishing')
        if (authorized !== true) throw new Error('请先明确授权恢复 / Explicit authorization required')
        await validate(task)
        if (tasks.list(conversationId).some(other => other.id !== id && ['running', 'paused', 'waiting'].includes(other.status))) throw new Error('当前会话已有目标')
        const budget = taskBudgetReason(task)
        if (budget) throw new Error(budget)
        const resumed = { ...task, status: 'running' as const, reason: undefined, updatedAt: Date.now() }
        await tasks.save(resumed)
        launch(resumed)
      } else if (action === 'pause' || action === 'stop') {
        if (['completed', 'stopped'].includes(task.status)) return task
        await tasks.save({ ...task, status: action === 'pause' ? 'paused' : 'stopped',
          reason: action === 'pause' ? '用户已暂停；当前轮收尾后生效 / Paused by user; current turn will finish' : '用户已停止 / Stopped by user', updatedAt: Date.now() })
        if (action === 'stop') await executions.get(id)?.cancel()
      } else throw new Error('未知任务操作')
      return tasks.get(id)!
    })
  }
}

/** 查询 / 停止是宿主底线：插件停用或删除之后仍然可以操作，不依赖加载插件。 */
export function listPluginTasks(conversationId: string): PluginConversationTask[] {
  if (!domain.getConversation(conversationId)) throw new Error('会话不存在')
  return tasks.list(conversationId)
}

export function controlPluginTask(conversationId: string, id: string, action: 'pause' | 'resume' | 'stop', authorized?: boolean): Promise<PluginConversationTask> {
  const task = tasks.get(id)
  if (!task || task.conversationId !== conversationId) throw new Error('任务不存在')
  return createPluginTasksService({ id: task.pluginId }, task.workspaceId).control(conversationId, id, action, authorized)
}
