/** 防止侧栏在清单返回前闪出空态，或后台刷新时又退回骨架屏。 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'

vi.mock('@fizz/agent-kit/features/plugins/plugin-client', () => ({ retainPluginClients: vi.fn() }))

describe('插件清单初次加载', () => {
  it.each(['empty', 'error'])('%s：首个请求结束后才撤下骨架屏', async (result) => {
    vi.resetModules()
    const store = await import('./plugin-surfaces')
    const app = { api: { listPluginSurfaces: async () => {
      if (result === 'error') throw new Error('offline')
      return { surfaces: [] }
    } } } as unknown as AgentApp
    const listener = vi.fn()
    const unsubscribe = store.subscribePluginSurfaces(listener)
    expect(store.isPluginListLoading()).toBe(true)
    const pending = store.loadPluginSurfaces(app)
    expect(store.isPluginListLoading()).toBe(true)
    await pending
    expect(listener).toHaveBeenCalled()
    expect(store.isPluginListLoading()).toBe(false)
    const refresh = store.loadPluginSurfaces(app)
    expect(store.isPluginListLoading()).toBe(false)
    await refresh
    unsubscribe()
  })
})
