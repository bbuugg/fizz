/** 防回归：清单加载维持骨架屏时序，命令树需进入注册表参与搜索，并随停用撤下。 */
import { describe, expect, it, vi } from 'vitest'
import type { AgentApp } from '@fizz/agent-kit/shared/hooks/useAgentApp'
import type { PluginSurfacesResult } from '@fizz/contracts/agent-api'
import type { PluginPaletteProviderView } from '@fizz/contracts'
import { localizePaletteProvider, pluginPaletteProvider } from './palette-plugin-provider'
import { searchPaletteTree } from './palette-data'

vi.mock('@fizz/agent-kit/features/plugins/plugin-client', () => ({ retainPluginClients: vi.fn() }))

describe('插件清单初次加载', () => {
  it('接口返回的分类命令进入前端注册表，可根级搜索；停用后撤下', async () => {
    vi.resetModules()
    const store = await import('./plugin-surfaces')
    const paletteStore = await import('./plugin-palette')
    const provider: PluginPaletteProviderView = {
      id: 'tools', title: '工具箱', pluginName: '工具箱', pluginId: '/plugins/toolbox', revision: '1',
      items: [{ id: 'development', kind: 'page', title: '开发工具', children: [{
        id: 'json-formatter', kind: 'action', title: 'JSON 格式化', keywords: ['formatter'],
        action: { type: 'surface', surfaceId: 'tool', params: { tool: 'json-formatter' } },
      }] }],
    }
    let response: PluginSurfacesResult = { surfaces: [], palette: [provider] }
    const app = { api: { listPluginSurfaces: async () => response } } as unknown as AgentApp
    await store.loadPluginSurfaces(app)
    expect(paletteStore.getPluginPaletteProviders()).toEqual([provider])
    const registered = paletteStore.getPluginPaletteProviders()[0]!
    const execute = vi.fn(async () => {})
    const adapted = pluginPaletteProvider(localizePaletteProvider(registered, 'zh'), app.api, undefined, execute)
    expect(adapted.definition.title).toBe('工具箱')
    expect(adapted.load).toBeUndefined()
    const result = searchPaletteTree(adapted.definition, { providerId: 'tools', path: [], query: 'JSON formatter', limit: 30 })
    expect(result.items).toHaveLength(1)
    await adapted.execute(result.items[0]!)
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ pluginId: '/plugins/toolbox' }), expect.objectContaining({
      path: ['development', 'json-formatter'], action: { type: 'surface', surfaceId: 'tool', params: { tool: 'json-formatter' } },
    }))
    response = { surfaces: [], palette: [] }
    await store.loadPluginSurfaces(app)
    expect(paletteStore.getPluginPaletteProviders()).toEqual([])
  })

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
