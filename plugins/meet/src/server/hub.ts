/**
 * 信令房间中枢（纯逻辑，无网络监听）：只维护「哪个连接在哪个房间」并转发点对点信令。
 *
 * 媒体 / 聊天 / 文件主体都走浏览器之间 P2P 的 WebRTC DataChannel；这里仅承担：
 * - 入房握手（分配服务端 peerId、下发已有成员与 ICE 配置）、成员进出广播；
 * - offer / answer / ice-candidate 定向转发（`from` 由服务端盖章，前端无法冒充别人）；
 * - DataChannel 尚未建连时的文本聊天兜底直投（`chat-to` → `chat-relay`）。
 *
 * 参考 met 的 Go 信令服务（rooms / clients / join / leave / webrtc-event），按 Fizz 插件
 * `ctx.ws.handle` 模型重写：不开任何新端口，单进程内存态（插件以 `runtime: 'host'` 加载）。
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  MAX_CHAT_CHARS,
  clampRoomSize,
  normalizePeerName,
  normalizeRoomId,
  normalizeRoomPassword,
  parseJsonObject,
  sanitizeSignalData,
  type IceServerConfig,
  type PeerInfo,
  type RoomSummary
} from '../shared/protocol'

/** 最大同时房间总数规范化：0 表示不限制；缺省回退由调用方传入 */
export function clampMaxRooms(raw: unknown, fallback = 0): number {
  const n =
    typeof raw === 'number' && Number.isFinite(raw)
      ? raw
      : typeof raw === 'string' && raw.trim() && Number.isFinite(Number(raw))
        ? Number(raw)
        : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.max(0, Math.min(100000, Math.floor(n)))
}

export interface HubConnection {
  query?: Record<string, string>
  send(data: string): void
  onMessage(cb: (data: string | Uint8Array) => void): () => void
  onClose(cb: (code?: number, reason?: string) => void): () => void
  close(code?: number, reason?: string): void
}

interface RoomClient {
  id: string
  name: string
  conn: HubConnection
}

interface RoomPassword {
  salt: Buffer
  hash: Buffer
}

interface RoomState {
  id: string
  startedAt: number
  password: RoomPassword | null
  clients: Map<string, RoomClient>
}

/** 房间密码只存加盐 SHA-256，内存里不落明文 */
function hashRoomPassword(password: string): RoomPassword {
  const salt = randomBytes(16)
  const hash = createHash('sha256').update(salt).update(password, 'utf8').digest()
  return { salt, hash }
}

function verifyRoomPassword(secret: RoomPassword, password: string): boolean {
  const got = createHash('sha256').update(secret.salt).update(password, 'utf8').digest()
  return got.length === secret.hash.length && timingSafeEqual(got, secret.hash)
}

export class MeetingHub {
  private readonly rooms = new Map<string, RoomState>()
  private readonly iceServers: IceServerConfig[]
  private readonly maxRoomSize: number
  private readonly maxRooms: number
  private readonly onRoomsChanged?: (rooms: RoomSummary[]) => void

  constructor(
    options: {
      iceServers?: IceServerConfig[]
      maxRoomSize?: unknown
      maxRooms?: unknown
      /** 房间列表变化（新建 / 人数变化 / 回收）时回调，供信令层广播给房间列表订阅者 */
      onRoomsChanged?: (rooms: RoomSummary[]) => void
    } = {}
  ) {
    this.iceServers = options.iceServers ?? [{ urls: 'stun:stun.l.google.com:19302' }]
    this.maxRoomSize = clampRoomSize(options.maxRoomSize)
    this.maxRooms = clampMaxRooms(options.maxRooms, 0)
    this.onRoomsChanged = options.onRoomsChanged
  }

  /** 返回活跃的会议室列表（大厅展示用） */
  listRooms(): RoomSummary[] {
    return [...this.rooms.values()]
      .map((room) => ({
        id: room.id,
        count: room.clients.size,
        startedAt: room.startedAt,
        ...(room.password ? { hasPassword: true } : {})
      }))
      .sort((a, b) => b.startedAt - a.startedAt)
  }

  private notifyRoomsChanged(): void {
    if (!this.onRoomsChanged) return
    try {
      this.onRoomsChanged(this.listRooms())
    } catch {
      // 广播失败不影响房间状态本身
    }
  }

  /** 接进一条插件 WS 连接；返回随连接关闭释放资源的 disposer */
  handleConnection(conn: HubConnection): () => void {
    const query = conn.query ?? {}
    const roomId = normalizeRoomId(query.room)
    if (!roomId) {
      conn.send(
        JSON.stringify({ type: 'error', message: '房间号不合法：1–64 位，不能包含空白或控制字符' })
      )
      conn.close(1008, 'invalid room')
      return () => undefined
    }
    const password = normalizeRoomPassword(query.password)
    if (password === null) {
      conn.send(JSON.stringify({ type: 'error', message: '房间密码不合法（最多 64 个字符）' }))
      conn.close(1008, 'invalid password')
      return () => undefined
    }

    let room = this.rooms.get(roomId)
    if (!room) {
      if (this.maxRooms > 0 && this.rooms.size >= this.maxRooms) {
        conn.send(
          JSON.stringify({ type: 'error', message: '同时进行的房间数已达服务器上限，请稍后再试' })
        )
        conn.close(1008, 'max rooms reached')
        return () => undefined
      }
      room = {
        id: roomId,
        startedAt: Date.now(),
        password: password ? hashRoomPassword(password) : null,
        clients: new Map()
      }
      this.rooms.set(roomId, room)
    } else if (room.password && !verifyRoomPassword(room.password, password)) {
      conn.send(JSON.stringify({ type: 'error', message: '房间密码错误' }))
      conn.close(1008, 'wrong password')
      return () => undefined
    }
    if (room.clients.size >= this.maxRoomSize) {
      conn.send(JSON.stringify({ type: 'error', message: `房间人数已满（最多 ${this.maxRoomSize} 人）` }))
      if (room.clients.size === 0) this.rooms.delete(roomId)
      conn.close(1008, 'room full')
      return () => undefined
    }

    const selfId = randomBytes(6).toString('hex')
    const name = normalizePeerName(query.name)
    const existingPeers: PeerInfo[] = [...room.clients.values()].map((c) => ({
      id: c.id,
      name: c.name
    }))
    room.clients.set(selfId, { id: selfId, name, conn })

    const currentRoom = room
    let closed = false
    const sendTo = (targetId: string, payload: Record<string, unknown>): void => {
      const target = currentRoom.clients.get(targetId)
      target?.conn.send(JSON.stringify(payload))
    }
    const broadcastOthers = (payload: Record<string, unknown>): void => {
      const text = JSON.stringify(payload)
      for (const [id, client] of currentRoom.clients) {
        if (id !== selfId) client.conn.send(text)
      }
    }
    const leave = (): void => {
      if (closed) return
      closed = true
      currentRoom.clients.delete(selfId)
      if (currentRoom.clients.size === 0) {
        if (this.rooms.get(currentRoom.id) === currentRoom) this.rooms.delete(currentRoom.id)
      } else {
        broadcastOthers({ type: 'peer-left', peerId: selfId })
      }
      this.notifyRoomsChanged()
    }

    conn.send(
      JSON.stringify({
        type: 'welcome',
        selfId,
        room: currentRoom.id,
        peers: existingPeers,
        iceServers: this.iceServers,
        maxRoomSize: this.maxRoomSize
      })
    )
    broadcastOthers({ type: 'peer-joined', peer: { id: selfId, name } satisfies PeerInfo })
    this.notifyRoomsChanged()

    const offMessage = conn.onMessage((raw) => {
      if (closed) return
      const text = typeof raw === 'string' ? raw : new TextDecoder().decode(raw)
      const msg = parseJsonObject(text)
      if (!msg || typeof msg.type !== 'string') return
      if (msg.type === 'ping') {
        conn.send(JSON.stringify({ type: 'pong', at: Date.now() }))
        return
      }
      if (msg.type === 'signal') {
        const to = typeof msg.to === 'string' ? msg.to : ''
        const data = sanitizeSignalData(msg.data)
        if (!to || to === selfId || !data) return
        sendTo(to, { type: 'signal', from: selfId, fromName: name, data })
        return
      }
      // DataChannel 还没 open 时的文字消息兜底：服务端只做一次性转发、不存历史
      if (msg.type === 'chat-to') {
        const to = typeof msg.to === 'string' ? msg.to : ''
        const rawMsg = msg.message as Record<string, unknown> | undefined
        if (!to || !rawMsg || typeof rawMsg.content !== 'string') return
        const content = rawMsg.content.trim().slice(0, MAX_CHAT_CHARS)
        if (!content) return
        const id = typeof rawMsg.id === 'string' && rawMsg.id ? rawMsg.id : `c_${Date.now()}_${selfId}`
        const timestamp = typeof rawMsg.timestamp === 'number' ? rawMsg.timestamp : Date.now()
        sendTo(to, {
          type: 'chat-relay',
          from: selfId,
          name,
          message: { id, content, timestamp }
        })
      }
    })
    const offClose = conn.onClose(() => leave())

    return () => {
      offMessage()
      offClose()
      leave()
    }
  }
}
