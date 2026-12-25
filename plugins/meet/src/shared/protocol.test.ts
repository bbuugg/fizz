/**
 * 防回归：会议房间号校验、STUN/TURN 设置拼装与二进制文件分块帧编解码。
 */
import { describe, expect, it } from 'vitest'
import {
  buildIceServers,
  decodeBinaryFrame,
  encodeBinaryFrame,
  normalizePeerName,
  normalizeRoomId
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
