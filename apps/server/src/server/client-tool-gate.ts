import { randomUUID } from 'node:crypto'
import { defineTool as dynamicTool } from '@fizz/plugin'
import type { ClientToolSpec } from '@fizz/agent'
import type { AgentConfirmInput } from '@fizz/agent/types'
import type { AiPermissionMode } from '@fizz/workspace/model-settings'
import { emit, type ChatRun } from './chat-run'
import { pendingClientTools } from './state'

export const CLIENT_TOOL_TIMEOUT_MS = 60_000

export function releaseClientToolsFor(requestId: string, reason: string): void {
  for (const [id, entry] of [...pendingClientTools]) {
    if (entry.requestId !== requestId) continue
    pendingClientTools.delete(id)
    entry.resolve({ ok: false, error: reason })
  }
}

export interface ClientToolGate {
  /** authorization 在出队时裁决，不能在排队前缓存权限结论。 */
  invoke(name: string, input: unknown, authorization?: { approval: ClientToolApproval; toolCallId: string }): Promise<unknown>
  releaseAll(): void
}

export function createClientToolGate(input: {
  run: ChatRun
  timeoutMs?: number
}): ClientToolGate {
  const timeoutMs = input.timeoutMs ?? CLIENT_TOOL_TIMEOUT_MS
  let closed = false
  let tail: Promise<unknown> | undefined
  const dispatch = async (
    name: string,
    toolInput: unknown,
    authorization?: { approval: ClientToolApproval; toolCallId: string }
  ): Promise<unknown> => {
    if (closed) throw new Error('对话已结束，客户端工具调用被取消')
    if (authorization) {
      const { approval, toolCallId } = authorization
      let confirmed = false
      for (;;) {
        const mode = approval.getPermissionMode?.() ?? approval.permissionMode ?? 'full'
        if (mode === 'full' || (mode === 'confirm' && confirmed)) break
        const denial = await denialFor(name, toolInput, toolCallId, approval, mode)
        if (denial) return denial
        // 审批可能等很久：同意后重新现取档位，readonly 仍须拒绝。
        confirmed = true
      }
    }
    // 等审批期间可能整轮已结束，不能再登记或下发客户端调用。
    if (closed) throw new Error('对话已结束，客户端工具调用被取消')
    const callId = randomUUID()
    return new Promise((resolve, reject) => {
      let settled = false
      const settle = (payload: { ok: boolean; result?: unknown; error?: string }): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        pendingClientTools.delete(callId)
        // 超时/结束时同步撤销客户端等待和队列，不能只释放服务端 pending。
        if (!payload.ok) emit(input.run, { type: 'client-tool-cancel', requestId: input.run.requestId, clientToolCallId: callId })
        if (payload.ok) resolve(payload.result ?? '（无返回值）')
        else reject(new Error(payload.error || '客户端工具执行失败'))
      }
      const timer = setTimeout(() => {
        settle({ ok: false, error: `客户端工具「${name}」调用超时` })
      }, timeoutMs)
      timer.unref?.()
      try {
        pendingClientTools.set(callId, { requestId: input.run.requestId, resolve: settle })
        emit(input.run, {
          type: 'client-tool-call',
          requestId: input.run.requestId,
          clientToolCallId: callId,
          clientToolName: name,
          clientToolInput: toolInput ?? null,
          clientToolDeadline: Date.now() + timeoutMs
        })
      } catch (error) {
        settle({ ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    })
  }
  return {
    // 服务端先串行下发，避免客户端串行排队吃掉后续调用的 60s 执行预算。
    invoke: (name, toolInput, authorization) => {
      const next = () => dispatch(name, toolInput, authorization)
      const run = tail ? tail.then(next) : next()
      tail = run.catch(() => undefined)
      return run
    },
    releaseAll: () => {
      closed = true
      releaseClientToolsFor(input.run.requestId, '对话已结束，客户端工具调用被取消')
    }
  }
}

export interface ClientToolApproval {
  permissionMode?: AiPermissionMode
  getPermissionMode?: () => AiPermissionMode
  requestConfirm?: (req: AgentConfirmInput) => Promise<boolean>
}

function describeClientToolCall(name: string, input: unknown): string {
  const args = (input ?? {}) as Record<string, unknown>
  if (typeof args.command === 'string' && args.command.trim()) return `在终端执行：${args.command}`
  if (typeof args.keys === 'string' && args.keys.trim()) return `向终端发送按键：${args.keys}`
  let body: string
  try {
    body = JSON.stringify(input ?? {})
  } catch {
    body = '(入参无法序列化)'
  }
  if (body.length > 300) body = `${body.slice(0, 300)}…`
  return `${name}${body}`
}

async function denialFor(
  name: string,
  args: unknown,
  toolCallId: string,
  approval: ClientToolApproval,
  mode: AiPermissionMode
): Promise<string | null> {
  if (mode === 'readonly') {
    return `当前是只读模式：已拒绝调用「${name}」（它会改动终端状态）。请将权限切换为确认模式或完全访问后再试。`
  }
  if (mode !== 'confirm') return null
  if (!approval.requestConfirm) return `「${name}」需要用户确认，但当前没有可用的确认通道，已取消这次调用。`
  const approved = await approval.requestConfirm({
    toolCallId,
    toolName: name,
    command: describeClientToolCall(name, args)
  })
  return approved ? null : `用户拒绝了这次调用：未执行「${name}」。`
}

export function buildClientToolset(
  specs: readonly ClientToolSpec[],
  gate: ClientToolGate,
  approval: ClientToolApproval = {}
): Record<string, unknown> {
  const tools: Record<string, unknown> = {}
  for (const spec of specs) {
    const name = spec.name?.trim()
    if (!name || !/^[\w-]{1,80}$/.test(name) || tools[name]) continue
    const inputSchema = spec.inputSchema && typeof spec.inputSchema === 'object' && !Array.isArray(spec.inputSchema)
      ? spec.inputSchema
      : { type: 'object', properties: {} }
    tools[name] = dynamicTool({
      description: spec.description || name,
      parameters: inputSchema,
      execute: async (args: unknown, options: { toolCallId?: string } | undefined) =>
        spec.mutating === true
          ? gate.invoke(name, args, { approval, toolCallId: options?.toolCallId ?? '' })
          : gate.invoke(name, args)
    })
  }
  return tools
}
