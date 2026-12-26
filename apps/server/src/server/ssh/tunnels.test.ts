/** 防回归：主机配置失效必须停止已运行和仍在建连的隧道；删除配置不能漏掉运行时连接。 */
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
const mocks = vi.hoisted(() => ({ connect: vi.fn(), list: vi.fn(), resolve: vi.fn(), server: vi.fn() }))
vi.mock('node:net', () => ({ default: { createServer: mocks.server } }))
vi.mock('./connect', () => ({ connectWithJumps: mocks.connect }))
vi.mock('../state', () => ({ domain: { listSshTunnels: mocks.list, resolveSshHost: mocks.resolve }, markDirty: vi.fn() }))
vi.mock('@fizz/workspace', () => ({ appLog: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }))
import { tunnelManager } from './tunnels'
const tunnel = { id: 'tunnel', hostId: 'host', type: 'remote', label: 'test', bindHost: '127.0.0.1', bindPort: 9000, targetHost: '127.0.0.1', targetPort: 8000 }
function chain() {
  return {
    client: Object.assign(new EventEmitter(), {
      forwardIn: vi.fn((_host, port, cb) => cb(null, port)), unforwardIn: vi.fn()
    }), dispose: vi.fn()
  }
}
beforeEach(() => { vi.resetAllMocks(); mocks.list.mockReturnValue([tunnel]); mocks.resolve.mockReturnValue({ id: 'host', host: 'host.example' }) })
afterEach(() => tunnelManager.stopAll())
it('配置已从清单删除仍能按运行时的 hostId 停掉隧道', async () => {
  const active = chain()
  mocks.connect.mockResolvedValue(active)
  await tunnelManager.start('tunnel')
  expect(tunnelManager.isRunning('tunnel')).toBe(true)
  mocks.list.mockReturnValue([])
  tunnelManager.stopByHost('host')
  expect(active.dispose).toHaveBeenCalled()
  expect(tunnelManager.isRunning('tunnel')).toBe(false)
})
it('主机变更取消在建隧道；迟到连接不得启动监听或覆盖新运行态', async () => {
  const old = chain()
  let complete!: (value: ReturnType<typeof chain>) => void
  let signal: AbortSignal | undefined
  mocks.connect.mockImplementationOnce((_host, opts) => {
    signal = opts?.signal
    return new Promise((resolve) => { complete = resolve })
  })
  const starting = tunnelManager.start('tunnel')
  tunnelManager.stopByHost('host')
  const fresh = chain()
  mocks.connect.mockResolvedValue(fresh)
  await tunnelManager.start('tunnel')
  complete(old)
  await starting
  expect(signal?.aborted).toBe(true)
  expect(old.dispose).toHaveBeenCalled()
  expect(old.client.forwardIn).not.toHaveBeenCalled()
  old.client.emit('close')
  expect(fresh.dispose).not.toHaveBeenCalled()
  expect(tunnelManager.isRunning('tunnel')).toBe(true)
})
it('本地监听尚未 ready 时停止：关闭待建监听，迟到的错误/回调不复活隧道', async () => {
  const active = chain()
  mocks.connect.mockResolvedValue(active)
  mocks.list.mockReturnValue([{ ...tunnel, type: 'local' }])
  let listening!: () => void
  const server = Object.assign(new EventEmitter(), {
    listen: vi.fn((_options, cb: () => void) => { listening = cb }), close: vi.fn()
  })
  mocks.server.mockReturnValue(server)
  const starting = tunnelManager.start('tunnel')
  await vi.waitFor(() => expect(server.listen).toHaveBeenCalled())
  tunnelManager.stopByHost('host')
  await starting
  expect(server.close).toHaveBeenCalled()
  expect(active.dispose).toHaveBeenCalled()
  expect(() => server.emit('error', new Error('late error'))).not.toThrow()
  listening()
  expect(tunnelManager.isRunning('tunnel')).toBe(false)
})

it('forwardIn 迟迟没有回调时停止，迟到的远端监听也必须解除', async () => {
  const active = chain()
  let complete!: (err: null, port: number) => void
  active.client.forwardIn.mockImplementation((_host, _port, cb) => { complete = cb })
  mocks.connect.mockResolvedValue(active)
  const starting = tunnelManager.start('tunnel')
  await vi.waitFor(() => expect(active.client.forwardIn).toHaveBeenCalled())
  tunnelManager.stopByHost('host')
  await starting
  complete(null, 9000)
  expect(active.dispose).toHaveBeenCalled()
  expect(active.client.unforwardIn).toHaveBeenCalledWith('127.0.0.1', 9000)
  expect(tunnelManager.isRunning('tunnel')).toBe(false)
})
