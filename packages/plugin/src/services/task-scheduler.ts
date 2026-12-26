import type { PluginTaskLimits, PluginTaskState } from '@fizz/contracts'
import type { ManagedPluginTasks, PluginTaskPolicy, PluginTasksService, PluginTaskRuntime } from './tasks'
import type { PluginStorageService } from './storage'
import type { PluginTurnsService } from './turns'

const file = 'tasks.json'
const timeLimit = '时长预算已用完 / Time budget reached'
const message = (e: unknown) => e instanceof Error ? e.message : String(e)

function limitsOf(input: PluginTaskLimits): PluginTaskLimits {
  function limit(n: number, max: number) {
    if (!Number.isSafeInteger(n) || n < 1) throw new Error('任务预算非法')
    return Math.min(n, max)
  }
  return {
    maxRounds: limit(input.maxRounds, 100),
    maxDurationMs: limit(input.maxDurationMs, 86400000),
    maxTokens: limit(input.maxTokens, 5000000)
  }
}

function exhausted(task: PluginTaskState) {
  if (task.elapsedMs >= task.limits.maxDurationMs) return timeLimit
  if (task.rounds >= task.limits.maxRounds) return '轮数预算已用完 / Round budget reached'
  if (task.tokens >= task.limits.maxTokens) return 'Token 预算已用完 / Token budget reached'
}

/** 每个长驻插件实例一份。不同 kind 共用写入队列；不在队列内等待模型或取消收尾。 */
export function createManagedTasks(
  pluginId: string,
  background: Omit<PluginTasksService, 'define'>,
  turns: PluginTurnsService,
  storage: Pick<PluginStorageService, 'readJson' | 'writeJson'>,
  notify: (conversationId: string) => void
): PluginTasksService & { close(): Promise<void> } {
  let closed = false
  let states: PluginTaskState[] = []
  let chain = Promise.resolve()
  let ready: Promise<void> | undefined
  const kinds = new Set<string>()

  async function recover() {
    const raw = await storage.readJson<{ tasks: PluginTaskState[] }>(file, { tasks: [] })
    states = raw.tasks.filter(t => t?.pluginId === pluginId && typeof t.id === 'string')
    let changed = false
    for (const t of states) {
      if (t.status !== 'running') continue
      t.status = 'paused'
      t.reason = '服务已重启，请检查现场后恢复 / Service restarted; inspect before resuming'
      t.updatedAt = Date.now()
      changed = true
    }
    if (changed) await storage.writeJson(file, { tasks: states })
  }

  function serial<T>(work: () => T | Promise<T>): Promise<T> {
    const result = chain.then(async () => {
      if (closed) throw new Error('插件运行时已关闭')
      await (ready ??= recover())
      return work()
    })
    chain = result.then(() => {}, () => {})
    return result
  }

  function define<D>(policy: PluginTaskPolicy<D>): ManagedPluginTasks<D> {
    const { kind } = policy
    if (!kind || kinds.has(kind)) throw new Error('任务类型为空或重复')
    kinds.add(kind)
    const parse = (value: unknown) => {
      const data = policy.parse(structuredClone(value))
      const json = JSON.stringify(data)
      if (!json || Buffer.byteLength(json) > 128 * 1024) throw new Error('任务检查点无效或过大')
      return JSON.parse(json) as D
    }
    const matches = (t: PluginTaskState, conversationId: string) => t.kind === kind && t.conversationId === conversationId
    function find(id: string): PluginTaskState<D> {
      const t = states.find(t => t.id === id && t.kind === kind)
      if (!t) throw new Error('任务不存在')
      return structuredClone(t) as PluginTaskState<D>
    }
    async function save(t: PluginTaskState<D>) {
      if (closed) throw new Error('插件运行时已关闭')
      t.updatedAt = Date.now()
      const next = states.filter(item => item.id !== t.id)
      const history = next.filter(item => matches(item, t.conversationId))
      const drop = new Set(history.slice(0, Math.max(0, history.length - 19)))
      const tasks = [...next.filter(item => !drop.has(item)), structuredClone(t)]
      await storage.writeJson(file, { tasks })
      states = tasks
      try { notify(t.conversationId) } catch { /* 通知失败不回滚已落盘状态 */ }
      return t
    }

    async function run(id: string, { signal, log }: PluginTaskRuntime) {
      const initial = await serial(() => find(id))
      const start = Date.now()
      const elapsed = () => initial.elapsedMs + Math.max(0, Date.now() - start)
      const deadline = AbortSignal.timeout(initial.limits.maxDurationMs - initial.elapsedMs)
      const abort = AbortSignal.any([signal, deadline])
      const cancelled = () => deadline.aborted ? timeLimit : '任务已取消 / Task canceled'
      let first = true
      try {
        for (;;) {
          const before = await serial(() => find(id))
          if (before.status !== 'running') return
          before.elapsedMs = elapsed()
          const reason = abort.aborted ? cancelled() : exhausted(before)
          if (reason) throw new Error(reason)
          const round = before.rounds + 1
          log(`Round ${round}/${before.limits.maxRounds}`)
          const step = policy.prepare(structuredClone(before), update => serial(async () => {
            const t = find(id)
            if (abort.aborted || t.status !== 'running' || t.rounds !== before.rounds) throw new Error('本轮已结束')
            t.data = parse(update(t.data))
            t.elapsedMs = elapsed()
            await save(t)
          }), log)
          const result = await turns.run({
            conversationId: before.conversationId, text: step.text, plugin: step.plugin,
            maxOutputTokens: before.limits.maxTokens - before.tokens, signal: abort, resetUserBaseline: first
          })
          first = false
          const current = await serial(async () => {
            const t = find(id)
            t.rounds = round
            t.tokens += result.tokens
            t.elapsedMs = elapsed()
            if (t.status !== 'running') return save(t)
            const interruption = abort.aborted ? cancelled()
              : result.userIntervened ? '用户消息优先 / User messages take priority'
              : result.permissionMode !== 'full' ? '权限已改变 / Permission changed'
              : result.finishReason === 'aborted' ? '本轮已停止 / Turn stopped'
              : result.finishReason === 'error' ? '本轮失败 / Turn failed' : undefined
            if (interruption) {
              t.status = 'paused'
              t.reason = interruption
            } else {
              try {
                const decision = policy.decide(before.data, structuredClone(t))
                if (decision.data !== undefined) t.data = parse(decision.data)
                t.status = decision.status === 'continue' ? 'running' : decision.status
                t.reason = decision.reason
                if (t.status === 'running' && exhausted(t)) {
                  t.status = 'paused'
                  t.reason = exhausted(t)
                }
              } catch (error) {
                t.status = 'failed'
                t.reason = message(error)
              }
            }
            return save(t)
          })
          if (current.status !== 'running') {
            log(current.reason || current.status)
            return
          }
        }
      } catch (error) {
        if (closed) return
        await serial(async () => {
          const t = find(id)
          t.elapsedMs = elapsed()
          if (t.status === 'running') {
            t.status = 'paused'
            t.reason = abort.aborted ? cancelled() : message(error)
          }
          log(t.reason || t.status)
          await save(t)
        })
      }
    }

    async function launch(t: PluginTaskState<D>, authorized?: boolean) {
      if (authorized !== true) throw new Error('请先明确授权 / Explicit authorization required')
      if (background.isRunning(t.id)) throw new Error('任务仍在收尾')
      if (states.some(item => item.id !== t.id && matches(item, t.conversationId) && ['running', 'waiting', 'paused'].includes(item.status))) throw new Error('当前会话已有同类任务')
      t.limits = limitsOf(t.limits)
      const reason = exhausted(t)
      if (reason) throw new Error(reason)
      await turns.validate(t.conversationId)
      t.data = parse(t.data)
      t.status = 'running'
      t.reason = undefined
      await save(t)
      if (closed) throw new Error('插件运行时已关闭')
      try {
        await background.start({ id: t.id, conversationId: t.conversationId, kind, title: t.title, run: runtime => run(t.id, runtime) })
      } catch (error) {
        t.status = 'failed'
        t.reason = message(error)
        await save(t)
        throw error
      }
      return t
    }

    return {
      get: conversationId => serial(() => {
        for (let i = states.length - 1; i >= 0; i--) {
          if (matches(states[i], conversationId)) return find(states[i].id)
        }
        return null
      }),
      start: input => serial(() => {
        if (!/^[a-zA-Z0-9-]{8,80}$/.test(input.id) || states.some(t => t.id === input.id)) throw new Error('任务 id 非法或重复')
        const now = Date.now()
        return launch({
          id: input.id, conversationId: input.conversationId, workspaceId: input.workspaceId, pluginId, kind,
          title: input.title.slice(0, 200), status: 'running', limits: policy.limits, data: input.data,
          rounds: 0, tokens: 0, elapsedMs: 0, createdAt: now, updatedAt: now
        }, input.authorized)
      }),
      async control(input) {
        const result = await serial(async () => {
          const t = find(input.id)
          if (t.conversationId !== input.conversationId) throw new Error('任务不存在')
          if (input.action === 'resume') {
            if (!['paused', 'waiting', 'failed'].includes(t.status)) throw new Error('任务不能恢复')
            return launch(t, input.authorized)
          }
          if (t.status === 'completed' || t.status === 'stopped') return t
          if (input.action === 'pause') {
            t.status = 'paused'
            t.reason = '用户已暂停，当前轮收尾后生效 / Paused after current turn'
          } else if (input.action === 'stop') {
            t.status = 'stopped'
            t.reason = '用户已停止 / Stopped by user'
          } else throw new Error('未知任务操作')
          return save(t)
        })
        if (input.action === 'stop') await background.cancel(input.id)
        return result
      }
    }
  }
  return {
    ...background, define,
    // 热重载只排空当前写入；在途模型轮可能正等新 runtime 挂载，不能在此等待它结束。
    close() {
      closed = true
      return chain
    }
  }
}
