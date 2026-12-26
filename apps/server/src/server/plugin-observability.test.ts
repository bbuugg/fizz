// 防回归：启动时隔离故障，但安装事务必须知道常驻插件挂载失败才能回滚。
import { expect, it, vi } from 'vitest'
import { refreshEagerPlugins, startPluginObservability, stopPluginObservability } from './plugin-observability'

vi.mock('./plugin-roots', () => ({ discoverServerPlugins: async () => [
  { id: 'bad', enabled: true, manifest: { eager: true } },
  { id: 'good', enabled: true, manifest: { eager: true } }
] }))
const mount = vi.hoisted(() => vi.fn(async ({ id }: { id: string }) => {
  if (id === 'bad') throw new Error('apply failed')
}))
vi.mock('./plugin-runtime', () => ({ getPluginRuntime: mount }))

it('启动跳过故障插件，安装时向调用者上报同一个故障', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    await startPluginObservability()
    expect(mount).toHaveBeenCalledTimes(2)
    await expect(refreshEagerPlugins('bad', { strict: true })).rejects.toThrow('apply failed')
  } finally {
    stopPluginObservability()
    warn.mockRestore()
  }
})
