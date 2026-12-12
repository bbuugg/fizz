import { randomUUID } from 'node:crypto'
import { dynamicTool, jsonSchema } from 'ai'
import type { ClientToolSpec } from '@fizz/contracts/agent-api'
import type { AgentConfirmInput, AiPermissionMode } from '@fizz/contracts/types'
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
  invoke(name: string, input: unknown): Promise<unknown>
  releaseAll(): void
}

export function createClientToolGate(input: {
  run: ChatRun
  timeoutMs?: number
}): ClientToolGate {
  const timeoutMs = input.timeoutMs ?? CLIENT_TOOL_TIMEOUT_MS
  let closed = false
  let tail: Promise<unknown> | undefined
  const dispatch = (name: string, toolInput: unknown): Promise<unknown> => {
    if (closed) return Promise.reject(new Error('对话已结束，客户端工具调用被取消'))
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
    invoke: (name, toolInput) => {
      const run = tail ? tail.then(() => dispatch(name, toolInput)) : dispatch(name, toolInput)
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
    const invoke = (args: unknown) => gate.invoke(name, args)
    tools[name] = dynamicTool({
      description: spec.description || name,
      inputSchema: jsonSchema(inputSchema),
      execute: spec.mutating === true
        ? async (args: unknown, options: { toolCallId?: string } | undefined) => {
            const mode = approval.getPermissionMode?.() ?? approval.permissionMode ?? 'full'
            const denial = await denialFor(name, args, options?.toolCallId ?? '', approval, mode)
            return denial ?? invoke(args)
          }
        : async (args: unknown) => invoke(args)
    })
  }
  return tools
}
