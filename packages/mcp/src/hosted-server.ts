/**
 * 内置工具的 Streamable HTTP MCP 入口。
 *
 * 与 `history-server.ts` 同构的「无状态、每次 POST 现建现关」模式：托管方在请求入口
 * 做好回环 / Origin / Bearer 鉴权后，把这次请求可用的工具表传进来；SDK 负责协议协商、
 * tools/list 与 tools/call。工具执行异常按 MCP `isError` 结果返回，不把内部堆栈发给外部 Agent。
 *
 * 走 `McpServer` 的高层实例，但工具请求处理器直接挂在它暴露的底层 `server` 上：
 * 内置浏览器要原样托管最新 `@playwright/mcp` 的 JSON Schema 工具（`inputSchema` 不做
 * Zod 转译，升级即兼容），还要把 image 等富内容块原样回给外部 Agent。
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type CallToolResult,
  type Tool
} from '@modelcontextprotocol/sdk/types.js'
import { toJSONSchema } from 'zod'
import type { AnySchema } from '@modelcontextprotocol/sdk/server/zod-compat.js'
import type { McpContentPart, McpToolDefinition } from './types'

export type HostedMcpAnnotations = NonNullable<McpToolDefinition['annotations']>

/** 工具返回值：纯文本，或带图片等富内容块的结果（按 MCP content 原样回传）。 */
export type HostedMcpResult =
  | string
  | {
      content: McpContentPart[]
      isError?: boolean
    }

export interface HostedMcpTool {
  description: string
  /** Zod schema（旧内置工具）或原始 JSON Schema（上游 MCP 工具透传） */
  inputSchema: AnySchema | Record<string, unknown>
  annotations?: HostedMcpAnnotations
  execute(
    input: unknown,
    options?: { abortSignal?: AbortSignal }
  ): Promise<HostedMcpResult> | HostedMcpResult
}

export interface HostedMcpServerOptions {
  name: string
  version: string
  /** 初始化响应里的 MCP instructions（是否展示给模型由客户端决定） */
  instructions?: string
  tools: Record<string, HostedMcpTool>
}

function isZodSchema(schema: unknown): boolean {
  // 只认真正的 Zod 实例（v4 是 `_zod`，v3 是 `_def`）。**不能看 `~standard`**：
  // AI SDK 的 `asSchema(...).jsonSchema` 会在普通 JSON Schema 上挂一个不可枚举的
  // `~standard`，误判后交给 `toJSONSchema` 会让 tools/list 直接抛 -32603，外部 Agent
  // 拿不到任何工具（fizz-workers 曾因此整组消失）。
  return (
    !!schema &&
    typeof schema === 'object' &&
    ('_zod' in schema || '_def' in schema)
  )
}

function resolveInputSchema(schema: HostedMcpTool['inputSchema']): Tool['inputSchema'] {
  if (!isZodSchema(schema)) return schema as Tool['inputSchema']
  const json = toJSONSchema(schema as unknown as Parameters<typeof toJSONSchema>[0], {
    unrepresentable: 'any'
  }) as Record<string, unknown>
  delete json.$schema
  return json as Tool['inputSchema']
}

/** 连接断开（request.signal）或协议取消（extra.signal）任一发生都要停掉正在等/跑的工具 */
function combineSignals(...signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const active = signals.filter((signal): signal is AbortSignal => signal !== undefined)
  if (active.length === 0) return undefined
  if (active.length === 1) return active[0]
  return AbortSignal.any(active)
}

async function callToolResult(
  tool: HostedMcpTool,
  input: unknown,
  abortSignal?: AbortSignal
): Promise<CallToolResult> {
  try {
    const result = await tool.execute(input, abortSignal ? { abortSignal } : undefined)
    if (typeof result === 'string') {
      return { content: [{ type: 'text', text: result }] }
    }
    return {
      ...(result.isError ? { isError: true } : {}),
      content: result.content as CallToolResult['content']
    }
  } catch (error) {
    return {
      isError: true,
      content: [{
        type: 'text',
        text: error instanceof Error ? error.message : String(error)
      }]
    }
  }
}

export async function hostedMcpResponse(
  request: Request,
  options: HostedMcpServerOptions
): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers: { Allow: 'POST' } })
  }
  const mcpServer = new McpServer(
    { name: options.name, version: options.version },
    options.instructions ? { instructions: options.instructions } : undefined
  )
  // 不调用 registerTool（它只接受 Zod schema 并会转译），直接注册原样透传 JSON Schema 的处理器。
  mcpServer.server.registerCapabilities({ tools: {} })
  mcpServer.server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: Object.entries(options.tools).map(([name, tool]) => ({
      name,
      description: tool.description,
      inputSchema: resolveInputSchema(tool.inputSchema),
      ...(tool.annotations ? { annotations: tool.annotations } : {})
    }))
  }))
  const requestSignal = request.signal
  mcpServer.server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const tool = options.tools[request.params.name]
    if (!tool) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Unknown tool: ${request.params.name}` }]
      }
    }
    return callToolResult(
      tool,
      request.params.arguments ?? {},
      combineSignals(requestSignal, extra.signal)
    )
  })
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true
  })
  try {
    await mcpServer.connect(transport)
    return await transport.handleRequest(request)
  } finally {
    await mcpServer.close()
  }
}
