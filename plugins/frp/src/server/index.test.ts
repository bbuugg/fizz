/** 服务边界回归：密钥不出 RPC，配置临时文件受限；安装使用全局后台任务，取消等待清理。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context, RpcHandler } from '@fizz/plugin-sdk/server'
const f = vi.hoisted(() => ({
  resolve: vi.fn(), version: vi.fn(), release: vi.fn(), install: vi.fn(), exec: vi.fn(),
  mkdir: vi.fn(), chmod: vi.fn(), write: vi.fn(), rm: vi.fn(),
  daemon: { running: false, pid: null, binaryPath: null, lastError: null, start: vi.fn(), stop: vi.fn() }
}))
vi.mock('node:child_process', () => ({ execFile: f.exec }))
vi.mock('node:fs/promises', () => ({ mkdir: f.mkdir, chmod: f.chmod, writeFile: f.write, rm: f.rm }))
vi.mock('./binary', () => ({ resolveBinary: f.resolve, binaryVersion: f.version, latestRelease: f.release, compareVersions: () => -1 }))
vi.mock('./install', () => ({ installRelease: f.install }))
vi.mock('./daemon', () => ({ FrpDaemon: class { constructor() { return f.daemon } } }))
import plugin from './index'
function host() {
  const handlers = new Map<string, RpcHandler>()
  const tasks = new Map<string, { controller: AbortController; done: Promise<void> }>()
  const start = vi.fn(async (input: { id: string; run: (task: { signal: AbortSignal; log: (s: string) => void }) => Promise<void> }) => {
    const controller = new AbortController()
    const done = input.run({ signal: controller.signal, log: vi.fn() }).catch(() => {})
    tasks.set(input.id, { controller, done })
  })
  const ctx = {
    has: () => false, disposed: false, storage: { dir: '/plugin' }, logger: { info: vi.fn() }, stream: { emit: vi.fn() },
    rpc: { handle: (method: string, handler: RpcHandler) => handlers.set(method, handler) },
    tasks: { start, cancel: vi.fn(async (id: string) => { const task = tasks.get(id); task?.controller.abort(); await task?.done }) },
    inject: (_deps: string[], callback: (ctx: unknown) => void) => callback(ctx)
  }
  const call = async (method: string, input?: unknown) => handlers.get(method)!(input, {})
  return { ctx, call, start, tasks }
}
beforeEach(() => {
  vi.resetAllMocks()
  f.daemon.running = false
  f.daemon.pid = null
  f.daemon.binaryPath = null
  f.daemon.lastError = null
  f.resolve.mockResolvedValue({ path: '/bin/frpc', source: 'path' })
  f.version.mockResolvedValue('0.72.0')
  f.release.mockResolvedValue({ version: '0.73.0', asset: 'frp.tar.gz' })
  f.exec.mockImplementation((_file, _args, _options, callback) => callback(null, '', ''))
})
describe('FRP plugin host', () => {
  it('returns presence flags instead of plaintext credentials', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { token: 'test-private-token' })
    const status = await h.call('status')
    expect(status).toMatchObject({ hasToken: true, role: 'frpc', running: false })
    expect(JSON.stringify(status)).not.toContain('test-private-token')
    expect(f.daemon.start).not.toHaveBeenCalled()
    await dispose()
  })
  it('passes credentials only through a restricted temporary config, never argv', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { token: 'test-private-token' })
    await h.call('start')
    expect(f.write).toHaveBeenCalledWith(expect.stringMatching(/runtime\/frpc-.+\.json$/), expect.any(String), { mode: 0o600, flag: 'wx' })
    expect(JSON.parse(f.write.mock.calls[0]![1]).auth.token).toBe('test-private-token')
    expect(f.exec.mock.calls[0]![1]).toEqual(['verify', '-c', f.write.mock.calls[0]![0]])
    expect(f.daemon.start).toHaveBeenCalledWith('/bin/frpc', f.write.mock.calls[0]![0])
    await dispose()
    expect(f.rm).toHaveBeenCalledWith(f.write.mock.calls[0]![0], { force: true })
  })
  it('rejects unauthenticated starts without writing a runtime config', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, {})
    await expect(h.call('start')).rejects.toThrow('Token')
    expect(f.write).not.toHaveBeenCalled()
    await dispose()
  })
  it('registers a global task and waits for cleanup before acknowledging cancellation', async () => {
    const h = host()
    let finishCleanup: (() => void) | undefined
    const cleanup = new Promise<void>(resolve => { finishCleanup = resolve })
    let started: (() => void) | undefined
    const ready = new Promise<void>(resolve => { started = resolve })
    f.install.mockImplementation(({ signal }: { signal: AbortSignal }) => new Promise<void>((_resolve, reject) => {
      started?.()
      signal.addEventListener('abort', () => { void cleanup.then(() => reject(new Error('canceled'))) }, { once: true })
    }))
    const dispose = await plugin.apply(h.ctx as unknown as Context, { token: 'test-private-token' })
    await h.call('install', { id: 'frp-download-1234' })
    await ready
    expect(h.start.mock.calls[0]?.[0]).not.toHaveProperty('conversationId')
    expect(await h.call('status')).toMatchObject({ installing: true })
    let acknowledged = false
    const cancel = h.call('cancelInstall').then(() => { acknowledged = true })
    await Promise.resolve()
    expect(acknowledged).toBe(false)
    finishCleanup?.()
    await cancel
    expect(await h.call('status')).toMatchObject({ installing: false, installProgress: { phase: 'canceled' } })
    await dispose()
  })
})
