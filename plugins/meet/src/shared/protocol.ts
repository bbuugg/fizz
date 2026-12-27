/**
 * 视频会议插件的纯协议助手（服务端信令 hub 与浏览器前端共用）。
 *
 * 不依赖 Node 专属 API 与 DOM，方便在 node 环境直接单测。
 *
 * 信令协议（内置信令 hub `src/server/hub.ts` 与外部信令服务器
 * `signaling-server/server.mjs` 共用，外部实现必须兼容这一份）：
 *
 * 连接：`ws(s)://<地址>?room=<房间号>&name=<昵称>&password=<房间密码>&token=<可选令牌>`
 * - 入房连接必须有合法的 `room`（1–64 位，不含空白/控制字符）；
 * - `password` 可选（≤ 64 字符）：新房间带着密码建立即启用房间密码，已有加密房间必须匹配
 *   才能入房（不匹配回 `error` 并关闭）；
 * - 仅查询房间列表的连接不带 `room`，连上后发 `{ type: 'list-rooms' }`；服务器回
 *   `rooms` 后该连接保持不断开，房间新建 / 人数变化 / 回收时会继续推送 `rooms`。
 *
 * 上行（客户端 → 服务器）：
 * - `{ type: 'signal', to, data }`  定向转发 WebRTC 信令，`data.kind` 为 `offer | answer | ice`；
 * - `{ type: 'chat-to', to, message }`  DataChannel 未建连时的文字兜底；
 * - `{ type: 'ping' }`；`{ type: 'list-rooms' }`（房间列表扩展）。
 *
 * 下行（服务器 → 客户端）：
 * - `welcome { selfId, room, peers, iceServers, maxRoomSize }`  入房握手；
 * - `peer-joined { peer }` / `peer-left { peerId }`  成员进出广播；
 * - `signal { from, fromName, data }`  `from` 由服务器盖章，客户端无法冒充；
 * - `chat-relay { from, name, message }`  文字兜底转发；
 * - `pong { at }`；`error { message }`；`rooms { rooms, maxRoomSize }`（房间列表响应与后续推送）。
 */

export const CHANNEL_LABEL = 'fizz-meet-room'
/** 单块 16KB：低于所有浏览器 SCTP 单消息上限（约 64KB 起） */
export const FILE_CHUNK_SIZE = 16 * 1024
/** 单文件体积上限 200MB：接收端在内存里拼装，防低端机 OOM */
export const MAX_FILE_SIZE = 200 * 1024 * 1024
/** 文本信令帧上限：SDP 一般几十 KB，1MB 已极宽裕 */
export const MAX_SIGNAL_FRAME_BYTES = 1024 * 1024
export const MAX_CHAT_CHARS = 4000
export const DEFAULT_MAX_ROOM_SIZE = 12
/** 房间密码最长字符数（明文只随入房查询串发送，不落房间列表） */
export const MAX_ROOM_PASSWORD_CHARS = 64
/** 外部信令服务器房间列表扩展（可选，不实现时客户端超时降级为手动输入房间号） */
export const LIST_ROOMS_REQUEST = 'list-rooms'
export const LIST_ROOMS_RESPONSE = 'rooms'

export interface IceServerConfig {
  urls: string | string[]
  username?: string
  credential?: string
}

export interface PeerInfo {
  id: string
  name: string
}

export interface MediaFlags {
  audio: boolean
  video: boolean
  screen: boolean
}

export interface ChatPayload {
  id: string
  content: string
  timestamp: number
}

export interface RoomSummary {
  id: string
  count: number
  startedAt: number
  /** 该房间是否设置了密码（只告知状态，绝不下发密码本身） */
  hasPassword?: boolean
}

export function normalizeRoomId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const id = raw.trim()
  if (!id || id.length > 64) return null
  // 控制字符与空白会让房间名在复制/展示时出歧义
  if (/[\s\0-\x1f\x7f]/.test(id)) return null
  return id
}

/**
 * 规范化可选的房间密码：未提供 = 空串（不加密）；超长 / 非字符串 = null（拒绝入房）。
 * 密码按原样保留（不 trim），避免首尾空格被悄悄改掉导致两端不一致。
 */
export function normalizeRoomPassword(raw: unknown): string | null {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') return null
  if (raw.length > MAX_ROOM_PASSWORD_CHARS) return null
  return raw
}

export function normalizePeerName(raw: unknown): string {
  if (typeof raw !== 'string') return '成员'
  const name = raw.trim().replace(/\s+/g, ' ')
  return name ? name.slice(0, 24) : '成员'
}

export function clampRoomSize(raw: unknown): number {
  const n = typeof raw === 'number' && Number.isFinite(raw) ? Math.floor(raw) : DEFAULT_MAX_ROOM_SIZE
  return Math.max(2, Math.min(32, n))
}

/**
 * 规范化外部信令服务器地址：只接受 `ws://` / `wss://`（`http(s)://` 自动换成对应协议），
 * 保留路径与查询参数（如 `?token=xxx`）。空串或非法地址返回 null。
 */
export function normalizeSignalingUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const text = raw.trim()
  if (!text) return null
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return null
  }
  if (url.protocol === 'http:') url.protocol = 'ws:'
  else if (url.protocol === 'https:') url.protocol = 'wss:'
  else if (url.protocol !== 'ws:' && url.protocol !== 'wss:') return null
  if (!url.hostname) return null
  url.hash = ''
  return url.toString()
}

/** 外部信令 Token：去首尾空白，非字符串或空串视为未设置 */
export function normalizeSignalingToken(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.trim().slice(0, 512)
}

/**
 * 在外部信令地址上拼接 `token` 与附加查询串（保留地址自带参数；同名参数以显式传入的为准）。
 * `query` 就是 `room=...&name=...` 这种 raw query 串。
 */
export function buildSignalingSocketUrl(
  base: string,
  options: { token?: string; query?: string } = {}
): string {
  const url = new URL(base)
  url.hash = ''
  if (options.token) url.searchParams.set('token', options.token)
  if (options.query) {
    for (const [key, value] of new URLSearchParams(options.query)) {
      url.searchParams.set(key, value)
    }
  }
  return url.toString()
}

/** 解析 `list-rooms` 响应；形状不对返回 null */
export function parseRoomListResponse(
  msg: Record<string, unknown>
): { rooms: RoomSummary[]; maxRoomSize?: number } | null {
  if (msg.type !== LIST_ROOMS_RESPONSE || !Array.isArray(msg.rooms)) return null
  const rooms: RoomSummary[] = []
  for (const raw of msg.rooms) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const item = raw as Record<string, unknown>
    const id = normalizeRoomId(item.id)
    if (!id) continue
    const count =
      typeof item.count === 'number' && Number.isFinite(item.count) ? Math.max(0, Math.floor(item.count)) : 0
    const startedAt =
      typeof item.startedAt === 'number' && Number.isFinite(item.startedAt) ? item.startedAt : Date.now()
    const hasPassword = item.hasPassword === true
    rooms.push(
      hasPassword
        ? { id, count, startedAt, hasPassword: true }
        : { id, count, startedAt }
    )
  }
  const maxRoomSize = typeof msg.maxRoomSize === 'number' ? clampRoomSize(msg.maxRoomSize) : undefined
  return maxRoomSize === undefined ? { rooms } : { rooms, maxRoomSize }
}

/** 从插件设置项拼 WebRTC iceServers（默认带 Google STUN，可配 TURN） */
export function buildIceServers(config: unknown): IceServerConfig[] {
  const cfg = (config ?? {}) as Record<string, unknown>
  const rawStun = typeof cfg.stunUrls === 'string' ? cfg.stunUrls : ''
  const stunList = rawStun
    .split(/[\s,，]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  const servers: IceServerConfig[] = (stunList.length ? stunList : ['stun:stun.l.google.com:19302']).map(
    (url) => ({ urls: url })
  )
  const turnUrl = typeof cfg.turnUrl === 'string' ? cfg.turnUrl.trim() : ''
  if (turnUrl) {
    const entry: IceServerConfig = { urls: turnUrl }
    if (typeof cfg.turnUsername === 'string' && cfg.turnUsername.trim()) {
      entry.username = cfg.turnUsername.trim()
    }
    if (typeof cfg.turnPassword === 'string' && cfg.turnPassword) {
      entry.credential = cfg.turnPassword
    }
    servers.push(entry)
  }
  return servers
}

/**
 * 二进制 DataChannel 分块帧：`2 字节大端头长 + UTF-8 JSON 头 + 原始字节`。
 *
 * 比「先发 JSON 头、再发二进制帧」更稳：一块一个完整消息，多文件并发交错也不会配错对。
 */
export function encodeBinaryFrame(
  meta: Record<string, unknown>,
  payload: Uint8Array = new Uint8Array(0)
): Uint8Array {
  const header = new TextEncoder().encode(JSON.stringify(meta))
  if (header.length === 0 || header.length > 0xffff) throw new Error('二进制帧头长度越界')
  const out = new Uint8Array(2 + header.length + payload.byteLength)
  out[0] = (header.length >>> 8) & 0xff
  out[1] = header.length & 0xff
  out.set(header, 2)
  out.set(payload, 2 + header.length)
  return out
}

export function decodeBinaryFrame(
  input: ArrayBuffer | Uint8Array
): { meta: Record<string, unknown>; payload: Uint8Array } | null {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (bytes.byteLength < 3) return null
  const headerLen = (bytes[0]! << 8) | bytes[1]!
  if (headerLen <= 0 || 2 + headerLen > bytes.byteLength) return null
  try {
    const parsed = JSON.parse(
      new TextDecoder().decode(bytes.subarray(2, 2 + headerLen))
    ) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
    return { meta: parsed as Record<string, unknown>, payload: bytes.subarray(2 + headerLen) }
  } catch {
    return null
  }
}

export function parseJsonObject(text: string): Record<string, unknown> | null {
  if (!text || text.length > MAX_SIGNAL_FRAME_BYTES) return null
  try {
    const value = JSON.parse(text) as unknown
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

/** 把 RTC 信令载荷压成可安全转发的 JSON 结构（剔除循环引用 / 非纯对象） */
export function sanitizeSignalData(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  try {
    return JSON.parse(JSON.stringify(value)) as Record<string, unknown>
  } catch {
    return null
  }
}
