/** Streamable HTTP 的无状态模式：只接受 POST，不保留 SSE 连接。调用时重新校验授权。 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { HISTORY_CHARACTER_LIMIT, HISTORY_QUERY_LIMIT, type HistoryLookupUsage } from '@fizz/contracts/types'
import { historyInputSchema, historyTools, recordLookup, type HistoryEntry } from './history'

export interface HistoryTurn extends HistoryLookupUsage {
  evidence(): readonly HistoryEntry[] | undefined
}

export async function historyMcpResponse(request: Request, current: () => HistoryTurn | undefined): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { Allow: 'POST' } })
  const server = new McpServer({ name: 'fizz-history', version: '1.0.0' })
  const { read_handoff_history: tool } = historyTools(() => {
    const entries = current()?.evidence()
    if (!entries) throw new Error('History unavailable')
    return entries
  })
  server.registerTool('read_handoff_history', {
    description: tool.description, inputSchema: historyInputSchema, annotations: { readOnlyHint: true, openWorldHint: false }
  }, args => {
    const turn = current()
    const failure = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] })
    if (!turn) return failure('History unavailable')
    if (turn.queries >= HISTORY_QUERY_LIMIT || turn.characters >= HISTORY_CHARACTER_LIMIT) return failure('History query budget exhausted')
    try {
      const result = tool.execute(args)
      const text = JSON.stringify(result)
      if (text.length > HISTORY_CHARACTER_LIMIT - turn.characters) return failure('Reduce limit to fit remaining history budget')
      recordLookup(turn, args.action, result, text.length)
      if (turn.queries >= HISTORY_QUERY_LIMIT || turn.characters >= HISTORY_CHARACTER_LIMIT) turn.exhausted = true
      return { content: [{ type: 'text' as const, text }] }
    } catch {
      return failure('History unavailable')
    }
  })
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  try {
    await server.connect(transport)
    return await transport.handleRequest(request)
  } finally {
    await server.close()
  }
}
