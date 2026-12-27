/** 防止迁为插件后常驻轮询顺带读取进程表，或卸载后采样定时器仍在运行。 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import plugin from './index'
import { listSystemTasks, killSystemTask } from './server/system-tasks/index'

vi.mock('./server/system-tasks/index', () => ({ listSystemTasks: vi.fn(), killSystemTask: vi.fn() }))
vi.mock('node:fs/promises', () => ({ readFile: vi.fn(async () => ''), statfs: vi.fn() }))
vi.mock('node:os', () => ({
  arch: () => 'x64', availableParallelism: () => 1, cpus: () => [], freemem: () => 30,
  hostname: () => 'test', platform: () => 'linux', release: () => 'test', totalmem: () => 100
}))

function mount() {
  const methods = new Map<string, (input?: unknown) => unknown>()
  let dispose: (() => void) | undefined
  const ctx = {
    rpc: { handle: (name: string, handler: (input?: unknown) => unknown) => methods.set(name, handler) },
    inject: (_deps: string[], setup: (service: unknown) => () => void) => { dispose = setup(ctx) }
  }
  plugin.apply(ctx as unknown as Parameters<typeof plugin.apply>[0], { refreshIntervalMs: '5000' })
  return { call: (name: string, input?: unknown) => methods.get(name)!(input), stop: () => dispose!() }
}

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks() })

describe('系统监控插件生命周期', () => {
  it('徽标只读指标，进程表按需读取，停用后不再采样', async () => {
    vi.useFakeTimers()
    const monitor = mount()
    await vi.advanceTimersByTimeAsync(2000)
    expect(await monitor.call('metrics', false)).toMatchObject({
      refreshIntervalMs: 5000, snapshot: { memUsedPercent: 70, disks: [] }, history: [{}, {}]
    })
    expect(listSystemTasks).not.toHaveBeenCalled()
    await monitor.call('tasks')
    expect(listSystemTasks).toHaveBeenCalledOnce()
    monitor.stop()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('首帧还在采集时卸载也不会重新排定时器，拒绝非数字 PID', async () => {
    vi.useFakeTimers()
    const monitor = mount()
    expect(() => monitor.call('kill', { pid: '12' })).toThrow('PID')
    expect(killSystemTask).not.toHaveBeenCalled()
    monitor.stop()
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
