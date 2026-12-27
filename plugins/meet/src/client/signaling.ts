/**
 * 外部信令服务器的浏览器侧连接助手（仅前端用）。
 *
 * - `createBrowserMeetingSocket`：把原生 `WebSocket` 包装成 `rtc-client` 需要的最小
 *   `MeetingSocket` 接口，供外部模式替代宿主 `ctx.openSocket`；
 * - `watchSignalingRooms`：在大厅查询外部服务器的房间列表并持续订阅推送。协议是连接后发一条
 *   `{ type: 'list-rooms' }`（见 `shared/protocol.ts`），服务器回 `rooms` 后保持连接，
 *   房间新建 / 人数变化 / 回收都会继续推送 `rooms`；不支持或断线时回调错误并按间隔重连。
 */
import type { MeetingSocket } from '../shared/rtc-client'
import {
  LIST_ROOMS_REQUEST,
  parseJsonObject,
  parseRoomListResponse,
  type RoomSummary
} from '../shared/protocol'

/** 把外部 URL 的 WebSocket 包装成会议客户端需要的连接对象 */
export function createBrowserMeetingSocket(url: string): MeetingSocket {
  const ws = new WebSocket(url)
  ws.binaryType = 'arraybuffer'
  return {
    send(data) {
      // 运行时透传 string / ArrayBuffer / Uint8Array；类型上收敛以避开 TS 的 SharedArrayBuffer 分支
      ws.send(data as string | ArrayBuffer)
    },
    onMessage(cb) {
      const handler = (event: MessageEvent): void => {
        cb(event.data, typeof event.data !== 'string')
      }
      ws.addEventListener('message', handler)
      return () => ws.removeEventListener('message', handler)
    },
    onClose(cb) {
      const handler = (event: CloseEvent): void => {
        if (event.reason) {
          cb(event.reason)
          return
        }
        // 连接被拒绝 / 服务器不可达时 reason 为空，用关闭码帮助排查
        cb(event.code && event.code !== 1000 && event.code !== 1005 ? `code ${event.code}` : undefined)
      }
      ws.addEventListener('close', handler)
      return () => ws.removeEventListener('close', handler)
    },
    close() {
      ws.close()
    }
  }
}

export interface ExternalRoomList {
  rooms: RoomSummary[]
  maxRoomSize?: number
}

export interface WatchSignalingRoomsOptions {
  onRooms: (data: ExternalRoomList) => void
  onError?: (message: string) => void
  /** 断线重连间隔（毫秒），默认 3000 */
  reconnectMs?: number
}

export interface SignalingRoomsWatch {
  /** 立刻重新请求一次房间列表（连接未就绪时立即重连） */
  refresh(): void
  close(): void
}

/**
 * 订阅外部信令服务器的房间列表：保持一条无 `room` 参数的 WS 连接，先发 `list-rooms`
 * 拿到当前列表，之后接收服务器主动推送的 `rooms`（房间新建 / 人数变化 / 回收）。
 * 连接断开后自动重连（重连成功会重新请求一次列表）。
 */
export function watchSignalingRooms(
  url: string,
  options: WatchSignalingRoomsOptions
): SignalingRoomsWatch {
  const reconnectMs = options.reconnectMs ?? 3000
  let closed = false
  let socket: WebSocket | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null

  const clearReconnect = (): void => {
    if (reconnectTimer !== null) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }
  }

  const scheduleReconnect = (): void => {
    if (closed || reconnectTimer !== null) return
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null
      connect()
    }, reconnectMs)
  }

  const connect = (): void => {
    if (closed) return
    clearReconnect()
    let ws: WebSocket
    try {
      ws = new WebSocket(url)
    } catch (err) {
      options.onError?.(err instanceof Error ? err.message : String(err))
      scheduleReconnect()
      return
    }
    socket = ws
    ws.binaryType = 'arraybuffer'
    let errorReported = false
    const report = (message: string): void => {
      if (errorReported) return
      errorReported = true
      options.onError?.(message)
    }
    const request = (): void => {
      try {
        ws.send(JSON.stringify({ type: LIST_ROOMS_REQUEST }))
      } catch {
        report('房间列表请求发送失败')
      }
    }
    ws.addEventListener('open', () => {
      if (closed || socket !== ws) return
      request()
    })
    ws.addEventListener('message', (event) => {
      if (closed || socket !== ws) return
      if (typeof event.data !== 'string') return
      const msg = parseJsonObject(event.data)
      if (!msg) return
      if (msg.type === 'error') {
        report(typeof msg.message === 'string' ? msg.message : '服务器拒绝请求')
        return
      }
      const parsed = parseRoomListResponse(msg)
      if (parsed) options.onRooms(parsed)
    })
    ws.addEventListener('error', () => {
      if (closed || socket !== ws) return
      report('无法连接信令服务器')
    })
    ws.addEventListener('close', () => {
      if (closed || socket !== ws) return
      socket = null
      report('信令连接已断开')
      scheduleReconnect()
    })
  }

  const refresh = (): void => {
    if (closed) return
    const ws = socket
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        ws.send(JSON.stringify({ type: LIST_ROOMS_REQUEST }))
      } catch {
        // 连接正在关闭：等 close 事件重连
      }
      return
    }
    if (ws && ws.readyState === WebSocket.CONNECTING) return
    connect()
  }

  const close = (): void => {
    if (closed) return
    closed = true
    clearReconnect()
    const ws = socket
    socket = null
    if (ws) {
      try {
        ws.close()
      } catch {
        // 已关闭
      }
    }
  }

  connect()
  return { refresh, close }
}
