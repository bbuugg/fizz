/**
 * 防回归：外部信令房间列表订阅 — 首次请求 `list-rooms`、持续接收服务器推送的 `rooms`、
 * 刷新重发请求、断线按间隔重连（重连期间手动刷新立即重连且不再叠定时器）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { watchSignalingRooms } from './signaling'

class FakeWebSocket {
  static CONNECTING = 0
  static OPEN = 1
  static CLOSING = 2
  static CLOSED = 3
  static instances: FakeWebSocket[] = []

  url: string
  readyState = FakeWebSocket.CONNECTING
  binaryType = ''
  sent: string[] = []
  private listeners = new Map<string, Set<(event: unknown) => void>>()

  constructor(url: string) {
    this.url = url
    FakeWebSocket.instances.push(this)
  }

  addEventListener(type: string, cb: (event: unknown) => void): void {
    let set = this.listeners.get(type)
    if (!set) {
      set = new Set()
      this.listeners.set(type, set)
    }
    set.add(cb)
  }

  removeEventListener(type: string, cb: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(cb)
  }

  send(data: string): void {
    if (this.readyState !== FakeWebSocket.OPEN) throw new Error('not open')
    this.sent.push(data)
  }

  close(): void {
    if (this.readyState === FakeWebSocket.CLOSED) return
    this.readyState = FakeWebSocket.CLOSED
    this.emit('close', {})
  }

  emit(type: string, event: unknown): void {
    for (const cb of [...(this.listeners.get(type) ?? [])]) cb(event)
  }

  open(): void {
    this.readyState = FakeWebSocket.OPEN
    this.emit('open', {})
  }

  message(data: unknown): void {
    this.emit('message', { data })
  }

  serverClose(): void {
    this.readyState = FakeWebSocket.CLOSED
    this.emit('close', {})
  }
}

beforeEach(() => {
  FakeWebSocket.instances = []
  vi.stubGlobal('WebSocket', FakeWebSocket)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('watchSignalingRooms', () => {
  it('连上后发 list-rooms，持续接收房间列表推送，刷新重发请求', () => {
    const onRooms = vi.fn()
    const onError = vi.fn()
    const watch = watchSignalingRooms('ws://meet.test/ws', { onRooms, onError })

    expect(FakeWebSocket.instances).toHaveLength(1)
    const ws = FakeWebSocket.instances[0]!
    expect(ws.url).toBe('ws://meet.test/ws')
    ws.open()
    expect(ws.sent).toEqual([JSON.stringify({ type: 'list-rooms' })])

    ws.message(
      JSON.stringify({
        type: 'rooms',
        rooms: [{ id: 'room-a', count: 1, startedAt: 100 }],
        maxRoomSize: 12
      })
    )
    expect(onRooms).toHaveBeenLastCalledWith({
      rooms: [{ id: 'room-a', count: 1, startedAt: 100 }],
      maxRoomSize: 12
    })

    // 房间变化由服务器主动推送，不需要再发请求
    ws.message(JSON.stringify({ type: 'rooms', rooms: [], maxRoomSize: 12 }))
    expect(onRooms).toHaveBeenLastCalledWith({ rooms: [], maxRoomSize: 12 })

    watch.refresh()
    expect(ws.sent).toHaveLength(2)
    expect(ws.sent[1]).toBe(JSON.stringify({ type: 'list-rooms' }))

    ws.message(JSON.stringify({ type: 'error', message: '房间列表已关闭' }))
    expect(onError).toHaveBeenCalledWith('房间列表已关闭')

    watch.close()
    expect(onRooms).toHaveBeenCalledTimes(2)
    expect(FakeWebSocket.instances).toHaveLength(1)
  })

  it('断线后提示一次并按间隔重连；重连间隙手动刷新立即重连且不重复定时器', () => {
    vi.useFakeTimers()
    const onRooms = vi.fn()
    const onError = vi.fn()
    const watch = watchSignalingRooms('ws://meet.test/ws', {
      onRooms,
      onError,
      reconnectMs: 1000
    })
    const first = FakeWebSocket.instances[0]!
    first.open()
    first.serverClose()
    expect(onError).toHaveBeenCalledTimes(1)

    watch.refresh()
    expect(FakeWebSocket.instances).toHaveLength(2)
    const second = FakeWebSocket.instances[1]!
    second.open()
    expect(second.sent).toEqual([JSON.stringify({ type: 'list-rooms' })])

    vi.advanceTimersByTime(5000)
    expect(FakeWebSocket.instances).toHaveLength(2)

    second.serverClose()
    vi.advanceTimersByTime(1000)
    expect(FakeWebSocket.instances).toHaveLength(3)

    watch.close()
    vi.advanceTimersByTime(5000)
    expect(FakeWebSocket.instances).toHaveLength(3)
  })
})
