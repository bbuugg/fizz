/** 防回归：状态增量显式协商、首次 / 重连发全量；异步 flush 中的再次标脏不得丢失或重入。 */
import { EventEmitter } from 'node:events'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const f = vi.hoisted(() => ({
  listeners: new Map<string, (...args: unknown[]) => void>(),
  conversations: [] as Array<{ id: string; updatedAt: number }>,
  container: vi.fn(async () => ({ available: false })),
}))
vi.mock('ws', () => ({ WebSocketServer: class {
  handleUpgrade(req: { client: unknown }, _socket: unknown, _head: unknown, callback: (ws: unknown) => void) { callback(req.client) }
} }))
vi.mock('node:child_process', () => ({ spawn: () => ({
  stdout: { on: vi.fn() }, stderr: { on: vi.fn() },
  on(event: string, callback: (code: number) => void) { if (event === 'exit') void Promise.resolve().then(() => callback(0)); return this },
}) }))
vi.mock('./state', () => ({
  stateBus: { on: (event: string, callback: (...args: unknown[]) => void) => f.listeners.set(event, callback) },
  eventBus: { on: vi.fn() }, markDirty: vi.fn(),
  domain: new Proxy({}, { get: (_, key) => () => key === 'listConversations' ? f.conversations : [] }),
  triggerDomain: { listTriggers: () => [] },
}))
vi.mock('./skill-roots', () => ({ listServerSkills: async () => ({ skills: [] }) }))
vi.mock('./acp-agent-views', () => ({ acpAgentViews: () => [] }))
vi.mock('./lib/ws', () => ({ rejectSocket: vi.fn() }))
vi.mock('./auth', () => ({ verifyWsToken: async () => null }))
vi.mock('./chat-run', () => ({ listActiveRuns: () => [] }))
vi.mock('./ssh/tunnels', () => ({ tunnelManager: { snapshot: () => [] } }))
vi.mock('./container-projects/lifecycle', () => ({ containerProjectsSnapshot: f.container }))
vi.mock('./container-projects/image', () => ({ onContainerImageBuildProgress: vi.fn() }))
vi.mock('./lib/docker', () => ({ watchDockerEvents: () => ({ stop: vi.fn() }) }))

class Client extends EventEmitter {
  OPEN = 1
  readyState = 1
  send = vi.fn()
  frames() { return this.send.mock.calls.map(([raw]) => JSON.parse(raw as string) as { type: string; key?: string; snapshots?: Record<string, unknown>; upsert?: unknown[] }) }
}

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  f.listeners.clear()
  f.conversations = [{ id: 'a', updatedAt: 1 }]
  f.container.mockReset().mockResolvedValue({ available: false })
  // git / docker 均是假件，不起服务器、不启动真实进程。
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers() })

describe('state ws broadcast', () => {
  it('旧客户端收 snapshot，协商后的客户端只收变动；重连重新发全量', async () => {
    const { handleStateUpgrade } = await import('./state-ws')
    const connect = async () => {
      const client = new Client()
      handleStateUpgrade({ client } as unknown as IncomingMessage, {} as Duplex, Buffer.alloc(0), new URL('http://localhost/api/state'), false)
      await vi.advanceTimersByTimeAsync(0)
      return client
    }
    const legacy = await connect()
    const modern = await connect()
    expect(modern.frames()[0]?.type).toBe('init')
    modern.emit('message', Buffer.from(JSON.stringify({ type: 'capabilities', listPatch: true })))
    legacy.send.mockClear(); modern.send.mockClear()
    const added = { id: 'b', updatedAt: 2 }
    f.conversations = [...f.conversations, added]
    f.listeners.get('dirty')!(['conversations'])
    await vi.advanceTimersByTimeAsync(30)
    expect(legacy.frames()).toMatchObject([{ type: 'snapshot', key: 'conversations' }])
    expect(modern.frames()).toMatchObject([{ type: 'list-patch', upsert: [added] }])
    const reconnected = await connect()
    expect(reconnected.frames()[0]?.snapshots?.conversations).toEqual(f.conversations)
  })

  it('flush 未结束时不重入，期间标脏在下一批补发', async () => {
    await import('./state-ws')
    let release!: (value: { available: boolean }) => void
    f.container.mockImplementationOnce(() => new Promise(resolve => { release = resolve }))
    f.listeners.get('dirty')!(['containerProjects'])
    await vi.advanceTimersByTimeAsync(30)
    f.listeners.get('dirty')!(['containerProjects'])
    await vi.advanceTimersByTimeAsync(60)
    expect(f.container).toHaveBeenCalledTimes(1)
    release({ available: false })
    await vi.advanceTimersByTimeAsync(30)
    expect(f.container).toHaveBeenCalledTimes(2)
  })
})
