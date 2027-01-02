/**
 * 内置浏览器的 Streamable HTTP MCP 出口：`/_fizz/mcp/browser`。
 *
 * 外部 ACP Agent 在会话里启用浏览器后，会拿到一个带随机 Bearer token 的 `fizz-browser`
 * HTTP MCP server。这里按 token 反查它绑定的 conversationId，再复用内置 Agent 同一套
 * 浏览器会话（`agent-browser:<conversationId>`）与工具执行层，所以外部 Agent 的操作和
 * Fizz 浏览器面板看到的是同一个浏览器。
 *
 * 工具清单与 schema 来自最新 `@playwright/mcp`（经 `@fizz/tools` 的桥接动态给出，拉不起来
 * 时回退内置手写工具），图片等富内容块原样透传给外部 Agent。
 *
 * 安全约束与 `history-mcp.ts` 一致：只接受本机回环、拒绝带 Origin 的请求、Bearer 必须
 * 对应仍存活的 ACP 会话；工具执行时再按当前会话的浏览器开关 / 运行时安装状态 / 当前轮次
 * 复核（会话落库前 MCP client 也可能先来 tools/list，那时只需要能列出工具）。
 */
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { getRequestListener } from '@hono/node-server'
import { acpBrowserAccess, setAcpBrowserEndpoint } from '@fizz/acp'
import { DEFAULT_BROWSER_SETTINGS } from '@fizz/workspace/browser-types'
import { hostedMcpResponse, type HostedMcpResult, type HostedMcpTool } from '@fizz/mcp'
import {
  browserRuntimeInfo,
  listBrowserMcpTools,
  resolveBrowserChannel,
  type BrowserToolOptions,
  type BrowserToolResult
} from '@fizz/tools'
import { browserMarkdownTool } from './image-tools'
import { domain, emitServerEvent } from './state'
import { appLog } from '@fizz/workspace'

const path = '/_fizz/mcp/browser'

type BrowserAccess = NonNullable<ReturnType<typeof acpBrowserAccess>>

function gateError(access: BrowserAccess): string | undefined {
  if (!access.active) return '浏览器工具只能在当前对话轮次进行中调用。'
  const conversation = domain.getConversation(access.conversationId)
  if (!conversation) return '会话不存在或已删除。'
  const settings = conversation.browserSettings ?? DEFAULT_BROWSER_SETTINGS
  if (!settings.enabled) return '当前会话未开启浏览器工具：请先在输入框上方打开浏览器开关。'
  if (!browserRuntimeInfo().installed) return '内置浏览器尚未安装：请到「设置 → 浏览器」安装后再试。'
  return undefined
}

function toHostedResult(result: BrowserToolResult): HostedMcpResult {
  if (typeof result === 'string') return result
  return { content: result.content }
}

/**
 * 与前端 `isFizzBrowserToolName` 同口径：只有真正动浏览器的工具才触发自动出面版，
 * `browser_close` 关掉会话不该反过来弹面板。
 */
function shouldNotifyBrowserActive(toolName: string): boolean {
  return toolName.startsWith('browser_') && toolName !== 'browser_close'
}

export async function browserMcpResponse(request: Request, resolveAccess: () => BrowserAccess | undefined): Promise<Response> {
  const access = resolveAccess()
  if (!access) return new Response(null, { status: 403 })
  const opts: BrowserToolOptions = {
    channel: resolveBrowserChannel,
    conversationId: access.conversationId,
    workspacePath: () => {
      const conversation = domain.getConversation(access.conversationId)
      if (!conversation) return undefined
      const workspace = domain.getWorkspace(conversation.workspaceId)
      // 远端工作区的 path 是远端 POSIX 路径，不能拿来在本机落截图。
      return workspace && !workspace.remote ? workspace.path : undefined
    }
  }
  const { tools: definitions, errors } = await listBrowserMcpTools(opts)
  if (errors.length > 0) {
    console.warn(`[browser-mcp] falling back to built-in browser tools:\n${errors.join('\n')}`)
    appLog.warn(
      'browser',
      '[browser-mcp] 内置浏览器 MCP 工具清单回退为手写工具集',
      errors.join('\n')
    )
  }
  const tools: Record<string, HostedMcpTool> = Object.fromEntries(
    (definitions.length ? [...definitions, browserMarkdownTool(access.conversationId)] : []).map((def) => [
      def.name,
      {
        description: def.description,
        inputSchema: def.inputSchema as HostedMcpTool['inputSchema'],
        annotations: 'annotations' in def ? def.annotations ?? { openWorldHint: true } : { openWorldHint: false },
        execute: async (
          input: unknown,
          options?: { abortSignal?: AbortSignal }
        ): Promise<HostedMcpResult> => {
          const current = resolveAccess()
          if (!current || current.conversationId !== access.conversationId || !access.turnId || current.turnId !== access.turnId) {
            throw new Error('浏览器工具只能在发起请求的对话轮次进行中调用。')
          }
          const error = gateError(current)
          if (error) throw new Error(error)
          const result = await def.execute(input, options)
          if (shouldNotifyBrowserActive(def.name)) {
            emitServerEvent({ type: 'browser:active', conversationId: access.conversationId })
          }
          return toHostedResult(result)
        }
      } satisfies HostedMcpTool
    ])
  )
  return hostedMcpResponse(request, { name: 'fizz-browser', version: '1.0.0', tools })
}

export function attachBrowserMcp(server: Server): void {
  setAcpBrowserEndpoint(() => {
    const address = server.address()
    if (!address || typeof address === 'string') return
    const host = address.address === '::1' || address.address === '::' ? '[::1]'
      : address.address === '0.0.0.0' || address.address === '127.0.0.1' ? '127.0.0.1' : undefined
    if (host) return `http://${host}:${address.port}${path}`
  })
  server.once('close', () => setAcpBrowserEndpoint())
}

export function handleBrowserMcp(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.url !== path) return false
  const ip = req.socket.remoteAddress
  const authorization = req.headers.authorization ?? ''
  const access = acpBrowserAccess(authorization)
  if (!access || req.headers.origin || (ip !== '127.0.0.1' && ip !== '::1' && ip !== '::ffff:127.0.0.1')) {
    res.writeHead(403).end()
    return true
  }
  if (req.method === 'POST' && !(Number(req.headers['content-length']) <= 65536)) {
    res.writeHead(413).end()
    return true
  }
  const listener = getRequestListener(request => browserMcpResponse(request, () => acpBrowserAccess(authorization)))
  void listener(req, res)
  return true
}
