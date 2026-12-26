/** 防止停止期间重新挂载、文件替换期间读旧代码以及迟到的挂载覆盖新实例。 */
import { describe, expect, it, vi } from 'vitest'
import { PluginLifecycle } from './plugin-lifecycle'

describe('插件生命周期', () => {
  it('合并同代挂载、停止封口并等待迟到实例清理', async () => {
    const manager = new PluginLifecycle<string>()
    const dispose = vi.fn(async (_value: string) => {})
    let ready!: (value: string) => void
    const mount = vi.fn(() => new Promise<string>(resolve => { ready = resolve }))
    const start = () => manager.ensure('x', '1', mount, dispose, () => true)
    const both = Promise.allSettled([start(), start()])
    await Promise.resolve()
    expect(mount).toHaveBeenCalledTimes(1)
    const stop = manager.stop('x', dispose)
    await expect(start()).rejects.toThrow()
    ready('old')
    await stop
    expect((await both).map(item => item.status)).toEqual(['rejected', 'rejected'])
    expect(dispose).toHaveBeenCalledExactlyOnceWith('old')
    expect(manager.state('x')).toBe('idle')
  })
  it('同指纹复用，重挂先回收，失败可重试', async () => {
    const manager = new PluginLifecycle<string>()
    const dispose = vi.fn(async (_value: string) => {})
    const start = (rev: string) => manager.ensure('x', rev, async () => rev, dispose, () => true)
    await start('1'); await start('1'); await start('2')
    expect(dispose).toHaveBeenCalledExactlyOnceWith('1')
    await expect(manager.ensure('x', '3', async () => { throw Error('oops') }, dispose, () => true)).rejects.toThrow('oops')
    expect(manager.state('x')).toBe('failed')
    expect(await start('3')).toBe('3')
  })
})
