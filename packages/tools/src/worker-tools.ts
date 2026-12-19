/**
 * 多智能体编排的 `worker_*` 工具定义（传输无关）：宿主负责把工具调用接到编排服务。
 *
 * 协调者用它把任务派给终端里的 CLI agent worker、等待结果、发消息或终止。
 */
import { asSchema, tool, type ToolSet } from 'ai'
import { z } from 'zod'

export const ORCHESTRATION_HINT = [
  '',
  'Terminal CLI agent orchestration tools are available in this conversation:',
  '- `worker_agents`: list installed CLI agents (claude, codex, codebuddy, gemini, opencode, copilot, cursor-agent, pi).',
  '- `worker_start`: create an orchestration task and dispatch it to a CLI agent in a managed terminal; returns taskId and dispatchId.',
  '- `worker_list` also returns `terminalAgents`: CLI agents already running in terminals of this conversation (including manually launched ones) that are not managed yet.',
  '- `worker_adopt`: attach an existing running terminal CLI agent (from `terminalAgents`) to an orchestration task without restarting it or injecting a prompt; afterwards worker_send / worker_wait / worker_stop work on it.',
  '- `worker_dispatch`: dispatch a pending task after its dependencies complete.',
  '- `worker_wait`: wait until ANY target worker finishes its current round; pass `dispatchIds` / `taskIds`, or omit targets to wait for any running worker in this conversation. Returns the finished dispatch, settled targets, still-running ids and messages.',
  '- After handling a finished worker, call `worker_wait` again for the remaining running ids (or omit targets). If the coordinator is not waiting when a worker finishes, a new coordinator turn is started automatically with a `[worker 通知]` message.',
  '- `worker_send`: send follow-up text to a running worker, or continue a completed worker while its terminal process is still alive (reopens the dispatch for another round).',
  '- `worker_stop`: cancel a worker.',
  '- `worker_list`: inspect runs, tasks, dispatches and messages.',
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
  wait(input: {
    dispatchIds?: string[]
    taskIds?: string[]
    timeoutMs?: number
  }): Promise<unknown>
  send(input: { dispatchId: string; message: string }): Promise<unknown>
  stop(input: { dispatchId: string }): Promise<unknown>
  agents(): Promise<unknown>
}

const stringify = (value: unknown): string => JSON.stringify(value ?? null, null, 2)

export function buildOrchestrationTools(callbacks: OrchestrationToolCallbacks): ToolSet {
  return {
    worker_start: tool({
      description:
        'Start a CLI agent worker in a managed terminal for an orchestration task. ' +
        'Use this to delegate a well-scoped subtask to another terminal agent (Claude Code, Codex, etc). ' +
        'Returns the task id and dispatch id; use worker_wait to collect its result.',
      inputSchema: z.object({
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
        '(running CLI agents in this conversation that are not managed yet, including manually launched ones).',
      inputSchema: z.object({}),
      execute: async () => stringify(await callbacks.list())
    }),
    worker_adopt: tool({
      description:
        'Attach an already-running terminal CLI agent (usually manually launched; see terminalAgents in worker_list) ' +
        'to an orchestration task as a worker. Does not restart the terminal or send a prompt; use worker_send next.',
      inputSchema: z.object({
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
      inputSchema: z.object({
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
        'Returns the finished dispatch, all settled targets, still-running dispatch ids and messages. ' +
        'After handling the result, call worker_wait again with the remaining running ids (or omit targets). ' +
        'A completed dispatch still has a live terminal process unless processEndedAt is set.',
      inputSchema: z.object({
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
      execute: async (input) => stringify(await callbacks.wait(input))
    }),
    worker_send: tool({
      description:
        'Send a message / follow-up instruction into a worker terminal. Works while the worker is running, ' +
        'and also on a completed dispatch as long as its terminal process is still alive: that reopens the dispatch ' +
        'for another round (use worker_wait again to collect the new result).',
      inputSchema: z.object({
        dispatchId: z.string(),
        message: z.string()
      }),
      execute: async (input) => stringify(await callbacks.send(input))
    }),
    worker_stop: tool({
      description:
        'Cancel a running worker round and stop its terminal process. Also stops the terminal process of a completed worker.',
      inputSchema: z.object({ dispatchId: z.string() }),
      execute: async (input) => stringify(await callbacks.stop(input))
    }),
    worker_agents: tool({
      description: 'List available CLI agent types and whether they are installed on this machine.',
      inputSchema: z.object({}),
      execute: async () => stringify(await callbacks.agents())
    })
  }
}

/** hosted HTTP MCP 用的工具描述（同一份 worker_* 定义转换而来，避免内置 / 外部两套 schema） */
export interface HostedOrchestrationTool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  execute(input: unknown): Promise<string>
}

export async function buildOrchestrationHostedTools(
  callbacks: OrchestrationToolCallbacks
): Promise<HostedOrchestrationTool[]> {
  const tools = buildOrchestrationTools(callbacks)
  const out: HostedOrchestrationTool[] = []
  for (const [name, entry] of Object.entries(tools)) {
    const candidate = entry as {
      description?: string
      inputSchema?: Parameters<typeof asSchema>[0]
      execute?: (input: unknown, options: unknown) => unknown
    }
    if (!candidate.description || !candidate.inputSchema || typeof candidate.execute !== 'function') continue
    const json = (await asSchema(candidate.inputSchema).jsonSchema) as Record<string, unknown>
    const run = candidate.execute
    out.push({
      name,
      description: candidate.description,
      inputSchema: json,
      execute: async (input) => {
        const value = await run(input, { toolCallId: `mcp-${name}`, messages: [] })
        return typeof value === 'string' ? value : stringify(value)
      }
    })
  }
  return out
}
