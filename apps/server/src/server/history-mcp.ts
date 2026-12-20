/** 独立服务与桌面内部端口共用，仅分派本机 MCP 请求，不经过对浏览器开放的应用路由。 */
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { getRequestListener } from '@hono/node-server'
import { acpHistoryAccess, setAcpHistoryEndpoint } from '@fizz/acp'
import { historyMcpResponse } from '@fizz/mcp'
import { domain } from './state'

const path = '/_fizz/mcp/history'

export function attachHistoryMcp(server: Server): void {
  setAcpHistoryEndpoint(() => {
    const address = server.address()
    if (!address || typeof address === 'string' || !domain.getHistoryMcp().acp) return
    const host = address.address === '::1' || address.address === '::' ? '[::1]'
      : address.address === '0.0.0.0' || address.address === '127.0.0.1' ? '127.0.0.1' : undefined
    if (host) return `http://${host}:${address.port}${path}`
  })
  server.once('close', () => setAcpHistoryEndpoint())
}

export function handleHistoryMcp(req: IncomingMessage, res: ServerResponse): boolean {
  if (req.url !== path) return false
  const ip = req.socket.remoteAddress
  const authorization = req.headers.authorization ?? ''
  const access = acpHistoryAccess(authorization)
  if (!access || req.headers.origin || (ip !== '127.0.0.1' && ip !== '::1' && ip !== '::ffff:127.0.0.1')) {
    res.writeHead(403).end()
    return true
  }
  if (req.method === 'POST' && !(Number(req.headers['content-length']) <= 32768)) {
    res.writeHead(413).end()
    return true
  }
  const listener = getRequestListener(request => historyMcpResponse(request, () => {
    const turn = acpHistoryAccess(authorization)?.turn
    return turn === access.turn ? turn : undefined
  }))
  void listener(req, res)
  return true
}
