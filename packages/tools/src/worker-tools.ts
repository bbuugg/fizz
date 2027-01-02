/**
 * 多智能体编排的 `worker_*` 工具定义（传输无关）：宿主负责把工具调用接到编排服务。
 *
 * 协调者用它把任务派给终端里的 CLI agent worker、等待结果、发消息或终止。
 */
import { defineTool as tool, type ToolSet } from '@fizz/plugin'
import { z } from 'zod'

export const ORCHESTRATION_HINT = [
  '',
  'Terminal CLI agent orchestration tools (worker_*) are active in this conversation.',
  '- `terminalAgents` in `worker_list` is LIVE state: the user can open/close terminals and launch CLI agents by hand at any time. Whenever the user asks about running terminal agents or asks you to assign work to them, call `worker_list` again in the CURRENT turn — never answer from or reuse a `worker_list` result from an earlier turn (an empty list back then does not mean it is empty now).',
  '- Before starting new workers with `worker_start`, call `worker_list` in the current turn and check `terminalAgents`: if the user already has CLI agents running in terminals of this conversation (including manually launched ones), adopt them with `worker_adopt` instead of spawning duplicate workers of the same agent type.',
  'Use these tools proactively when the user asks to delegate work to terminal CLI agents or run multiple agents in parallel.'
].join('\n')

export interface OrchestrationToolCallbacks {
  start(input: {
    runId?: string
    title?: string
    prompt: string
    agentId?: string
    dependsOn?: string[]
  }): Promise<unknown>
  list(): Promise<unknown>
  dispatch(input: { taskId: string; agentId?: string; prompt?: string }): Promise<unknown>
  adopt(input: {
    terminalId?: string
    taskId?: string
    runId?: string
    title?: string
    prompt?: string
    agentId?: string
  }): Promise<unknown>
  wait(
    input: {
      dispatchIds?: string[]
      taskIds?: string[]
      timeoutMs?: number
    },
    options?: { signal?: AbortSignal }
  ): Promise<unknown>
  send(input: { dispatchId: string; message: string }): Promise<unknown>
  stop(input: { dispatchId: string }): Promise<unknown>
  agents(input?: { all?: boolean }): Promise<unknown>
}

const stringify = (value: unknown): string => JSON.stringify(value ?? null, null, 2)

export function buildOrchestrationTools(callbacks: OrchestrationToolCallbacks): ToolSet {
  return {
    worker_start: tool({
      description:
        'Start a NEW CLI agent worker in a managed terminal for an orchestration task. ' +
        'Use this to delegate a well-scoped subtask to another terminal agent (Claude Code, Codex, etc). ' +
        'Check worker_agents for enabled, delegatable profiles; choose an installed profile by purpose and pass its exact id. ' +
        'Before calling this, call worker_list in the current turn: if the user already has terminal CLI agents running in this conversation ' +
        '(see terminalAgents, including manually launched ones), adopt them with worker_adopt instead of starting duplicates. ' +
        'Returns the task id and dispatch id; use worker_wait to collect its result. ' +
        'Do NOT call this for follow-up steps when an existing worker is still alive (completed round with no processEndedAt) — ' +
        'continue that worker with worker_send instead, unless the user explicitly asked for a new/another agent.',
      parameters: z.object({
        prompt: z.string().describe('The complete task instructions for the worker'),
        title: z.string().optional().describe('Short task title'),
        agentId: z.string().optional().describe('CLI agent id from worker_agents (default: claude)'),
        runId: z.string().optional().describe('Existing orchestration run id'),
        dependsOn: z.array(z.string()).optional().describe('Task ids that must complete first')
      }),
      execute: async (input) => stringify(await callbacks.start(input))
    }),
    worker_list: tool({
      description:
        'List orchestration runs, tasks, dispatches, messages, and terminalAgents ' +
        '(running CLI agents in this conversation that are not managed yet, including manually launched ones). ' +
        'Returns bounded summaries: long prompt/result/message text is truncated to previews and older entries are omitted (see counts / omitted); use worker_wait or notices for full worker results. ' +
        'terminalAgents is a LIVE snapshot: terminals can be opened/closed and CLI agents launched by hand at any time, ' +
        'so call this tool again in the current turn before answering about running agents or before worker_start / worker_adopt — ' +
        'never rely on an earlier worker_list result in the conversation.',
      parameters: z.object({}),
      execute: async () => stringify(await callbacks.list())
    }),
    worker_adopt: tool({
      description:
        'Attach an already-running terminal CLI agent (usually manually launched; see terminalAgents in worker_list) ' +
        'to an orchestration task as a worker. Does not restart the terminal or send a prompt; if awaitingInstruction is true, use worker_send before waiting. ' +
        'Call worker_list in the current turn first to get the fresh terminalAgents list.',
      parameters: z.object({
        terminalId: z
          .string()
          .optional()
          .describe('Terminal id from worker_list.terminalAgents; can be omitted when only one is adoptable.'),
        taskId: z.string().optional().describe('Existing pending/ready task to attach; otherwise a new task is created.'),
        runId: z.string().optional().describe('Existing orchestration run id; otherwise a new run is created.'),
        title: z.string().optional().describe('Title for the new task'),
        prompt: z.string().optional().describe('Task description recorded in orchestration (not sent to the terminal)'),
        agentId: z.string().optional().describe('Optional expected CLI agent id; must match the terminal agent')
      }),
      execute: async (input) => stringify(await callbacks.adopt(input))
    }),
    worker_dispatch: tool({
      description: 'Dispatch a ready task (e.g. one previously returned as pending) to a CLI agent worker.',
      parameters: z.object({
        taskId: z.string().describe('Task id returned by worker_start'),
        agentId: z.string().optional(),
        prompt: z.string().optional()
      }),
      execute: async (input) => stringify(await callbacks.dispatch(input))
    }),
    worker_wait: tool({
      description:
        'Wait until ANY target worker finishes its current round (completed/failed/cancelled), or the timeout elapses. ' +
        'Pass dispatchIds/taskIds; omit all targets to wait for any running worker in this conversation. ' +
        'Returns the first full result in dispatch, additional results in settled, running ids and up to 20 current-round message previews. Verify inferredCompletion results. ' +
        'Returns early for awaitingInstruction (send the task with worker_send) or waitingForInput (ask the user to resolve the terminal prompt). Neither means completed. ' +
        'After handling the result, call worker_wait again with the remaining running ids. ' +
        'Reuse completed dispatches only when neither processEndedAt nor detachedAt is set.',
      parameters: z.object({
        dispatchIds: z
          .array(z.string())
          .optional()
          .describe('Dispatch ids to wait on; returns as soon as any one finishes its round.'),
        taskIds: z
          .array(z.string())
          .optional()
          .describe('Task ids; each resolves to its latest dispatch.'),
        timeoutMs: z
          .number()
          .int()
          .positive()
          .optional()
          .describe('Total timeout in milliseconds for this wait call.')
      }),
      execute: async (
        input: { dispatchIds?: string[]; taskIds?: string[]; timeoutMs?: number },
        options: { abortSignal?: AbortSignal } = {}
      ) => {
        const signal = options.abortSignal
        if (signal?.aborted) return 'The user stopped worker_wait; do not retry it this turn.'
        const result = await callbacks.wait(input, signal ? { signal } : undefined)
        if (signal?.aborted) return 'The user stopped worker_wait; do not retry it this turn.'
        return stringify(result)
      }
    }),
    worker_send: tool({
      description:
        'Send a message / follow-up instruction into a worker terminal. Works while the worker is running, ' +
        'and also on a completed dispatch as long as its terminal process is still alive: that reopens the dispatch ' +
        'for another round (use worker_wait again to collect the new result). ' +
        'This is the default way to give a live worker its next task/step — do not spawn a new worker for follow-up work.',
      parameters: z.object({
        dispatchId: z.string(),
        message: z.string()
      }),
      execute: async (input) => stringify(await callbacks.send(input))
    }),
    worker_stop: tool({
      description:
        'Cancel a running worker round and stop its terminal process. Also stops the terminal process of a completed worker.',
      parameters: z.object({ dispatchId: z.string() }),
      execute: async (input) => stringify(await callbacks.stop(input))
    }),
    worker_agents: tool({
      description:
        'List installed CLI profiles enabled for delegation, their purpose, preset and installation status. ' +
        'Several profiles can share a preset; use the profile id. ' +
        'Pass all=true only when diagnosing missing profiles: it returns the full catalog with installed/enabled/allowDelegation/delegatable status.',
      parameters: z.object({
        all: z.boolean().optional().describe('Include uninstalled, disabled and non-delegatable profiles with their status')
      }),
      execute: async (input) => stringify(await callbacks.agents(input))
    })
  }
}

/** hosted HTTP MCP 用的工具描述（同一份 worker_* 定义转换而来，避免内置 / 外部两套 schema） */
export interface HostedOrchestrationTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  execute(input: unknown, options?: { abortSignal?: AbortSignal }): Promise<string>
}

export async function buildOrchestrationHostedTools(
  callbacks: OrchestrationToolCallbacks
): Promise<HostedOrchestrationTool[]> {
  const tools = buildOrchestrationTools(callbacks)
  const out: HostedOrchestrationTool[] = []
  for (const [name, entry] of Object.entries(tools)) {
    const candidate = entry as {
      description?: string
      parameters?: Record<string, unknown>
      execute?: (input: unknown, options: unknown) => unknown
    }
    if (!candidate.description || !candidate.parameters || typeof candidate.execute !== 'function') continue
    const json = candidate.parameters
    const run = candidate.execute
    out.push({
      name,
      description: candidate.description,
      inputSchema: json,
      execute: async (input, options) => {
        const value = await run(input, {
          toolCallId: `mcp-${name}`,
          messages: [],
          ...(options?.abortSignal ? { abortSignal: options.abortSignal } : {})
        })
        return typeof value === 'string' ? value : stringify(value)
      }
    })
  }
  return out
}
