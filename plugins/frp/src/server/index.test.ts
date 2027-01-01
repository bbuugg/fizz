/** 服务边界回归：密钥不出 RPC，配置临时文件受限；两端队列、失败与清理隔离，安装取消等待清理。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context, RpcHandler } from '@fizz/plugin-sdk/server'
const f = vi.hoisted(() => ({
  resolve: vi.fn(), version: vi.fn(), release: vi.fn(), install: vi.fn(), exec: vi.fn(),
  mkdir: vi.fn(), chmod: vi.fn(), write: vi.fn(), rm: vi.fn(),
  daemons: [] as Array<{ running: boolean; pid: number | null; binaryPath: string | null; lastError: string | null; start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> }>
}))
vi.mock('node:child_process', () => ({ execFile: f.exec }))
vi.mock('node:fs/promises', () => ({ mkdir: f.mkdir, chmod: f.chmod, writeFile: f.write, rm: f.rm }))
vi.mock('./binary', () => ({ resolveBinary: f.resolve, binaryVersion: f.version, latestRelease: f.release, compareVersions: () => -1 }))
vi.mock('./install', () => ({ installRelease: f.install }))
vi.mock('./daemon', () => ({ FrpDaemon: class {
  constructor() {
    const daemon = { running: false, pid: null as number | null, binaryPath: null as string | null, lastError: null as string | null,
      start: vi.fn(async (binary: string) => { daemon.running = true; daemon.binaryPath = binary; daemon.pid = 40 + f.daemons.indexOf(daemon) }),
      stop: vi.fn(async () => { daemon.running = false; daemon.binaryPath = null; daemon.pid = null }) }
    f.daemons.push(daemon)
    return daemon
  }
} }))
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
    has: () => false, disposed: false, storage: { dir: '/plugin' }, logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() }, stream: { emit: vi.fn() },
    rpc: { handle: (method: string, handler: RpcHandler) => handlers.set(method, handler) },
    tasks: { start, cancel: vi.fn(async (id: string) => { const task = tasks.get(id); task?.controller.abort(); await task?.done }) },
    inject: (_deps: string[], callback: (ctx: unknown) => void) => callback(ctx)
  }
  const call = async (method: string, input?: unknown) => handlers.get(method)!(input, {})
  return { ctx, call, start, tasks }
}
beforeEach(() => {
  vi.resetAllMocks()
  f.daemons.length = 0
  f.resolve.mockImplementation(async (_dir, role) => ({ path: `/bin/${role}`, source: 'path' }))
  f.version.mockResolvedValue('0.72.0')
  f.release.mockResolvedValue({ version: '0.73.0', asset: 'frp.tar.gz' })
  f.exec.mockImplementation((_file, _args, _options, callback) => callback(null, '', ''))
})
describe('FRP plugin host', () => {
  it('returns presence flags instead of plaintext credentials', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { token: 'test-private-token' })
    const status = await h.call('status')
    expect(status).toMatchObject({ frpc: { hasToken: true, running: false, autoStart: false }, frps: { hasToken: false, running: false, autoStart: false }, hasLegacySettings: true })
    expect(JSON.stringify(status)).not.toContain('test-private-token')
    expect(f.daemons.every(daemon => daemon.start.mock.calls.length === 0)).toBe(true)
    await dispose()
  })
  it('passes credentials only through a restricted temporary config, never argv', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { token: 'test-private-token' })
    await h.call('start', { role: 'frpc' })
    expect(f.write).toHaveBeenCalledWith(expect.stringMatching(/runtime\/frpc-.+\.json$/), expect.any(String), { mode: 0o600, flag: 'wx' })
    expect(JSON.parse(f.write.mock.calls[0]![1]).auth.token).toBe('test-private-token')
    expect(f.exec.mock.calls[0]![1]).toEqual(['verify', '-c', f.write.mock.calls[0]![0]])
    expect(f.daemons[0]!.start).toHaveBeenCalledWith('/bin/frpc', f.write.mock.calls[0]![0])
    await dispose()
    expect(f.rm).toHaveBeenCalledWith(f.write.mock.calls[0]![0], { force: true })
  })
  it('rejects unauthenticated starts without writing a runtime config', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, {})
    expect(await h.call('status')).toMatchObject({ hasLegacySettings: false })
    await expect(h.call('start', { role: 'frpc' })).rejects.toThrow('Token')
    expect(f.write).not.toHaveBeenCalled()
    await dispose()
  })
  it('runs both roles and stops or restarts only the requested process', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { frpcToken: 'client-secret', frpsToken: 'server-secret' })
    await Promise.all([h.call('start', { role: 'frpc' }), h.call('start', { role: 'frps' })])
    const both = await h.call('status')
    expect(both).toMatchObject({ frpc: { running: true }, frps: { running: true } })
    expect(f.write.mock.calls).toHaveLength(2)
    expect(new Set(f.write.mock.calls.map(args => args[0])).size).toBe(2)
    expect(JSON.stringify(both)).not.toMatch(/client-secret|server-secret/)
    await h.call('stop', { role: 'frpc' })
    expect(await h.call('status')).toMatchObject({ frpc: { running: false }, frps: { running: true } })
    expect(f.daemons[1]!.stop).not.toHaveBeenCalled()
    await h.call('restart', { role: 'frpc' })
    expect(await h.call('status')).toMatchObject({ frpc: { running: true }, frps: { running: true } })
    expect(f.daemons[1]!.start).toHaveBeenCalledTimes(1)
    await dispose()
    expect(f.daemons.every(daemon => !daemon.running)).toBe(true)
  })
  it('isolates failed client configuration from server startup and exposes a redacted role error', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { frpcToken: 'client-secret', frpsToken: 'server-secret', proxies: 'invalid' })
    await expect(h.call('start', { role: 'frpc' })).rejects.toThrow()
    await h.call('start', { role: 'frps' })
    expect(await h.call('status')).toMatchObject({ frpc: { running: false, lastError: expect.any(String) }, frps: { running: true, lastError: null } })
    await dispose()
  })
  it('preserves only the legacy selected role and exposes its effective automatic startup flag', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { role: 'frps', autoStart: true, token: 'legacy-secret' })
    expect(await h.call('status')).toMatchObject({
      hasLegacySettings: true,
      frpc: { autoStart: false, running: false, hasToken: false },
      frps: { autoStart: true, running: true, hasToken: true }
    })
    expect(f.daemons[0]!.start).not.toHaveBeenCalled()
    await dispose()
  })
  it('requires an explicit valid role for process controls', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, {})
    await expect(h.call('start')).rejects.toThrow('运行模式')
    await expect(h.call('stop', { role: '__proto__' })).rejects.toThrow('运行模式')
    await expect(h.call('restart', { role: 'both' })).rejects.toThrow('运行模式')
    await dispose()
  })
  it('independently autostarts both roles even when one cannot start', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { frpcAutoStart: true, frpsAutoStart: true, frpsToken: 'server-secret' })
    expect(await h.call('status')).toMatchObject({ frpc: { running: false, lastError: expect.any(String) }, frps: { running: true } })
    await dispose()
  })
  it('does not block the server queue behind a client verify, but serializes controls on the same role', async () => {
    const h = host()
    let finishVerify!: () => void
    let verifying!: () => void
    const ready = new Promise<void>(resolve => { verifying = resolve })
    f.exec.mockImplementationOnce((_file, _args, _options, callback) => {
      finishVerify = () => callback(null, '', '')
      verifying()
    })
    const dispose = await plugin.apply(h.ctx as unknown as Context, { frpcToken: 'client', frpsToken: 'server' })
    const client = h.call('start', { role: 'frpc' })
    await ready
    const stopClient = h.call('stop', { role: 'frpc' })
    await h.call('start', { role: 'frps' })
    expect(f.daemons[0]!.stop).not.toHaveBeenCalled()
    expect(await h.call('status')).toMatchObject({ frpc: { running: false }, frps: { running: true } })
    finishVerify()
    await client
    await stopClient
    expect(f.daemons[0]!.start).toHaveBeenCalledTimes(1)
    expect(await h.call('status')).toMatchObject({ frpc: { running: false }, frps: { running: true } })
    await dispose()
  })
  it('redacts both credentials on every role-tagged error line and cleans only the failed role config', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { frpcToken: 'client-private', frpsToken: 'server-private' })
    await h.call('start', { role: 'frps' })
    const serverFile = f.write.mock.calls[0]![0]
    f.exec.mockImplementationOnce((_file, _args, _options, callback) => callback(new Error('client-private\nserver-private'), '', ''))
    await expect(h.call('start', { role: 'frpc' })).rejects.toThrow('[REDACTED]')
    expect(h.ctx.logger.warn.mock.calls.map(args => args[0]).slice(-2))
      .toEqual(['[frp] [frpc] [REDACTED]', '[frp] [frpc] [REDACTED]'])
    expect(h.ctx.stream.emit).not.toHaveBeenCalledWith('log', expect.anything())
    expect(JSON.stringify([await h.call('status'), h.ctx.logger.info.mock.calls, h.ctx.logger.warn.mock.calls, h.ctx.stream.emit.mock.calls]))
      .not.toMatch(/client-private|server-private/)
    expect(f.rm).toHaveBeenCalledWith(f.write.mock.calls[1]![0], { force: true })
    expect(f.rm).not.toHaveBeenCalledWith(serverFile, expect.anything())
    expect(await h.call('status')).toMatchObject({ frpc: { running: false }, frps: { running: true, lastError: null } })
    await dispose()
  })
  it('still stops the other role when one role fails to stop during disposal', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { frpcToken: 'client', frpsToken: 'server' })
    await h.call('start', { role: 'frpc' })
    await h.call('start', { role: 'frps' })
    f.daemons[0]!.stop.mockRejectedValueOnce(new Error('stop failed'))
    await expect(dispose()).rejects.toThrow('stop failed')
    expect(f.daemons[1]!.stop).toHaveBeenCalledTimes(1)
    expect(f.rm).toHaveBeenCalledWith(f.write.mock.calls[1]![0], { force: true })
    expect(f.rm).not.toHaveBeenCalledWith(f.write.mock.calls[0]![0], expect.anything())
  })
  it('keeps stop failures isolated to their role and reports a redacted error', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { frpcToken: 'client-private', frpsToken: 'server-private' })
    await h.call('start', { role: 'frpc' })
    await h.call('start', { role: 'frps' })
    f.daemons[0]!.stop.mockRejectedValueOnce(new Error('client-private server-private stop failed'))
    await expect(h.call('stop', { role: 'frpc' })).rejects.toThrow('[REDACTED] [REDACTED] stop failed')
    expect(await h.call('status')).toMatchObject({ frpc: { running: true, lastError: '[REDACTED] [REDACTED] stop failed' }, frps: { running: true, lastError: null } })
    await dispose()
  })
  it('waits for in-flight verification during disposal without spawning after shutdown begins', async () => {
    const h = host()
    const dispose = await plugin.apply(h.ctx as unknown as Context, { frpcToken: 'client', frpsToken: 'server' })
    await h.call('start', { role: 'frps' })
    let finishVerify!: () => void
    let verifying!: () => void
    const ready = new Promise<void>(resolve => { verifying = resolve })
    f.exec.mockImplementationOnce((_file, _args, _options, callback) => {
      finishVerify = () => callback(null, '', '')
      verifying()
    })
    const request = expect(h.call('start', { role: 'frpc' })).rejects.toThrow('插件已停用')
    await ready
    let disposed = false
    const disposing = dispose().then(() => { disposed = true })
    await vi.waitFor(() => expect(f.daemons[1]!.stop).toHaveBeenCalledTimes(1))
    expect(disposed).toBe(false)
    finishVerify()
    await request
    await disposing
    expect(f.daemons[0]!.start).not.toHaveBeenCalled()
    expect(f.rm).toHaveBeenCalledWith(f.write.mock.calls[0]![0], { force: true })
    expect(f.rm).toHaveBeenCalledWith(f.write.mock.calls[1]![0], { force: true })
  })
  it('detects versions from the independent custom binary paths', async () => {
    const h = host()
    f.resolve.mockImplementation(async (_dir, _role, path) => ({ path, source: 'setting' }))
    f.version.mockImplementation(async (path: string) => path === '/custom/frpc' ? '0.71.0' : '0.72.0')
    const dispose = await plugin.apply(h.ctx as unknown as Context, { frpcBinaryPath: '/custom/frpc', frpsBinaryPath: '/custom/frps' })
    expect(await h.call('checkUpdate')).toMatchObject({ currentVersions: { frpc: '0.71.0', frps: '0.72.0' }, latestVersion: '0.73.0' })
    expect(f.resolve).toHaveBeenCalledWith('/plugin', 'frpc', '/custom/frpc')
    expect(f.resolve).toHaveBeenCalledWith('/plugin', 'frps', '/custom/frps')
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
    const dispose = await plugin.apply(h.ctx as unknown as Context, { frpcToken: 'client-private', frpsToken: 'server-private' })
    await h.call('start', { role: 'frpc' })
    await h.call('start', { role: 'frps' })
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
    expect(await h.call('status')).toMatchObject({ installing: false, installProgress: { phase: 'canceled' }, frpc: { running: true }, frps: { running: true } })
    await dispose()
  })
})
