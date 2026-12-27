/**
 * 防回归：会议房间号校验、STUN/TURN 设置拼装、外部信令地址/列表解析与二进制文件分块帧编解码。
 */
import { describe, expect, it } from 'vitest'
import {
  buildIceServers,
  buildSignalingSocketUrl,
  decodeBinaryFrame,
  encodeBinaryFrame,
  normalizePeerName,
  normalizeRoomId,
  normalizeRoomPassword,
  normalizeSignalingToken,
  normalizeSignalingUrl,
  parseRoomListResponse
} from './protocol'

describe('normalizeRoomId / normalizePeerName', () => {
  it('房间号去首尾空白，拒绝空串、超长、含空格或控制字符', () => {
    expect(normalizeRoomId('  dev-01  ')).toBe('dev-01')
    expect(normalizeRoomId('中文房间')).toBe('中文房间')
    expect(normalizeRoomId('   ')).toBeNull()
    expect(normalizeRoomId('a b')).toBeNull()
    expect(normalizeRoomId('a\nb')).toBeNull()
    expect(normalizeRoomId('x'.repeat(65))).toBeNull()
    expect(normalizeRoomId(123)).toBeNull()
  })

  it('昵称压缩空白并截断到 24 字，空值回落默认名', () => {
    expect(normalizePeerName('  小  明 ')).toBe('小 明')
    expect(normalizePeerName('   ')).toBe('成员')
    expect(normalizePeerName('a'.repeat(40))).toHaveLength(24)
  })
})

describe('buildIceServers', () => {
  it('未配置时给默认 STUN，不塞空 TURN', () => {
    const list = buildIceServers({ stunUrls: '', turnUrl: '  ' })
    expect(list.length).toBe(1)
    expect(list[0]!.urls).toBe('stun:stun.l.google.com:19302')
  })

  it('STUN 支持逗号与换行分隔，TURN 带账号密码进 credential', () => {
    const list = buildIceServers({
      stunUrls: 'stun:a:3478, stun:b:3478\nstun:c:3478',
      turnUrl: 'turn:turn.example.com:3478',
      turnUsername: 'u1',
      turnPassword: 'p1'
    })
    expect(list.map((x) => x.urls)).toEqual([
      'stun:a:3478',
      'stun:b:3478',
      'stun:c:3478',
      'turn:turn.example.com:3478'
    ])
    expect(list[3]).toMatchObject({ username: 'u1', credential: 'p1' })
  })
})

describe('外部信令地址与房间列表', () => {
  it('normalizeSignalingUrl 只接受 ws/wss，http(s) 自动换协议并保留路径与查询参数', () => {
    expect(normalizeSignalingUrl('  wss://meet.example.com/ws?token=abc  ')).toBe(
      'wss://meet.example.com/ws?token=abc'
    )
    expect(normalizeSignalingUrl('https://meet.example.com:8443/ws')).toBe(
      'wss://meet.example.com:8443/ws'
    )
    expect(normalizeSignalingUrl('http://192.168.1.2:8787/ws')).toBe('ws://192.168.1.2:8787/ws')
    expect(normalizeSignalingUrl('wss://meet.example.com/ws#hash')).toBe('wss://meet.example.com/ws')
    expect(normalizeSignalingUrl('')).toBeNull()
    expect(normalizeSignalingUrl('   ')).toBeNull()
    expect(normalizeSignalingUrl('meet.example.com/ws')).toBeNull()
    expect(normalizeSignalingUrl('ftp://meet.example.com/ws')).toBeNull()
    expect(normalizeSignalingUrl(123)).toBeNull()
  })

  it('normalizeSignalingToken 去空白，非字符串视为未设置', () => {
    expect(normalizeSignalingToken('  token-1  ')).toBe('token-1')
    expect(normalizeSignalingToken('')).toBe('')
    expect(normalizeSignalingToken(undefined)).toBe('')
  })

  it('buildSignalingSocketUrl 保留地址自带参数，再合并 token 与 room/name 查询串', () => {
    const url = buildSignalingSocketUrl('wss://meet.example.com/ws?env=prod&token=old', {
      token: 'new-token',
      query: 'room=中文房间&name=小 明'
    })
    const parsed = new URL(url)
    expect(parsed.protocol).toBe('wss:')
    expect(parsed.pathname).toBe('/ws')
    expect(parsed.searchParams.get('env')).toBe('prod')
    expect(parsed.searchParams.get('token')).toBe('new-token')
    expect(parsed.searchParams.get('room')).toBe('中文房间')
    expect(parsed.searchParams.get('name')).toBe('小 明')
  })

  it('normalizeRoomPassword：缺省为空串、保留原样、超长与非字符串拒绝', () => {
    expect(normalizeRoomPassword(undefined)).toBe('')
    expect(normalizeRoomPassword(null)).toBe('')
    expect(normalizeRoomPassword('  pass 1 ')).toBe('  pass 1 ')
    expect(normalizeRoomPassword('')).toBe('')
    expect(normalizeRoomPassword('x'.repeat(64))).toBe('x'.repeat(64))
    expect(normalizeRoomPassword('x'.repeat(65))).toBeNull()
    expect(normalizeRoomPassword(123)).toBeNull()
  })

  it('parseRoomListResponse 收敛房间项，形状不对返回 null', () => {
    expect(parseRoomListResponse({ type: 'welcome' })).toBeNull()
    const parsed = parseRoomListResponse({
      type: 'rooms',
      maxRoomSize: 99,
      rooms: [
        { id: 'room-1', count: 2.8, startedAt: 1000 },
        { id: 'bad id', count: 1 },
        { count: 1 },
        null,
        { id: 'room-2', count: -3 }
      ]
    })!
    expect(parsed.maxRoomSize).toBe(32)
    expect(parsed.rooms).toEqual([
      { id: 'room-1', count: 2, startedAt: 1000 },
      { id: 'room-2', count: 0, startedAt: expect.any(Number) }
    ])

    const withPassword = parseRoomListResponse({
      type: 'rooms',
      rooms: [
        { id: 'locked', count: 1, startedAt: 1, hasPassword: true },
        { id: 'open', count: 1, startedAt: 1, hasPassword: 'yes' }
      ]
    })!
    expect(withPassword.rooms[0]?.hasPassword).toBe(true)
    expect(withPassword.rooms[1]?.hasPassword).toBeUndefined()
  })
})

describe('encodeBinaryFrame / decodeBinaryFrame', () => {
  it('中文头与二进制块往返字节完全一致', () => {
    const payload = new Uint8Array([0, 255, 128, 1, 0])
    const encoded = encodeBinaryFrame({ t: 'file-chunk', id: '文件甲', i: 3 }, payload)
    const decoded = decodeBinaryFrame(encoded)!
    expect(decoded.meta).toEqual({ t: 'file-chunk', id: '文件甲', i: 3 })
    expect(Array.from(decoded.payload)).toEqual([0, 255, 128, 1, 0])
  })

  it('拒绝头长度越界或非对象的损坏帧', () => {
    expect(decodeBinaryFrame(new Uint8Array([0, 50, 65]))).toBeNull()
    expect(decodeBinaryFrame(new Uint8Array([0]))).toBeNull()
    const arrFrame = encodeBinaryFrame({ a: 1 })
    // 手搓一个 header 为数组的合法长度帧
    const raw = new TextEncoder().encode('[1,2]')
    const manual = new Uint8Array(2 + raw.length)
    manual[0] = 0
    manual[1] = raw.length
    manual.set(raw, 2)
    expect(decodeBinaryFrame(manual)).toBeNull()
    expect(decodeBinaryFrame(arrFrame.subarray(0, 2))).toBeNull()
  })
})
