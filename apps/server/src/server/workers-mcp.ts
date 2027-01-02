/**
 * 协作工具的 Streamable HTTP MCP 出口：`/_fizz/mcp/workers`。
 *
 * 外部 ACP Agent 开启会话协作后，会拿到一个带随机 Bearer token 的 `fizz-workers` HTTP
 * MCP server；工具定义与内置 Agent 的 `worker_*` 共用同一份（`buildOrchestrationTools`），
 * 执行仍落在服务端的编排层 / 终端会话上。
 *
 * 安全约束与 `browser-mcp.ts` 一致：仅本机回环、拒绝带 Origin 的请求、Bearer 必须对应
 * 存活 ACP 会话；执行时按当前会话协作开关 / 轮次 / 工作区复核。
 */
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { getRequestListener } from '@hono/node-server'
import {
  ACP_COLLABORATION_INSTRUCTIONS,
  acpWorkersAccess,
  setAcpWorkersEndpoint
} from '@fizz/acp'
import { hostedMcpResponse, type HostedMcpResult, type HostedMcpTool } from '@fizz/mcp'
import { buildOrchestrationHostedTools } from '@fizz/tools'
import { domain } from './state'
import { createOrchestrationToolCallbacks } from './orchestration'
import { findActiveByConversation } from './chat-run'

const path = '/_fizz/mcp/workers'

type WorkersAccess = NonNullable<ReturnType<typeof acpWorkersAccess>>

function gateError(access: WorkersAccess): string | undefined {
  if (!access.active) return '协作工具只能在当前对话轮次进行中调用。'
  const conversation = domain.getConversation(access.conversationId)
  if (!conversation) return '会话不存在或已删除。'
  if (conversation.collaborationEnabled !== true) {
    return '当前会话未开启协作工具：请先在输入框上方打开协作开关。'
  }
  const workspace = domain.getWorkspace(conversation.workspaceId)
  if (!workspace) return '会话所属工作区不存在。'
  if (workspace.remote) return '远端工作区暂不支持协作工具。'
  return undefined
}

export async function workersMcpResponse(
  request: Request,
  resolveAccess: () => WorkersAccess | undefined
): Promise<Response> {
  const access = resolveAccess()
  if (!access) return new Response(null, { status: 403 })
  const conversation = domain.getConversation(access.conversationId)
  if (!conversation) return new Response(null, { status: 404 })
  const definitions = await buildOrchestrationHostedTools(
    createOrchestrationToolCallbacks({
      conversationId: access.conversationId,
      workspaceId: conversation.workspaceId,
      getPermissionMode: () => findActiveByConversation(access.conversationId)?.permissionMode ?? 'readonly',
      requestConfirm: async (request) => {
        const run = findActiveByConversation(access.conversationId)
        return run?.requestConfirm ? run.requestConfirm(request) : false
      }
    })
  )
  const tools: Record<string, HostedMcpTool> = Object.fromEntries(
    definitions.map((def) => [
      def.name,
      {
        description: def.description,
        inputSchema: def.inputSchema as HostedMcpTool['inputSchema'],
        annotations: { openWorldHint: true },
        execute: async (
          input: unknown,
          options?: { abortSignal?: AbortSignal }
        ): Promise<HostedMcpResult> => {
          const current = resolveAccess()
          if (
            !current ||
            current.conversationId !== access.conversationId ||
            !access.turnId ||
            current.turnId !== access.turnId
          ) {
            throw new Error('协作工具只能在发起请求的对话轮次进行中调用。')
          }
          const error = gateError(current)
          if (error) throw error
          return await def.execute(input, options)
        }
      } satisfies HostedMcpTool
    ])
  )
  return hostedMcpResponse(request, {
    name: 'fizz-workers',
    version: '1.0.0',
    instructions: ACP_COLLABORATION_INSTRUCTIONS,
    tools
  })
}

export function attachWorkersMcp(server: Server): void {
  setAcpWorkersEndpoint(() => {
    const address = server.address()
    if (!address || typeof address === 'string') return
    const host = address.address === '::1' || address.address === '::'
      ? '[::1]'
      : address.address === '0.0.0.0' || address.address === '127.0.0.1'
        ? '127.0.0.1'
        : undefined
    if (host) return `http://${host}:${address.port}${path}`
  })
  server.once('close', () => setAcpWorkersEndpoint())
}

export function handleWorkersMcp(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.url !== path) return false
  const ip = req.socket.remoteAddress
  const authorization = req.headers.authorization ?? ''
  const access = acpWorkersAccess(authorization)
  if (!access || req.headers.origin || (ip !== '127.0.0.1' && ip !== '::1' && ip !== '::ffff:127.0.0.1')) {
    res.writeHead(403).end()
    return true
  }
  if (req.method === 'POST' && !(Number(req.headers['content-length']) <= 65536)) {
    res.writeHead(413).end()
    return true
  }
  const listener = getRequestListener((request) =>
    workersMcpResponse(request, () => acpWorkersAccess(authorization))
  )
  void listener(req, res)
  return true
}
