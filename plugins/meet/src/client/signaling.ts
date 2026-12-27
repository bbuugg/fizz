/** 外部信令：通话断线不自动入会；大厅订阅可重连，重连后重新请求列表。 */
import { createManagedSocket } from '@fizz/agent-client/managed-socket'
import type { MeetingSocket } from '../shared/rtc-client'
import {
  LIST_ROOMS_REQUEST,
  parseJsonObject,
  parseRoomListResponse,
  type RoomSummary
} from '../shared/protocol'

function browserSocket(url: string, onError?: () => void) {
  const ws = new WebSocket(url)
  ws.binaryType = 'arraybuffer'
  if (onError) ws.addEventListener('error', onError)
  return {
    get readyState() { return ws.readyState },
    send(data: string | ArrayBuffer | Uint8Array) {
      ws.send(data as string | ArrayBuffer)
    },
    onOpen(cb: () => void) {
      ws.addEventListener('open', cb)
      return () => ws.removeEventListener('open', cb)
    },
    onMessage(cb: Parameters<MeetingSocket['onMessage']>[0]) {
      const handler = (event: MessageEvent): void => {
        cb(event.data, typeof event.data !== 'string')
      }
      ws.addEventListener('message', handler)
      return () => ws.removeEventListener('message', handler)
    },
    onClose(cb: Parameters<MeetingSocket['onClose']>[0]) {
      const handler = (event: CloseEvent): void => {
        cb(event.reason || (event.code && event.code !== 1000 && event.code !== 1005 ? `code ${event.code}` : undefined))
      }
      ws.addEventListener('close', handler)
      return () => ws.removeEventListener('close', handler)
    },
    close() {
      if (onError) ws.removeEventListener('error', onError)
      ws.close()
    }
  }
}

export function createBrowserMeetingSocket(url: string): MeetingSocket {
  return browserSocket(url)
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
  refresh(): void
  close(): void
}

export function watchSignalingRooms(
  url: string,
  options: WatchSignalingRoomsOptions
): SignalingRoomsWatch {
  let errorReported = false
  function report(message: string): void {
    if (errorReported) return
    errorReported = true
    options.onError?.(message)
  }
  function request(socket: MeetingSocket): void {
    try { socket.send(JSON.stringify({ type: LIST_ROOMS_REQUEST })) }
    catch { report('房间列表请求发送失败') }
  }
  const connection = createManagedSocket({
    open() {
      errorReported = false
      return browserSocket(url, () => report('无法连接信令服务器'))
    },
    retryMs: options.reconnectMs ?? 3000,
    onOpen: request,
    onRetry(error) {
      report(error instanceof Error ? error.message : '信令连接已断开')
    },
    onMessage(data, _binary, ready) {
      if (typeof data !== 'string') return
      const msg = parseJsonObject(data)
      if (!msg) return
      if (msg.type === 'error') {
        report(typeof msg.message === 'string' ? msg.message : '服务器拒绝请求')
        return
      }
      const parsed = parseRoomListResponse(msg)
      if (parsed) {
        ready()
        options.onRooms(parsed)
      }
    }
  })
  return {
    refresh() {
      const ws = connection.current
      if (ws?.readyState === WebSocket.OPEN) request(ws)
      else if (ws?.readyState !== WebSocket.CONNECTING) connection.reconnect()
    },
    close: connection.close
  }
}
