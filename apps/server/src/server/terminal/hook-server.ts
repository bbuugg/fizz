/**
 * 终端 CLI agent 的 hook 回调专用监听端口。
 *
 * 为什么不复用主服务端口：
 * - 桌面端是进程内后端，根本没有主监听端口（内部 WS server 是随机端口）；
 * - 同一台机器可能同时跑多个 Fizz 实例（dev + 安装版 / 多个部署），hook 子进程只认
 *   环境变量里的 URL，必须保证打到「启动它的那个实例」；
 * - 写死 7801 时，第二个实例的 hook 会打进第一个实例（token 对不上被 401 丢掉）。
 *
 * 所以每次启动都起一个只绑 `127.0.0.1` 的专用回调 listener：端口从基准端口（主服务
 * 端口 + 2，缺省 7803）开始试，被占用（EADDRINUSE）就往后延一个；`FIZZ_PUBLIC_HTTP_PORT`
 * 配了的话跳过它（7802 是容器型项目公网入口的惯例端口，不能抢）。实际端口登记进进程内
 * 的 hook 基址（`setTerminalHookBaseUrl`），终端启动时据此注入 `FIZZ_AGENT_HOOK_URL`。
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { appLog } from '@fizz/workspace'
import { setTerminalHookBaseUrl } from './agent-status'
import { handleAgentHookRequest } from './agent-hook-http'

const HOOK_HOST = '127.0.0.1'
/** 连续尝试多少个端口；都被占就交给系统分配（listen(0)） */
const MAX_PORT_ATTEMPTS = 50
/** 缺省基准端口：跳过主服务 7801 与容器公网入口惯例端口 7802 */
const DEFAULT_HOOK_PORT_BASE = 7803

export interface TerminalHookServer {
  port: number
  close(): Promise<void>
}

let active: TerminalHookServer | null = null

/** 基准端口：主服务端口 + 2，避开 7801（主服务）与 7802（容器型项目公网入口的惯例示例端口） */
function resolveBasePort(): number {
  const main = Number(process.env.FIZZ_PORT ?? 7801)
  return Number.isInteger(main) && main > 0 && main < 65533 ? main + 2 : DEFAULT_HOOK_PORT_BASE
}

/** 配了公网入口端口就先跳过它（它可能还没起来，不能等它 EADDRINUSE 再让） */
function reservedPorts(): Set<number> {
  const raw = Number(process.env.FIZZ_PUBLIC_HTTP_PORT?.trim())
  return Number.isInteger(raw) && raw > 0 && raw <= 65535 ? new Set([raw]) : new Set()
}

async function handleHookHttp(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const url = new URL(req.url ?? '/', `http://${HOOK_HOST}`)
    const match = /^\/api\/agent-hooks\/([^/]+)$/.exec(url.pathname)
    if (req.method !== 'POST' || !match) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array))
    }
    const headers = new Headers()
    for (const [key, value] of Object.entries(req.headers)) {
      if (typeof value === 'string') headers.set(key, value)
      else if (Array.isArray(value)) headers.set(key, value.join(', '))
    }
    const request = new Request(url.toString(), {
      method: 'POST',
      headers,
      body: Buffer.concat(chunks)
    })
    let terminalId = match[1]!
    try {
      terminalId = decodeURIComponent(terminalId)
    } catch {
      // 非法转义按原文处理（token 校验仍会兜底）
    }
    const response = await handleAgentHookRequest(terminalId, request)
    res.writeHead(response.status, Object.fromEntries(response.headers.entries()))
    res.end(Buffer.from(await response.arrayBuffer()))
  } catch (err) {
    if (!res.headersSent) {
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end(err instanceof Error ? err.message : 'agent hook handler failed')
    } else {
      res.end()
    }
  }
}

function createHookServer(): Server {
  return createServer((req, res) => {
    void handleHookHttp(req, res)
  })
}

/** 在指定端口监听；失败（EADDRINUSE 等）时 reject 原始错误，由调用方决定是否后延 */
function listenOn(server: Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error): void => {
      server.off('listening', onListening)
      reject(err)
    }
    const onListening = (): void => {
      server.off('error', onError)
      resolve((server.address() as AddressInfo).port)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, HOOK_HOST)
  })
}

export interface StartTerminalHookServerOptions {
  /** 起始端口（测试用；缺省取主服务端口 + 2） */
  basePort?: number
  /** 最多尝试多少个连续端口（测试用） */
  attempts?: number
}

/**
 * 启动终端 hook 回调端口并登记基址。幂等：已启动时直接返回现有实例。
 */
export async function startTerminalHookServer(
  options: StartTerminalHookServerOptions = {}
): Promise<TerminalHookServer> {
  if (active) return active
  const start = options.basePort ?? resolveBasePort()
  const attempts = Math.max(1, options.attempts ?? MAX_PORT_ATTEMPTS)
  const reserved = reservedPorts()
  let server: Server | undefined
  let port = 0
  for (let i = 0; i < attempts; i += 1) {
    const candidate = start + i
    if (candidate > 65535) break
    if (reserved.has(candidate)) continue
    const candidateServer = createHookServer()
    try {
      port = await listenOn(candidateServer, candidate)
      server = candidateServer
      break
    } catch (err) {
      candidateServer.close()
      if ((err as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw err
    }
  }
  if (!server) {
    // 连续端口都被占：交给系统挑一个空闲端口，保证 hook 通道一定有
    server = createHookServer()
    port = await listenOn(server, 0)
  }
  const baseUrl = `http://${HOOK_HOST}:${port}`
  setTerminalHookBaseUrl(baseUrl)
  // 地址同时打到控制台与应用日志（系统 → 应用日志页的「终端」Tab），方便对照终端 env 排查
  const shifted = port !== start ? `（基准端口 ${start} 不可用，已顺延到 ${port}）` : ''
  console.log(`[terminal-hook] 终端 agent hook 回调地址：${baseUrl}/api/agent-hooks/<terminalId>${shifted}`)
  appLog.info('terminal', `终端 agent hook 回调已监听：${baseUrl}`, `回调地址：${baseUrl}/api/agent-hooks/<terminalId>${shifted}`)
  const listening = server
  const instance: TerminalHookServer = {
    port,
    close: async () => {
      if (active === instance) {
        active = null
        setTerminalHookBaseUrl(null)
      }
      await new Promise<void>((resolve) => {
        listening.close(() => resolve())
        // 回调脚本的 keep-alive 连接不必等它自然超时
        listening.closeAllConnections?.()
      })
    }
  }
  active = instance
  return instance
}

/** 停掉当前 hook 回调端口（没启动时是 no-op） */
export function stopTerminalHookServer(): Promise<void> {
  return active ? active.close() : Promise.resolve()
}

export function getTerminalHookServerPort(): number | null {
  return active?.port ?? null
}
