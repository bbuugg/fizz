#!/usr/bin/env node
/**
 * Fizz 视频会议插件（meet）—— 外部信令服务器独立参考实现。
 *
 * 与插件内置信令（`plugins/meet/src/server/hub.ts`）协议完全一致，只负责「谁在哪个房间 + 转发
 * 点对点信令」，不碰音视频媒体流（媒体 / 聊天 / 文件都是浏览器间 P2P WebRTC）。
 * 插件也内置了同协议的内置信令监听（`plugins/meet/src/server/embedded.ts`，设置项
 * `signalingListenEnabled`），不想单独部署时直接开启插件设置即可；改动协议时两边要一起改。
 * 协议定义见 `plugins/meet/src/shared/protocol.ts` 顶部注释，这里再列一遍便于独立部署：
 *
 * 连接：`ws(s)://<host>:<port>/ws?room=<房间号>&name=<昵称>&password=<可选房间密码>&token=<可选令牌>`
 *
 * 上行（客户端 → 服务器）：
 * - `{ type: 'signal', to, data }`  定向转发 WebRTC 信令，`data.kind` 为 `offer | answer | ice`
 * - `{ type: 'chat-to', to, message: { id, content, timestamp } }`  DataChannel 未建连时的文字兜底
 * - `{ type: 'ping' }`
 * - `{ type: 'list-rooms' }`  查询房间列表并订阅变化推送（不带 `room` 的连接使用，可被
 *   `DISABLE_ROOM_LIST` 关闭）；订阅后房间新建 / 人数变化 / 回收都会主动推 `rooms`
 *
 * 下行（服务器 → 客户端）：
 * - `welcome { selfId, room, peers, iceServers, maxRoomSize }`
 * - `peer-joined { peer: { id, name } }` / `peer-left { peerId }`
 * - `signal { from, fromName, data }`
 * - `chat-relay { from, name, message }`
 * - `pong { at }` / `error { message }`
 * - `rooms { rooms, maxRoomSize }`  房间列表响应；订阅连接保持不断开即可持续收到推送
 *
 * 环境变量：
 * - `PORT`                  监听端口，默认 8787
 * - `HOST`                  监听地址，默认 0.0.0.0
 * - `SIGNAL_TOKEN`          可选；设置后所有连接都必须带 `?token=<同值>`，否则握手返回 401
 * - `MAX_ROOM_SIZE`         单房间人数上限，2–32，默认 12
 * - `ICE_SERVERS`           下发给客户端的 WebRTC ICE 配置 JSON 数组，例如
 *                           `[{"urls":"stun:stun.l.google.com:19302"},{"urls":"turn:turn.example.com:3478","username":"u","credential":"p"}]`
 * - `DISABLE_ROOM_LIST`     设为 1/true 时关闭 `list-rooms` 房间列表（客户端会提示手动输入房间号加入）
 *
 * 运行：`npm install && npm start`（或 `node server.mjs`）；也可用同目录 Dockerfile 构建镜像。
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { WebSocketServer, WebSocket } from 'ws'

const MAX_SIGNAL_FRAME_BYTES = 1024 * 1024
const MAX_CHAT_CHARS = 4000
const MAX_ROOM_PASSWORD_CHARS = 64
const DEFAULT_ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }]

const PORT = clampInt(process.env.PORT, 8787, 0, 65535)
const HOST = (process.env.HOST || '0.0.0.0').trim()
const SIGNAL_TOKEN = (process.env.SIGNAL_TOKEN || '').trim()
const MAX_ROOM_SIZE = clampInt(process.env.MAX_ROOM_SIZE, 12, 2, 32)
const DISABLE_ROOM_LIST = /^(1|true|yes)$/i.test((process.env.DISABLE_ROOM_LIST || '').trim())
const ICE_SERVERS = parseIceServers(process.env.ICE_SERVERS)

function clampInt(raw, fallback, min, max) {
  const n = Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.floor(n)))
}

function parseIceServers(raw) {
  if (!raw || !raw.trim()) return DEFAULT_ICE_SERVERS
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) throw new Error('ICE_SERVERS 必须是 JSON 数组')
    const list = parsed.filter(
      (item) =>
        item &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        (typeof item.urls === 'string' || (Array.isArray(item.urls) && item.urls.length > 0))
    )
    if (!list.length) throw new Error('ICE_SERVERS 里没有合法的 urls 项')
    return list
  } catch (err) {
    console.warn(`[meet-signaling] ICE_SERVERS 解析失败，回落默认 STUN：${err.message}`)
    return DEFAULT_ICE_SERVERS
  }
}

function normalizeRoomId(raw) {
  if (typeof raw !== 'string') return null
  const id = raw.trim()
  if (!id || id.length > 64) return null
  if (/[\s\0-\x1f\x7f]/.test(id)) return null
  return id
}

/** 可选房间密码：未提供 = 空串；超长 / 非字符串 = null（拒绝入房）；不 trim */
function normalizeRoomPassword(raw) {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string') return null
  if (raw.length > MAX_ROOM_PASSWORD_CHARS) return null
  return raw
}

/** 房间密码只存加盐 SHA-256，内存里不落明文 */
function hashRoomPassword(password) {
  const salt = randomBytes(16)
  const hash = createHash('sha256').update(salt).update(password, 'utf8').digest()
  return { salt, hash }
}

function verifyRoomPassword(secret, password) {
  const got = createHash('sha256').update(secret.salt).update(password, 'utf8').digest()
  return got.length === secret.hash.length && timingSafeEqual(got, secret.hash)
}

function normalizePeerName(raw) {
  if (typeof raw !== 'string') return '成员'
  const name = raw.trim().replace(/\s+/g, ' ')
  return name ? name.slice(0, 24) : '成员'
}

function parseJsonObject(text) {
  if (!text || text.length > MAX_SIGNAL_FRAME_BYTES) return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function sanitizeSignalData(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    return null
  }
}

/** 房间表：只存内存，进程重启即清空（与插件内置 hub 一致） */
const rooms = new Map()
/** 发出过 `list-rooms` 的房间列表订阅连接（无 room 参数），房间变化时主动推送 */
const watchSockets = new Set()

function listRooms() {
  return [...rooms.values()]
    .map((room) => ({
      id: room.id,
      count: room.clients.size,
      startedAt: room.startedAt,
      ...(room.password ? { hasPassword: true } : {})
    }))
    .sort((a, b) => b.startedAt - a.startedAt)
}

function broadcastRooms() {
  if (watchSockets.size === 0) return
  const payload = { type: 'rooms', rooms: listRooms(), maxRoomSize: MAX_ROOM_SIZE }
  for (const ws of watchSockets) send(ws, payload)
}

function send(ws, payload) {
  if (ws.readyState !== WebSocket.OPEN) return
  try {
    ws.send(JSON.stringify(payload))
  } catch {
    // 连接正在关闭
  }
}

function rejectUpgrade(socket, status, text) {
  try {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
  } catch {
    // 忽略
  }
  socket.destroy()
}

const httpServer = createServer((req, res) => {
  if (req.method === 'GET' && (req.url === '/healthz' || req.url === '/health')) {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }))
    return
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('Fizz meet signaling server. Connect via WebSocket at /ws\n')
})

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_SIGNAL_FRAME_BYTES })

httpServer.on('upgrade', (req, socket, head) => {
  let url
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
  if (SIGNAL_TOKEN && url.searchParams.get('token') !== SIGNAL_TOKEN) {
    rejectUpgrade(socket, 401, 'Unauthorized')
    return
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req, url)
  })
})

wss.on('connection', (ws, _req, url) => {
  ws.isAlive = true
  ws.on('pong', () => {
    ws.isAlive = true
  })
  const roomParam = url.searchParams.get('room')
  if (roomParam === null) {
    handleListConnection(ws)
    return
  }
  handleRoomConnection(ws, roomParam, url.searchParams.get('name') || '', url.searchParams.get('password'))
})

/** 仅查询房间列表的连接：不加入房间，收到 list-rooms 后回一条 rooms 并持续订阅推送 */
function handleListConnection(ws) {
  ws.on('error', () => undefined)
  ws.on('close', () => {
    watchSockets.delete(ws)
  })
  ws.on('message', (data) => {
    ws.isAlive = true
    const text = typeof data === 'string' ? data : data.toString('utf8')
    const msg = parseJsonObject(text)
    if (!msg || typeof msg.type !== 'string') return
    if (msg.type === 'ping') {
      send(ws, { type: 'pong', at: Date.now() })
      return
    }
    if (msg.type === 'list-rooms') {
      if (DISABLE_ROOM_LIST) {
        send(ws, { type: 'error', message: '房间列表已关闭，请直接输入房间号加入' })
        return
      }
      watchSockets.add(ws)
      send(ws, { type: 'rooms', rooms: listRooms(), maxRoomSize: MAX_ROOM_SIZE })
      return
    }
    send(ws, { type: 'error', message: '缺少 room 参数，无法加入房间' })
  })
}

function handleRoomConnection(ws, rawRoom, rawName, rawPassword) {
  const roomId = normalizeRoomId(rawRoom)
  if (!roomId) {
    send(ws, { type: 'error', message: '房间号不合法：1–64 位，不能包含空白或控制字符' })
    ws.close(1008, 'invalid room')
    return
  }
  const password = normalizeRoomPassword(rawPassword)
  if (password === null) {
    send(ws, { type: 'error', message: '房间密码不合法（最多 64 个字符）' })
    ws.close(1008, 'invalid password')
    return
  }

  let room = rooms.get(roomId)
  if (!room) {
    room = {
      id: roomId,
      startedAt: Date.now(),
      password: password ? hashRoomPassword(password) : null,
      clients: new Map()
    }
    rooms.set(roomId, room)
  } else if (room.password && !verifyRoomPassword(room.password, password)) {
    send(ws, { type: 'error', message: '房间密码错误' })
    ws.close(1008, 'wrong password')
    return
  }
  if (room.clients.size >= MAX_ROOM_SIZE) {
    send(ws, { type: 'error', message: `房间人数已满（最多 ${MAX_ROOM_SIZE} 人）` })
    ws.close(1008, 'room full')
    return
  }

  const selfId = randomBytes(6).toString('hex')
  const name = normalizePeerName(rawName)
  const existingPeers = [...room.clients.values()].map((c) => ({ id: c.id, name: c.name }))
  const client = { id: selfId, name, ws }
  room.clients.set(selfId, client)
  broadcastRooms()

  const currentRoom = room
  let left = false
  const sendTo = (targetId, payload) => {
    const target = currentRoom.clients.get(targetId)
    if (target) send(target.ws, payload)
  }
  const broadcastOthers = (payload) => {
    for (const [id, member] of currentRoom.clients) {
      if (id !== selfId) send(member.ws, payload)
    }
  }
  const leave = () => {
    if (left) return
    left = true
    currentRoom.clients.delete(selfId)
    if (currentRoom.clients.size === 0) {
      if (rooms.get(currentRoom.id) === currentRoom) rooms.delete(currentRoom.id)
    } else {
      broadcastOthers({ type: 'peer-left', peerId: selfId })
    }
    broadcastRooms()
  }

  send(ws, {
    type: 'welcome',
    selfId,
    room: currentRoom.id,
    peers: existingPeers,
    iceServers: ICE_SERVERS,
    maxRoomSize: MAX_ROOM_SIZE
  })
  broadcastOthers({ type: 'peer-joined', peer: { id: selfId, name } })

  ws.on('message', (data) => {
    ws.isAlive = true
    if (left) return
    const text = typeof data === 'string' ? data : data.toString('utf8')
    const msg = parseJsonObject(text)
    if (!msg || typeof msg.type !== 'string') return
    if (msg.type === 'ping') {
      send(ws, { type: 'pong', at: Date.now() })
      return
    }
    if (msg.type === 'signal') {
      const to = typeof msg.to === 'string' ? msg.to : ''
      const signal = sanitizeSignalData(msg.data)
      if (!to || to === selfId || !signal) return
      sendTo(to, { type: 'signal', from: selfId, fromName: name, data: signal })
      return
    }
    if (msg.type === 'chat-to') {
      const to = typeof msg.to === 'string' ? msg.to : ''
      const rawMessage = msg.message
      if (!to || !rawMessage || typeof rawMessage.content !== 'string') return
      const content = rawMessage.content.trim().slice(0, MAX_CHAT_CHARS)
      if (!content) return
      const id =
        typeof rawMessage.id === 'string' && rawMessage.id
          ? rawMessage.id
          : `c_${Date.now()}_${selfId}`
      const timestamp = typeof rawMessage.timestamp === 'number' ? rawMessage.timestamp : Date.now()
      sendTo(to, {
        type: 'chat-relay',
        from: selfId,
        name,
        message: { id, content, timestamp }
      })
    }
  })
  ws.on('close', leave)
  ws.on('error', leave)
}

// 心跳：定期 ping，清理半开连接（浏览器会自动回 pong）；应用层 ping/pong 另由消息处理回复
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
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
}, 30000)

const quiet = () => {
  clearInterval(heartbeat)
  for (const ws of wss.clients) ws.terminate()
  wss.close()
  httpServer.close(() => process.exit(0))
}
process.on('SIGINT', quiet)
process.on('SIGTERM', quiet)

httpServer.listen(PORT, HOST, () => {
  console.log(
    `[meet-signaling] listening on ws://${HOST}:${PORT}/ws | maxRoomSize=${MAX_ROOM_SIZE} | ` +
      `iceServers=${ICE_SERVERS.length} | roomList=${DISABLE_ROOM_LIST ? 'disabled' : 'enabled'} | ` +
      `token=${SIGNAL_TOKEN ? 'required' : 'off'}`
  )
})
