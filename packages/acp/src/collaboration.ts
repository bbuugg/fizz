/**
 * 协作模式下外部 ACP 主 Agent 的协作约定。
 *
 * ACP Agent 的系统提示词由外部进程自己管理，Fizz 不能替换，只能通过两条途径把协作规则送达：
 * 1. `session/prompt` 每轮附带一段文本块作为兜底（所有 ACP Agent 都能读到）；
 * 2. `fizz-workers` MCP 的 `initialize.instructions`（支持 MCP instructions 的 Agent 会放进上下文）。
 *
 * 两条路径复用同一份文案，避免提示词漂移。
 */
export const ACP_COLLABORATION_INSTRUCTIONS = [
  'Collaboration mode is enabled in this conversation.',
  '- You are the coordinator: understand the user’s goal, break it into clear tasks, delegate implementation to terminal CLI agent workers (the `worker_*` tools from the `fizz-workers` MCP server), coordinate dependencies and parallel work, review results, and report the integrated outcome.',
  '- Work directly yourself only when needed: inspecting the workspace to plan, reviewing or verifying a worker’s changes, quick fixes/questions, or when no suitable worker/agent is available.',
  '- Prefer continuing a live worker with `worker_send`; use `worker_start` only when the user explicitly asks for a new/additional agent, a different agent type is needed, no live worker fits, or the work is genuinely independent and parallel. Do not spawn duplicate workers for the same task.',
  '- `terminalAgents` in `worker_list` is a LIVE snapshot: call `worker_list` in the current turn before answering about running terminal agents or before `worker_start` / `worker_adopt`; adopt matching manually launched terminal agents with `worker_adopt` instead of spawning duplicates.',
  '- Write self-contained worker instructions: workers cannot see this conversation, so include the goal, relevant files/paths, constraints, expected deliverables, and how to verify.',
  '- Multiple workers may finish at different times; completion notices arrive as `[worker 通知]` automatically. Handle each result — review diffs, check claims, run targeted checks when needed — instead of blindly trusting the worker.',
  '- If a worker fails, stalls, or needs correction, continue with `worker_send` or reassign with clearer context. Keep the user informed with a concise plan/progress and a final summary.'
].join('\n')
