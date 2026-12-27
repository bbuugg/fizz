/** 防回归：启动失败不得假报成功；停止清模型，并发操作串行，安装取消必须等清理完成。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Context } from '@fizz/plugin-sdk/server'
import type { MagpieSettings } from '../shared/types'
import plugin from './index'
import { MagpieDaemon } from './daemon'
import { resolveBinary } from './binary'
import { fetchGatewayModels, waitForGateway } from './gateway'
import { installRelease } from './install'

vi.mock('./binary', () => ({
  resolveBinary: vi.fn(), binaryVersion: vi.fn(async () => '1.0.0'),
  dataBinaryDir: (dir: string) => `${dir}/bin`, compareVersions: () => -1,
  latestRelease: vi.fn(async () => ({ latestVersion: '2.0.0' }))
}))
vi.mock('./gateway', () => ({ fetchGatewayModels: vi.fn(), waitForGateway: vi.fn() }))
vi.mock('./install', () => ({ installRelease: vi.fn() }))
vi.mock('./daemon', async importOriginal => {
  const original = await importOriginal<typeof import('./daemon')>()
  return { ...original, MagpieDaemon: vi.fn(class {
    running = false
    pid = 123
    lastMessage = null
    start = vi.fn(async () => { this.running = true })
    stop = vi.fn(async () => { this.running = false })
  }) }
})
const model = { id: 'model-one' }
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(resolveBinary).mockResolvedValue({ path: '/fake/magpie', source: 'data' })
  vi.mocked(fetchGatewayModels).mockRejectedValue(new Error('offline'))
  vi.mocked(waitForGateway).mockResolvedValue([model])
})
function context() {
  const handlers = new Map<string, (input?: any) => Promise<any>>()
  const cleanups: Array<() => unknown> = []
  const jobs = new Map<string, { controller: AbortController; done: Promise<void> }>()
  const ctx = {
    has: () => false, disposed: false,
    storage: { dir: '/fake/storage' }, logger: { info: vi.fn(), warn: vi.fn() },
    stream: { emit: vi.fn() }, models: { register: vi.fn(() => vi.fn()), refresh: vi.fn() },
    rpc: { handle: (name: string, handler: any) => handlers.set(name, handler) },
    inject: (_deps: string[], install: (ctx: any) => unknown) => install(ctx),
    effect: (fn: () => any) => { const cleanup = fn(); if (cleanup) cleanups.push(cleanup); return cleanup },
    tasks: {
      start: vi.fn(async (input: any) => {
        const controller = new AbortController()
        const done = Promise.resolve().then(() => input.run({ signal: controller.signal, log: vi.fn() })).catch(() => undefined)
        jobs.set(input.id, { controller, done })
      }),
      cancel: vi.fn(async (id: string) => { const job = jobs.get(id); job?.controller.abort(); await job?.done })
    }
  }
  return {
    ctx, handlers,
    async mount(settings?: MagpieSettings) { await plugin.apply(ctx as unknown as Context, settings) },
    async dispose() { ctx.disposed = true; for (const fn of cleanups.reverse()) await fn() }
  }
}
const daemon = () => vi.mocked(MagpieDaemon).mock.results.at(-1)!.value as MagpieDaemon

describe('Magpie plugin lifecycle', () => {
  it('找不到二进制时 start RPC 拒绝，并保留可用的诊断接口', async () => {
    vi.mocked(resolveBinary).mockResolvedValue(null)
    const h = context(); await h.mount()
    await expect(h.handlers.get('start')!()).rejects.toThrow()
    expect((await h.handlers.get('status')!()).running).toBe(false)
    expect((await h.handlers.get('status')!()).lastError).toBeTruthy()
    await h.dispose()
  })
  it('停止托管进程后清空模型投影', async () => {
    const h = context(); await h.mount()
    expect((await h.handlers.get('status')!()).modelCount).toBe(1)
    const stopped = await h.handlers.get('stop')!()
    expect(stopped.running).toBe(false)
    expect(stopped.models).toEqual([])
    expect(stopped.modelCount).toBe(0)
    await h.dispose()
  })
  it('刷新失败不会保留已离线网关的旧模型', async () => {
    const h = context(); await h.mount()
    vi.mocked(waitForGateway).mockRejectedValueOnce(new Error('gateway unavailable'))
    await expect(h.handlers.get('refreshModels')!()).rejects.toThrow('gateway unavailable')
    expect((await h.handlers.get('status')!()).modelCount).toBe(0)
    await h.dispose()
  })
  it('重启与启动并发时，必须先完成停止再启动', async () => {
    const h = context(); await h.mount()
    const d = daemon()
    let finish!: () => void
    vi.mocked(d.stop).mockImplementationOnce(() => new Promise(resolve => { finish = () => { (d as any).running = false; resolve() } }))
    const restarting = h.handlers.get('restart')!()
    await vi.waitFor(() => expect(d.stop).toHaveBeenCalledTimes(1))
    const starting = h.handlers.get('start')!()
    await Promise.resolve(); await Promise.resolve()
    expect(d.start).toHaveBeenCalledTimes(1)
    finish()
    await Promise.all([restarting, starting])
    expect(d.start).toHaveBeenCalledTimes(2)
    await h.dispose()
  })
  it('Web 状态只返回是否配置密钥，URL 不拼接 key', async () => {
    const h = context(); const secret = 'fixed-secret-12345678'
    await h.mount({ webUi: true, webKey: secret })
    const status = await h.handlers.get('status')!()
    expect(status.webKeyConfigured).toBe(true)
    expect(JSON.stringify(status)).not.toContain(secret)
    expect(status.webURL).toBe('http://127.0.0.1:3430')
    await h.dispose()
  })
  it('安装登记宿主后台任务，取消等下载清理完成才返回', async () => {
    const h = context(); await h.mount()
    let finishCleanup!: () => void
    let downloading = false
    vi.mocked(installRelease).mockImplementationOnce(opts => new Promise((_resolve, reject) => {
      downloading = true
      opts.signal!.addEventListener('abort', () => { finishCleanup = () => reject(opts.signal!.reason) }, { once: true })
    }))
    await h.handlers.get('install')!({ id: 'install-task-123456' })
    await vi.waitFor(() => expect(downloading).toBe(true))
    expect(h.ctx.tasks.start).toHaveBeenCalledWith(expect.objectContaining({ id: 'install-task-123456' }))
    let canceled = false
    const canceling = h.handlers.get('cancelInstall')!().then(() => { canceled = true })
    await vi.waitFor(() => expect(finishCleanup).toBeTypeOf('function'))
    expect(canceled).toBe(false)
    finishCleanup(); await canceling
    expect((await h.handlers.get('status')!()).installing).toBe(false)
    await h.dispose()
  })
  it('安装失败后恢复之前托管的进程，并且仅在恢复后广播一次失败终态', async () => {
    const h = context(); await h.mount()
    vi.mocked(installRelease).mockRejectedValueOnce(new Error('download failed'))
    await h.handlers.get('install')!({ id: 'failed-install-123456' })
    await vi.waitFor(() => expect(h.ctx.stream.emit).toHaveBeenCalledWith('download', expect.objectContaining({ phase: 'error' })))
    expect(daemon().start).toHaveBeenCalledTimes(2)
    expect(daemon().running).toBe(true)
    expect(h.ctx.stream.emit.mock.calls.filter(([, p]) => p.phase === 'error')).toHaveLength(1)
    expect((await h.handlers.get('status')!()).installing).toBe(false)
    await h.dispose()
  })
  it('卸载会中断启动等待，等进程停止后再返回，不注册晚到的模型', async () => {
    const h = context()
    let waiting = false
    vi.mocked(waitForGateway).mockImplementationOnce((_url, _timeout, signal) => new Promise((_resolve, reject) => {
      waiting = true
      signal!.addEventListener('abort', () => reject(signal!.reason), { once: true })
    }))
    const mounting = h.mount()
    await vi.waitFor(() => expect(waiting).toBe(true))
    await h.dispose(); await mounting
    expect(daemon().running).toBe(false)
    expect(h.ctx.models.register).not.toHaveBeenCalled()
  })
  it('不能把外部网关的重新连接谎报成重启成功', async () => {
    vi.mocked(fetchGatewayModels).mockResolvedValue([model])
    const h = context(); await h.mount()
    await expect(h.handlers.get('restart')!()).rejects.toThrow('非托管')
    expect(daemon().start).not.toHaveBeenCalled()
    expect(daemon().stop).not.toHaveBeenCalled()
    await h.dispose()
  })
  it('配置非法 Web key 后仍能打开诊断面板，但不会启动子进程', async () => {
    const h = context(); await h.mount({ webUi: true, webKey: 'short' })
    const status = await h.handlers.get('status')!()
    expect(status.lastError).toContain('16')
    expect(status.webKeyConfigured).toBe(false)
    expect(daemon().start).not.toHaveBeenCalled()
    await h.dispose()
  })

})
