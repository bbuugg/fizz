/** 防回归：服务端协议心跳容忍单轮丢包，关闭后不再 ping 或回收。 */
import { EventEmitter } from 'node:events'
import type { WebSocket } from 'ws'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { attachSocketHeartbeat } from './ws'

function setup() {
  vi.useFakeTimers()
  const socket = Object.assign(new EventEmitter(), { ping: vi.fn(), terminate: vi.fn() })
  attachSocketHeartbeat(socket as unknown as WebSocket, 'test')
  return socket
}

afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers() })

describe('协议层心跳', () => {
  it('pong 清零连续未响应次数，连续两轮超时只断一次', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const socket = setup()
    vi.advanceTimersByTime(60_000)
    expect(socket.ping).toHaveBeenCalledTimes(2)
    socket.emit('pong')
    vi.advanceTimersByTime(60_000)
    expect(socket.terminate).not.toHaveBeenCalled()
    vi.advanceTimersByTime(90_000)
    expect(socket.terminate).toHaveBeenCalledOnce()
  })
  it.each(['close', 'error'])('%s 清掉定时器', event => {
    const socket = setup()
    socket.emit(event)
    expect(vi.getTimerCount()).toBe(0)
  })
})
