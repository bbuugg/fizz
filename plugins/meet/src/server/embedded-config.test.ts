/**
 * 防回归：内嵌信令专属配置（人数上限 / 下发 ICE / 房间列表开关 / 最大房间总数）
 * 独立生效且留空项正确回退「会议设置」对应值，不污染会议设置自身的本端兜底 ICE。
 */
import { describe, expect, it } from 'vitest'
import {
  buildEmbeddedIceServers,
  embeddedMaxRooms,
  embeddedRoomListEnabled,
  embeddedRoomSizeLimit
} from './embedded-config'

describe('内嵌信令专属配置', () => {
  it('人数上限独立默认 12，夹在 2–32；房间总数默认 100，支持 0 表示不限', () => {
    expect(embeddedRoomSizeLimit({})).toBe(12)
    expect(embeddedRoomSizeLimit({ signalingListenMaxRoomSize: 6 })).toBe(6)
    expect(embeddedRoomSizeLimit({ signalingListenMaxRoomSize: 1 })).toBe(2)
    expect(embeddedRoomSizeLimit({ signalingListenMaxRoomSize: 99 })).toBe(32)

    expect(embeddedMaxRooms({})).toBe(100)
    expect(embeddedMaxRooms({ signalingListenMaxRooms: 0 })).toBe(0)
    expect(embeddedMaxRooms({ signalingListenMaxRooms: 25 })).toBe(25)
    expect(embeddedMaxRooms({ signalingListenMaxRooms: -5 })).toBe(0)
  })

  it('下发 ICE 每项优先用内嵌专用值，留空回退会议设置；两者互不改写', () => {
    const base = {
      stunUrls: 'stun:meeting-stun:19302',
      turnUrl: 'turn:meeting-turn:3478',
      turnUsername: 'm-user',
      turnPassword: 'm-pass',
      maxRoomSize: 20
    }
    const fallback = buildEmbeddedIceServers(base)
    expect(fallback).toEqual([
      { urls: 'stun:meeting-stun:19302' },
      { urls: 'turn:meeting-turn:3478', username: 'm-user', credential: 'm-pass' }
    ])

    const custom = buildEmbeddedIceServers({
      ...base,
      signalingListenStunUrls: 'stun:inner-stun:3478',
      signalingListenTurnUrl: 'turn:inner-turn:3478',
      signalingListenTurnUsername: 'i-user',
      signalingListenTurnPassword: 'i-pass',
      signalingListenMaxRoomSize: 5,
      signalingListenRoomListEnabled: false,
      signalingListenMaxRooms: 3
    })
    expect(custom).toEqual([
      { urls: 'stun:inner-stun:3478' },
      { urls: 'turn:inner-turn:3478', username: 'i-user', credential: 'i-pass' }
    ])
    expect(embeddedRoomSizeLimit({ ...base, signalingListenMaxRoomSize: 5 })).toBe(5)
    expect(base.maxRoomSize).toBe(20)
  })

  it('部分覆盖 ICE 字段时只覆盖指定项，其余回退；房间列表开关默认开、可关', () => {
    const mixed = buildEmbeddedIceServers({
      stunUrls: 'stun:base-stun:3478',
      turnUrl: 'turn:base-turn:3478',
      signalingListenTurnUrl: 'turn:only-turn:3478'
    })
    expect(mixed).toEqual([
      { urls: 'stun:base-stun:3478' },
      { urls: 'turn:only-turn:3478' }
    ])
    expect(embeddedRoomListEnabled({})).toBe(true)
    expect(embeddedRoomListEnabled({ signalingListenRoomListEnabled: false })).toBe(false)
    expect(embeddedRoomListEnabled({ signalingListenRoomListEnabled: 'false' })).toBe(false)
  })
})
