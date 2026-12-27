/**
 * 内置信令监听服务：在 Fizz 进程内另起一个独立端口的 WebSocket 服务，
 * 协议与外部信令服务器（`signaling-server/server.mjs`）一致，开启后无需单独部署。
 *
 * 房间逻辑直接复用 `MeetingHub`（带 `room` 参数的连接），无 `room` 的连接按
 * `shared/protocol.ts` 的 `list-rooms` 扩展返回房间列表；token 校验在握手阶段完成。
 * 生命周期与插件运行时一致：`apply` 启动，返回的 disposer 在配置变更 / 停用 / 卸载时关闭。
 */
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import { WebSocketServer, type WebSocket } from 'ws'
import { MeetingHub, type HubConnection } from './hub'
import {
  LIST_ROOMS_REQUEST,
  LIST_ROOMS_RESPONSE,
  MAX_SIGNAL_FRAME_BYTES,
  parseJsonObject,
  type IceServerConfig
} from '../shared/protocol'

export interface EmbeddedSignalingOptions {
  host: string
  port: number
  token: string
  iceServers: IceServerConfig[]
  maxRoomSize: number
  /** 最大同时房间总数（0 = 不限） */
  maxRooms?: number
  /** 是否允许无 room 参数连接通过 list-rooms 查询房间列表（默认 true） */
  roomListEnabled?: boolean
  logger?: { warn: (...args: unknown[]) => void }
}

export interface EmbeddedSignalingHandle {
  host: string
  port: number
  close(): Promise<void>
}

interface TrackedSocket extends WebSocket {
  isAlive?: boolean
}

const WS_OPEN = 1
const HEARTBEAT_MS = 30_000

/** 从升级请求 URL 提取房间连接参数（房间号 / 昵称 / 密码，与外部信令服务器保持一致） */
export function buildRoomConnectionQuery(url: URL): Record<string, string> {
  return {
    room: url.searchParams.get('room') ?? '',
    name: url.searchParams.get('name') ?? '',
    password: url.searchParams.get('password') ?? ''
  }
}

function rejectUpgrade(socket: Duplex, status: number, text: string): void {
  try {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  } catch {
    // 忽略
  }
  socket.destroy()
}

function rawToText(data: unknown): string {
  if (typeof data === 'string') return data
  if (Buffer.isBuffer(data)) return data.toString('utf8')
  if (Array.isArray(data)) return Buffer.concat(data).toString('utf8')
  if (data instanceof ArrayBuffer) return Buffer.from(data).toString('utf8')
  return String(data)
}

export async function startEmbeddedSignalingServer(
  options: EmbeddedSignalingOptions
): Promise<EmbeddedSignalingHandle> {
  const watchSockets = new Set<TrackedSocket>()
  const broadcastRooms = (rooms: ReturnType<MeetingHub['listRooms']>): void => {
    if (watchSockets.size === 0) return
    const payload = JSON.stringify({
      type: LIST_ROOMS_RESPONSE,
      rooms,
      maxRoomSize: options.maxRoomSize
    })
    for (const ws of watchSockets) {
      if (ws.readyState !== WS_OPEN) continue
      try {
        ws.send(payload)
      } catch {
        // 连接正在关闭
      }
    }
  }
  const hub = new MeetingHub({
    iceServers: options.iceServers,
    maxRoomSize: options.maxRoomSize,
    maxRooms: options.maxRooms,
    onRoomsChanged: broadcastRooms
  })
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_SIGNAL_FRAME_BYTES })

  const sendJson = (ws: TrackedSocket, payload: Record<string, unknown>): void => {
    if (ws.readyState !== WS_OPEN) return
    try {
      ws.send(JSON.stringify(payload))
    } catch {
      // 连接正在关闭
    }
  }

  /** 仅查询房间列表的连接（不带 room 参数）；发出 list-rooms 后保持连接即可收到房间变化推送 */
  const handleListSocket = (ws: TrackedSocket): void => {
    ws.on('close', () => {
      watchSockets.delete(ws)
    })
    ws.on('message', (raw: unknown) => {
      ws.isAlive = true
      const msg = parseJsonObject(rawToText(raw))
      if (!msg || typeof msg.type !== 'string') return
      if (msg.type === 'ping') {
        sendJson(ws, { type: 'pong', at: Date.now() })
        return
      }
      if (msg.type === LIST_ROOMS_REQUEST) {
        if (options.roomListEnabled === false) {
          sendJson(ws, { type: 'error', message: '房间列表已关闭，请直接输入房间号加入' })
          return
        }
        watchSockets.add(ws)
        sendJson(ws, {
          type: LIST_ROOMS_RESPONSE,
          rooms: hub.listRooms(),
          maxRoomSize: options.maxRoomSize
        })
        return
      }
      sendJson(ws, { type: 'error', message: '缺少 room 参数，无法加入房间' })
    })
  }

  const handleSocket = (ws: TrackedSocket, url: URL): void => {
    ws.isAlive = true
    ws.on('pong', () => {
      ws.isAlive = true
    })
    ws.on('error', () => undefined)
    const roomParam = url.searchParams.get('room')
    if (roomParam === null) {
      handleListSocket(ws)
      return
    }
    const conn: HubConnection = {
      query: buildRoomConnectionQuery(url),
      send(data) {
        if (ws.readyState === WS_OPEN) ws.send(data)
      },
      onMessage(cb) {
        const handler = (raw: unknown): void => {
          cb(rawToText(raw))
        }
        ws.on('message', handler)
        return () => ws.off('message', handler)
      },
      onClose(cb) {
        const handler = (): void => {
          cb()
        }
        ws.on('close', handler)
        return () => ws.off('close', handler)
      },
      close(code, reason) {
        try {
          ws.close(code, reason)
        } catch {
          // 已关闭
        }
      }
    }
    hub.handleConnection(conn)
  }

  const httpServer = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && (req.url === '/healthz' || req.url === '/health')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ ok: true, rooms: hub.listRooms().length }))
      return
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Fizz meet signaling server. Connect via WebSocket at /ws\n')
  })

  httpServer.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    let url: URL
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
    } catch {
      rejectUpgrade(socket, 400, 'Bad Request')
      return
    }
    if (url.pathname !== '/' && url.pathname !== '/ws') {
      rejectUpgrade(socket, 404, 'Not Found')
      return
    }
    if (options.token && url.searchParams.get('token') !== options.token) {
      rejectUpgrade(socket, 401, 'Unauthorized')
      return
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      handleSocket(ws as TrackedSocket, url)
    })
  })

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      const ws = client as TrackedSocket
      if (ws.isAlive === false) {
        ws.terminate()
        continue
      }
      ws.isAlive = false
      try {
        ws.ping()
      } catch {
        // 忽略
      }
    }
  }, HEARTBEAT_MS)

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error): void => {
        httpServer.off('listening', onListening)
        reject(err)
      }
      const onListening = (): void => {
        httpServer.off('error', onError)
        resolve()
      }
      httpServer.once('error', onError)
      httpServer.once('listening', onListening)
      httpServer.listen(options.port, options.host)
    })
  } catch (err) {
    clearInterval(heartbeat)
    wss.close()
    throw err
  }
  httpServer.on('error', (err) => {
    (options.logger ?? console).warn('[meet] 内置信令服务运行错误：', err)
  })

  const address = httpServer.address()
  const actualPort = typeof address === 'object' && address ? address.port : options.port
  let closed = false

  return {
    host: options.host,
    port: actualPort,
    async close() {
      if (closed) return
      closed = true
      clearInterval(heartbeat)
      for (const client of wss.clients) {
        try {
          client.terminate()
        } catch {
          // 忽略
        }
      }
      wss.close()
      const server = httpServer as unknown as { closeAllConnections?: () => void }
      try {
        server.closeAllConnections?.()
      } catch {
        // 忽略
      }
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve())
      })
    }
  }
}
