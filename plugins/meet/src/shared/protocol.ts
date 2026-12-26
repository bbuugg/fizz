/**
 * 视频会议插件的纯协议助手（服务端信令 hub 与浏览器前端共用）。
 *
 * 不依赖 Node 专属 API 与 DOM，方便在 node 环境直接单测。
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

export function normalizeRoomId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const id = raw.trim()
  if (!id || id.length > 64) return null
  // 控制字符与空白会让房间名在复制/展示时出歧义
  if (/[\s\0-\x1f\x7f]/.test(id)) return null
  return id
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
