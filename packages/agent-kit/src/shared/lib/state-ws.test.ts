/** 防回归：增量清单保留未改条目的引用；重连全量覆盖基线，旧连接尾帧不能污染新状态。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fixtures = vi.hoisted(() => ({ sockets: [] as Array<{
  send: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn>
  message: (data: string) => void; opened: () => void; closed: () => void
}> }))
vi.mock('@fizz/agent-client/web-host', () => ({ openStateSocket: () => {
  const socket = { send: vi.fn(), close: vi.fn(), message: (_: string) => {}, opened: () => {}, closed: () => {} }
  fixtures.sockets.push(socket)
  return { send: socket.send, close: socket.close,
    onOpen: (cb: () => void) => { socket.opened = cb },
    onMessage: (cb: (data: string) => void) => { socket.message = cb },
    onClose: (cb: () => void) => { socket.closed = cb } }
} }))

beforeEach(() => { vi.resetModules(); fixtures.sockets = [] })
afterEach(() => { vi.useRealTimers(); vi.clearAllTimers() })

describe('state list patches', () => {
  it('合并删除与改动，重连用 init 对账并忽略旧连接帧', async () => {
    const client = await import('./state-ws')
    client.initStateClient()
    const first = fixtures.sockets[0]!
    first.opened()
    first.message(JSON.stringify({ type: 'init', snapshots: { conversations: [
      { id: 'a', title: 'old', updatedAt: 1 }, { id: 'b', updatedAt: 2 }, { id: 'c', updatedAt: 3 }
    ] } }))
    const before = client.getSnapshot<Array<{ id: string }>>('conversations')!
    first.message(JSON.stringify({ type: 'list-patch', key: 'conversations',
      remove: ['b'], upsert: [{ id: 'a', title: 'new', updatedAt: 4 }] }))
    const patched = client.getSnapshot<Array<{ id: string }>>('conversations')!
    expect(patched.map(item => item.id)).toEqual(['a', 'c'])
    expect(patched[1]).toBe(before[2])
    client.reconnectStateSocket()
    const second = fixtures.sockets[1]!
    second.message(JSON.stringify({ type: 'init', snapshots: { conversations: [{ id: 'd', updatedAt: 5 }] } }))
    first.message(JSON.stringify({ type: 'list-patch', key: 'conversations', remove: ['d'], upsert: [] }))
    expect(client.getSnapshot('conversations')).toEqual([{ id: 'd', updatedAt: 5 }])
  })

  it('应用层心跳：定时 ping，收到回帧续命，长时间无回帧自动重建连接', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    const client = await import('./state-ws')
    client.initStateClient()
    const first = fixtures.sockets[0]!
    first.opened()
    vi.advanceTimersByTime(10_000)
    expect(first.send).toHaveBeenCalledWith(JSON.stringify({ type: 'ping' }))
    // 收到任意回帧（pong / 快照）即续命：下一拍仍不重连
    first.message(JSON.stringify({ type: 'pong', at: Date.now() }))
    vi.advanceTimersByTime(10_000)
    expect(fixtures.sockets).toHaveLength(1)
    // 之后再无回帧：累计超过 30s 超时阈值，自动重建
    vi.advanceTimersByTime(35_000)
    expect(fixtures.sockets.length).toBeGreaterThan(1)
    expect(first.close).toHaveBeenCalled()
  })
})
