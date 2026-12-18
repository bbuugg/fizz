/** 通用插件会话任务的硬闸：插件决定策略，宿主控制预算、授权和执行代号。无 Agent / 磁盘依赖。 */
import type { PluginConversationTask } from '@fizz/contracts'
import type { Plugin, PluginTaskRuntime } from '@fizz/plugin'

export interface TaskRepository {
  get(id: string): PluginConversationTask | undefined
  save(task: PluginConversationTask): Promise<void>
}
export interface TaskTurnResult { finishReason: string; permissionMode: string; tokens: number; userIntervened?: boolean }
export interface TaskRunnerDeps {
  repository: TaskRepository
  validate(task: PluginConversationTask): Promise<void>
  turn(task: PluginConversationTask, text: string, plugin: Plugin | undefined, signal: AbortSignal, guard: () => boolean): Promise<TaskTurnResult>
  now?: () => number
}

export function taskBudgetReason(task: PluginConversationTask): string | undefined {
  if (task.rounds >= task.limits.maxRounds) return '已用完轮数预算 / Round budget reached'
  if (task.elapsedMs >= task.limits.maxDurationMs) return '已用完时长预算 / Time budget reached'
  if (task.tokens >= task.limits.maxTokens) return '已用完 token 预算 / Token budget reached'
  return undefined
}

class TaskHalted extends Error {}

export async function executePluginTask(
  id: string,
  run: (runtime: PluginTaskRuntime) => Promise<void>,
  signal: AbortSignal,
  log: (text: string) => void,
  deps: TaskRunnerDeps
): Promise<void> {
  const now = deps.now ?? Date.now
  const startedAt = now()
  const initialElapsed = deps.repository.get(id)!.elapsedMs
  const controller = new AbortController()
  const effectiveSignal = AbortSignal.any([signal, controller.signal])
  const snapshot = (): PluginConversationTask => {
    const task = deps.repository.get(id)
    if (!task) throw new TaskHalted('任务已删除 / Task removed')
    return task
  }
  const update = async (patch: Partial<PluginConversationTask>): Promise<void> => {
    await deps.repository.save({ ...snapshot(), ...patch, updatedAt: now() })
  }
  const elapsed = (): number => initialElapsed + Math.max(0, now() - startedAt)
  const pause = async (reason: string): Promise<void> => {
    if (snapshot().status === 'running') await update({ status: 'paused', reason, elapsedMs: elapsed() })
    log(reason)
  }
  const halt = async (reason: string): Promise<never> => {
    await pause(reason)
    throw new TaskHalted(reason)
  }
  const remainingMs = Math.max(0, snapshot().limits.maxDurationMs - initialElapsed)
  const timer = setTimeout(() => {
    controller.abort()
  }, remainingMs)
  timer.unref?.()
  try {
    await run({
      signal: effectiveSignal,
      snapshot,
      log,
      checkpoint: async data => {
        if (effectiveSignal.aborted || !['running', 'paused'].includes(snapshot().status)) throw new TaskHalted('任务已停止')
        // 限制插件检查点大小，不能把完整历史复制进全局配置。
        if (JSON.stringify(data).length > 32000) throw new Error('任务检查点过大 / Checkpoint too large')
        await update({ data })
      },
      finish: async (status, reason) => {
        if (effectiveSignal.aborted || snapshot().status !== 'running') throw new TaskHalted(reason)
        await update({ status, reason, elapsedMs: elapsed() })
        log(reason)
      },
      turn: async (text, plugin) => {
        if (effectiveSignal.aborted || snapshot().status !== 'running') throw new TaskHalted('任务已暂停或停止')
        await update({ elapsedMs: elapsed() })
        const budget = taskBudgetReason(snapshot())
        if (budget) await halt(budget)
        try { await deps.validate(snapshot()) }
        catch (error) { await halt(error instanceof Error ? error.message : String(error)) }
        // validate / 配置准备都是异步的；每次跨 await 都重查，旧执行不能在停止后复活。
        const guard = (): boolean => !effectiveSignal.aborted && snapshot().status === 'running'
        if (!guard()) throw new TaskHalted('任务已暂停或停止')
        await update({ rounds: snapshot().rounds + 1 })
        if (!guard()) throw new TaskHalted('任务已暂停或停止')
        log(`开始第 ${snapshot().rounds} 轮 / Starting round ${snapshot().rounds}`)
        let result: TaskTurnResult
        try { result = await deps.turn(snapshot(), text, plugin, effectiveSignal, guard) }
        catch (error) { return halt(error instanceof Error ? error.message : String(error)) }
        await update({ tokens: snapshot().tokens + result.tokens, elapsedMs: elapsed() })
        log(`本轮结束 / Turn finished: ${result.finishReason}; tokens: ${result.tokens}`)
        if (controller.signal.aborted) await halt('已用完时长预算 / Time budget reached')
        if (result.finishReason === 'aborted') await halt('本轮已停止，目标已暂停 / Turn stopped; task paused')
        if (result.finishReason === 'error') await halt('本轮失败，请检查会话后恢复 / Turn failed; inspect conversation')
        if (result.permissionMode !== 'full') await halt('权限已改变，目标已暂停 / Permission changed; task paused')
        if (result.userIntervened) await halt('用户消息优先，目标已暂停 / User messages take priority; task paused')
        // 最后一轮也要现查：只在下一轮开头检查，会把执行中降权 / 停用误认成成功。
        try { await deps.validate(snapshot()) }
        catch (error) { await halt(error instanceof Error ? error.message : String(error)) }
        if (!guard()) throw new TaskHalted('任务已暂停或停止')
      }
    })
    if (snapshot().status === 'running') await pause(controller.signal.aborted ? '已用完时长预算 / Time budget reached'
      : signal.aborted ? '任务已取消 / Task canceled'
      : '插件未提交结束状态 / Plugin returned without an outcome')
  } catch (error) {
    if (snapshot().status === 'running') {
      await update({ status: effectiveSignal.aborted ? 'paused' : 'failed',
        reason: controller.signal.aborted ? '已用完时长预算 / Time budget reached'
          : effectiveSignal.aborted ? '任务已取消 / Task canceled'
          : error instanceof Error ? error.message : String(error), elapsedMs: elapsed() })
    }
    if (!(error instanceof TaskHalted)) log(error instanceof Error ? error.message : String(error))
  } finally {
    clearTimeout(timer)
    // 暂停 / 停止期间当前轮仍可能正在收尾，仍须累计这段时间。
    await update({ elapsedMs: elapsed() })
  }
}
