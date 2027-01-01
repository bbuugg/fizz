/** 监督器防回归：假 IPC/假进程验证心跳、崩溃、清理和插件间隔离，绝不 fork 真实进程。 */
import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAppContext } from './context'
import { ModelsService } from './services/models'
import { RpcService } from './services/rpc'
import { PluginDataTransferService } from './services/data-transfer'
import { ProcessWire } from './process-wire'
import type { PluginDescriptor } from './types'

const state = vi.hoisted(() => ({
  children: [] as any[],
  killers: [] as Array<{ command: string; args: string[] }>,
  rpc: false, hangMount: false, transfer: false, models: [] as any[]
}))
vi.mock('node:child_process', () => ({
  fork: vi.fn(() => {
    const child = new EventEmitter() as any
    child.pid = 12345 + state.children.length
    child.connected = true
    child.kill = vi.fn()
    const remote = new ProcessWire(message => { queueMicrotask(() => child.emit('message', message)) }, vi.fn())
    remote.expose(() => state.hangMount ? new Promise(() => {}) : ({
      tools: [], hooks: [], speech: [], prompt: [], models: state.models, rpc: state.rpc ? [{ method: 'wait', timeoutMs: 0, invoke: (payload: unknown, call: { signal: AbortSignal }) =>
        payload === 'fast' ? 'ok' : new Promise(resolve => call.signal.addEventListener('abort', () => resolve('cancelled'))) }] : [], ws: null,
      dataTransfer: state.transfer ? [{
        id: 'items',
        export: async () => ({ data: { list: [1, 2] }, itemCount: 2 }),
        import: async (data: unknown) => ({ added: Array.isArray(data) ? data.length : 0 })
      }] : [],
      dispose: () => {}
    }))
    child.send = (message: any, callback: any) => { void remote.receive(message); callback?.() }
    child.remote = remote
    state.children.push(child)
    return child
  }),
  // Windows 下监督器用 taskkill 杀进程树，必须 mock 掉，绝不真实 spawn
  spawn: vi.fn((command: string, args: string[] = []) => {
    state.killers.push({ command, args })
    return new EventEmitter()
  })
}))
vi.mock('node:fs', async importOriginal => ({ ...(await importOriginal<typeof import('node:fs')>()), existsSync: () => true }))

import { isolatedPlugin, stopPluginProcesses } from './process-host'
import { pluginBreaker } from './resilience'
const descriptor = (id: string) => ({ id, name: id, file: '/fake/index.ts', source: 'user' }) as PluginDescriptor

beforeEach(() => {
  state.children = []; state.killers = []; state.rpc = false; state.hangMount = false; state.transfer = false; state.models = []; pluginBreaker.reset()
  vi.spyOn(process, 'kill').mockReturnValue(true)
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  stopPluginProcesses()
  for (const child of state.children) child.remote.close()
  vi.useRealTimers(); vi.restoreAllMocks()
})
/** 实际收到终止信号的子进程 pid 列表（Windows 走 taskkill 进程树，POSIX 走进程组 SIGKILL）。 */
function killedPids(): number[] {
  if (process.platform === 'win32') {
    return state.killers.filter(k => k.command === 'taskkill')
      .map(k => Number(k.args[k.args.indexOf('/PID') + 1]))
  }
  return vi.mocked(process.kill).mock.calls.map(([pid]) => Number(pid)).filter(pid => pid < 0).map(pid => -pid)
}
function expectOnlyKilled(pid: number): void {
  expect(killedPids()).toEqual([pid])
  if (process.platform === 'win32') {
    expect(state.killers).toEqual([{ command: 'taskkill', args: ['/PID', String(pid), '/T', '/F'] }])
    expect(process.kill).not.toHaveBeenCalled()
  } else {
    expect(process.kill).toHaveBeenCalledWith(-pid, 'SIGKILL')
  }
}
describe('plugin process supervisor', () => {
  it('取消单个 RPC 不杀进程；不限时 RPC 不被 IPC 默认上限截断', async () => {
    vi.useFakeTimers()
    state.rpc = true
    const root = createAppContext()
    root.set('rpc', new RpcService(root))
    const fork = root.plugin(isolatedPlugin(descriptor('rpc'), 'v1'))
    await fork.ready
    const controller = new AbortController()
    const slow = root.rpc.invoke('wait', 'slow', { signal: controller.signal })
    const outcome = Promise.allSettled([slow])
    for (let i = 0; i < 38; i++) {
      state.children[0].emit('message', { type: 'heartbeat' })
      await vi.advanceTimersByTimeAsync(5000)
    }
    controller.abort()
    await outcome
    expect(killedPids()).toEqual([])
    expect(await root.rpc.invoke('wait', 'fast', {})).toBe('ok')
    await root.dispose()
  })
  it('只有坏插件被终止，健康插件仍可用；崩溃会留下熔断计数', async () => {
    const root = createAppContext()
    const bad = root.plugin(isolatedPlugin(descriptor('bad'), 'v1'))
    await bad.ready
    const good = root.plugin(isolatedPlugin(descriptor('good'), 'v1'))
    await good.ready
    const badPid = state.children[0].pid
    state.children[0].emit('exit', 1, null)
    expect(bad.ctx.disposed).toBe(true)
    expect(good.ctx.disposed).toBe(false)
    expect(state.children[1].kill).not.toHaveBeenCalled()
    expect(pluginBreaker.status()).toEqual([expect.objectContaining({ id: 'bad', failures: 1 })])
    expectOnlyKilled(badPid)
    await root.dispose()
  })
  it('模块求值 / apply 同步卡死没有心跳时，主进程定时器仍能终止它', async () => {
    vi.useFakeTimers()
    state.hangMount = true
    const root = createAppContext()
    const fork = root.plugin(isolatedPlugin(descriptor('stuck'), 'v1'))
    const assertion = expect(fork.ready).rejects.toThrow('15000ms')
    await vi.advanceTimersByTimeAsync(11_001)
    expect(killedPids()).toEqual([])
    await vi.advanceTimersByTimeAsync(4000)
    await assertion
    expect(fork.ctx.disposed).toBe(true)
    const pid = state.children[0].pid
    expectOnlyKilled(pid)
    expect(vi.getTimerCount()).toBe(0)
    expect(pluginBreaker.status()).toEqual([expect.objectContaining({ id: 'stuck', failures: 1 })])
    await vi.advanceTimersByTimeAsync(30_000)
    expectOnlyKilled(pid)
    await root.dispose()
  })
  it('挂载完成后才开始心跳超时监督', async () => {
    vi.useFakeTimers()
    const root = createAppContext()
    await root.plugin(isolatedPlugin(descriptor('silent'), 'v1')).ready
    await vi.advanceTimersByTimeAsync(11_001)
    expectOnlyKilled(state.children[0].pid)
    await root.dispose()
  })
  it('显式停用不记为插件崩溃，且只停止指定插件的子进程', async () => {
    const root = createAppContext()
    const first = root.plugin(isolatedPlugin(descriptor('one'), 'v1'))
    const second = root.plugin(isolatedPlugin(descriptor('two'), 'v1'))
    await Promise.all([first.ready, second.ready])
    const firstPid = state.children[0].pid
    stopPluginProcesses('one')
    expectOnlyKilled(firstPid)
    for (let i = 0; i < 20; i++) await Promise.resolve()
    expect(pluginBreaker.status()).toEqual([])
    expect(second.ctx.disposed).toBe(false)
    await root.dispose()
  })
  it('隔离插件刷新模型时把子进程注册表同步回宿主并通知刷新', async () => {
    const root = createAppContext()
    const changed = vi.fn()
    root.set('models', new ModelsService(root, changed))
    state.models = [{ id: 'old', kind: 'openai-compatible', models: [{ id: 'a' }], source: 'child' }]
    const fork = root.plugin(isolatedPlugin(descriptor('models'), 'v1'))
    await fork.ready
    expect(root.models.list().map(m => m.id)).toEqual(['old'])
    state.children[0].remote.event({
      kind: 'models-refresh',
      models: [{ id: 'new', kind: 'openai-compatible', models: [{ id: 'b' }], source: 'child' }]
    })
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(root.models.list().map(m => m.id)).toEqual(['new'])
    expect(changed).toHaveBeenCalledOnce()
    await root.dispose()
  })
  it('隔离插件的数据集处理器经 ProcessWire 代理回宿主并保留导入上下文', async () => {
    state.transfer = true
    const root = createAppContext()
    root.set('dataTransfer', new PluginDataTransferService(root, [{ id: 'items', title: '条目', direction: 'both' }]))
    await root.plugin(isolatedPlugin(descriptor('transfer'), 'v1')).ready
    expect(await root.dataTransfer.exportDataset('items')).toEqual({ data: { list: [1, 2] }, itemCount: 2 })
    expect(await root.dataTransfer.importDataset('items', [1, 2, 3], {
      pluginId: 'transfer',
      datasetId: 'items',
      packageVersion: 1,
      exportedAt: 1
    })).toEqual({ added: 3 })
    await root.dispose()
  })
  it('停用 / 卸载先关闭 IPC 后，effect 回收不再向已关闭的插件进程发 dispose，也不打印回收失败告警', async () => {
    const root = createAppContext()
    const fork = root.plugin(isolatedPlugin(descriptor('gone'), 'v1'))
    await fork.ready
    stopPluginProcesses('gone')
    // stop() 内部的 dispose 是 fire-and-forget，等它把 effect 回收跑完
    for (let i = 0; i < 20; i++) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 0))
    const warn = vi.mocked(console.warn).mock.calls.map(args => args.map(String).join(' '))
    expect(warn.filter(message => message.includes('effect 回收失败'))).toEqual([])
    await root.dispose()
  })
})
