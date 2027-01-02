/**
 * Agent 侧任务桥接的服务端实现：把统一任务登记表（`background-tasks.ts`）适配成
 * `@fizz/agent` 的 `AgentTaskBridge`，以及前台命令转后台的接管入口。
 *
 * 放在独立文件里是为了让 chat-turn 保持只做接线；容器链路不注入它（保持无桥接回退）。
 */
import type { AgentTaskBridge, SubagentTaskHandle } from '@fizz/agent'
import type { CommandDetachResult } from '@fizz/agent'
import { stripAnsi, type AdoptCommandRequest } from '@fizz/tools'
import {
  DEFAULT_BACKGROUND_HARD_TIMEOUT_MS,
  cancelBackgroundTask,
  getBackgroundTaskDetail,
  listBackgroundTasks,
  startBackgroundTask,
  waitForBackgroundTasks
} from './background-tasks'
import { consumeConversationNotice } from './conversation-notices'

/** 任务结论正文在任务表里保留的上限（与工具侧尾巴输出同量级） */
const MAX_COMMAND_RESULT_CHARS = 8_000

/** 只暴露本会话名下的任务（跨会话不可见 / 不可取消） */
function belongsToSession(id: string, sessionId: string): boolean {
  return listBackgroundTasks().some((view) => view.id === id && view.sessionId === sessionId)
}

/**
 * 会话作用域的任务桥接：子智能体登记成 `subagent` 任务，`task_list` / `task_wait` /
 * `task_cancel` 同时覆盖命令等所有属于本会话的后台任务。
 */
export function createAgentTaskBridge(sessionId: string): AgentTaskBridge {
  return {
    startSubagentTask: (input): SubagentTaskHandle => {
      const handle = startBackgroundTask({
        ...(input.id ? { id: input.id } : {}),
        sessionId,
        kind: 'subagent',
        title: input.name,
        detail: input.summary,
        startedAt: input.startedAt,
        attachedToTurn: input.attachedToTurn ?? true,
        run: async (signal, log) => {
          const outcome = await input.run({ signal, log })
          if (!outcome) return
          return {
            ...(outcome.result !== undefined ? { result: outcome.result } : {}),
            ...(outcome.status ? { status: outcome.status } : {}),
            ...(outcome.error ? { error: outcome.error } : {})
          }
        }
      })
      return {
        id: handle.id,
        cancel: () => handle.cancel(),
        detach: () => handle.detach(),
        isAttachedToTurn: () => handle.isAttachedToTurn()
      }
    },
    listTasks: () =>
      listBackgroundTasks().filter(
        (view) => view.sessionId === sessionId && view.attachedToTurn !== true
      ),
    getTaskDetail: (id) => {
      const detail = getBackgroundTaskDetail(id)
      return detail && detail.task.sessionId === sessionId ? detail : null
    },
    cancelTask: async (id) => {
      if (!belongsToSession(id, sessionId)) return null
      return await cancelBackgroundTask(id)
    },
    waitTasks: (ids, mode, timeoutMs, signal) =>
      waitForBackgroundTasks(
        ids.filter((id) => belongsToSession(id, sessionId)),
        mode,
        timeoutMs,
        signal
      ),
    acknowledgeTaskResult: (ids) => {
      for (const id of ids) {
        consumeConversationNotice('subagent', id, sessionId)
        consumeConversationNotice('command', id, sessionId)
      }
    }
  }
}

/**
 * 把一条仍在前后台前台等待的本地命令接管成后台任务。
 *
 * 初始输出先写进任务日志，之后经 `req.subscribe` 换掉工具卡的实时输出目标；
 * 取消 / 硬上限杀进程树走 `req.kill`，命令自然收场后把尾输出存成任务结果。
 */
export function adoptAgentCommand(
  sessionId: string,
  req: AdoptCommandRequest,
  hardTimeoutMs: number = DEFAULT_BACKGROUND_HARD_TIMEOUT_MS
): { id: string } {
  let tail = ''
  const handle = startBackgroundTask({
    ...(req.toolCallId.trim() ? { id: req.toolCallId.trim() } : {}),
    sessionId,
    kind: 'agent-command',
    title: req.title,
    detail: req.cwd,
    startedAt: req.startedAt,
    hardTimeoutMs:
      Number.isFinite(hardTimeoutMs) && hardTimeoutMs > 0
        ? hardTimeoutMs
        : DEFAULT_BACKGROUND_HARD_TIMEOUT_MS,
    attachedToTurn: false,
    run: async (signal, log) => {
      log(`$ ${req.command}`)
      const pending: Record<'stdout' | 'stderr', string> = { stdout: '', stderr: '' }
      const appendTail = (chunk: string): void => {
        if (!chunk) return
        tail += chunk
        if (tail.length > MAX_COMMAND_RESULT_CHARS) {
          tail = tail.slice(-MAX_COMMAND_RESULT_CHARS)
        }
      }
      const write = (stream: 'stdout' | 'stderr', chunk: string): void => {
        appendTail(chunk)
        const parts = (pending[stream] + chunk).split('\n')
        pending[stream] = parts.pop() ?? ''
        for (const line of parts) log(line)
      }
      // 初始输出是未剥 ANSI 的原始解码文本；订阅增量已在 managed-command 里剥过
      write('stdout', stripAnsi(req.output.stdout))
      write('stderr', stripAnsi(req.output.stderr))
      req.subscribe((stream, chunk) => write(stream, chunk))
      const onAbort = (): void => req.kill()
      if (signal.aborted) req.kill()
      else signal.addEventListener('abort', onAbort, { once: true })
      let result
      try {
        result = await req.wait
      } finally {
        signal.removeEventListener('abort', onAbort)
      }
      for (const stream of ['stdout', 'stderr'] as const) {
        if (pending[stream].trim()) log(pending[stream])
      }
      const text = tail.trim()
      if (result.reason === 'error') {
        return {
          status: 'failed' as const,
          error: result.error ?? '启动失败',
          ...(text ? { result: text } : {})
        }
      }
      if (result.reason === 'exit' && result.exitCode !== 0) {
        return {
          status: 'failed' as const,
          error: `退出码 ${result.exitCode ?? '?'}`,
          ...(text ? { result: text } : {})
        }
      }
      return {
        ...(text ? { result: text } : {})
      }
    }
  })
  return { id: handle.id }
}

export type { CommandDetachResult }
