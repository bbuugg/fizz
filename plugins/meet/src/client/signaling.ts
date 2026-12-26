/**
 * 外部信令服务器的浏览器侧连接助手（仅前端用）。
 *
 * - `createBrowserMeetingSocket`：把原生 `WebSocket` 包装成 `rtc-client` 需要的最小
 *   `MeetingSocket` 接口，供外部模式替代宿主 `ctx.openSocket`；
 * - `fetchSignalingRooms`：在大厅查外部服务器的房间列表。协议是连接后发一条
 *   `{ type: 'list-rooms' }`（见 `shared/protocol.ts`），服务器不支持或超时则拒绝，
 *   由调用方降级为提示手动输入房间号。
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

export function fetchSignalingRooms(url: string, timeoutMs = 5000): Promise<ExternalRoomList> {
  return new Promise((resolve, reject) => {
    let settled = false
    let ws: WebSocket | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    const finish = (err: Error | null, data?: ExternalRoomList): void => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      try {
        ws?.close()
      } catch {
        // 已关闭
      }
      if (err) reject(err)
      else resolve(data!)
    }
    try {
      ws = new WebSocket(url)
    } catch (err) {
      reject(err instanceof Error ? err : new Error(String(err)))
      return
    }
    const socket = ws
    socket.binaryType = 'arraybuffer'
    timer = setTimeout(() => finish(new Error('房间列表请求超时')), timeoutMs)
    socket.addEventListener('open', () => {
      try {
        socket.send(JSON.stringify({ type: LIST_ROOMS_REQUEST }))
      } catch {
        finish(new Error('房间列表请求发送失败'))
      }
    })
    socket.addEventListener('message', (event) => {
      if (typeof event.data !== 'string') return
      const msg = parseJsonObject(event.data)
      if (!msg) return
      if (msg.type === 'error') {
        finish(new Error(typeof msg.message === 'string' ? msg.message : '服务器拒绝请求'))
        return
      }
      const parsed = parseRoomListResponse(msg)
      if (parsed) finish(null, parsed)
    })
    socket.addEventListener('error', () => finish(new Error('无法连接信令服务器')))
    socket.addEventListener('close', () => finish(new Error('信令连接已关闭')))
  })
}
