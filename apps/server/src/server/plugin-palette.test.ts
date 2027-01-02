/** 防回归：启用插件的命令树必须经 HTTP 下发且不执行插件代码；搜索需声明、5s 截止并验返回作用域。 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
const f = vi.hoisted(() => ({
  plugins: [] as unknown[],
  invoke: vi.fn(),
  runtime: vi.fn(),
}))
vi.mock('./plugin-roots', () => ({ discoverServerPlugins: async () => f.plugins, withRuntimeConfig: (x: unknown) => x, clientBundleRev: async () => 'rev', surfaceKeyOf: () => 'surface' }))
// 只替换候选排序，其他纯声明处理沿用真实实现，避免新增导出后整模块 mock 静默失配。
vi.mock('@fizz/plugin/loader', async original => ({
  ...await original<typeof import('@fizz/plugin/loader')>(),
  sortPluginCandidates: (x: unknown) => x,
}))
vi.mock('@fizz/plugin', () => ({ withPluginCallContext: (_context: unknown, fn: () => unknown) => fn() }))
vi.mock('./state', () => ({ domain: { getGlobalPluginSettings: () => ({}), getLanguage: () => 'zh', getWorkspace: () => null } }))
vi.mock('./prefs', () => ({ agentPrefs: () => ({ pluginRpcTimeoutMs: 60_000 }) }))
vi.mock('./plugin-runtime', () => ({ getPluginRuntime: (...args: unknown[]) => f.runtime(...args), invalidatePluginRuntime: vi.fn(), trackPluginRpc: (_runtime: unknown, _method: unknown, fn: () => unknown) => fn() }))
vi.mock('@/lib/server/plugin-ui', async () => import('./plugin-ui'))
import { invokePluginRpc, listPluginSurfaces } from './plugin-ui'
import { GET } from '../api/plugins/surfaces/route'
import type { PluginSurfacesResult } from '@fizz/plugin'
// 静态 palette 清单的最小夹具；插件已独立分发，测试不再依赖仓库 plugins/ 下的某个插件。
const toolboxManifest = {
  client: {
    palette: [{
      id: 'tools',
      title: '工具箱',
      rpc: 'search',
      items: [{
        id: 'development', title: '开发调试', kind: 'page',
        children: [{
          id: 'json-formatter', title: 'JSON 格式化', kind: 'page',
          icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciLz4=',
          action: { type: 'surface', surfaceId: 'tool', params: { tool: 'json-formatter' } }
        }]
      }]
    }]
  }
}
const query = { providerId: 'tools', query: 'json', path: ['text'], limit: 30 }
const plugin = (enabled = true) => ({ id: '/plugins/toolbox', name: '工具箱', enabled, file: '/plugins/toolbox/index.ts', manifest: { id: 'toolbox', name: '工具箱', version: '1.0.0', client: { palette: [{ id: 'tools', title: '工具箱', rpc: 'search' }], surfaces: [] } } })
beforeEach(() => {
  f.plugins = [plugin()]
  f.invoke.mockReset().mockResolvedValue({ items: [{ id: 'json', title: 'JSON', path: ['text', 'json'], kind: 'page' }] })
  f.runtime.mockReset().mockResolvedValue({ rpc: { methods: () => ['search', 'delete'], timeoutMsOf: () => 0, invoke: (...args: unknown[]) => f.invoke(...args) } })
})
afterEach(() => vi.useRealTimers())
describe('plugin palette server', () => {
  it('HTTP 清单完整下发工具箱分类命令，不在路由层丢掉 palette', async () => {
    f.plugins = [{ ...plugin(), clientFile: '/plugins/toolbox/client.js', manifest: toolboxManifest }]
    const discovered = await listPluginSurfaces()
    const response = await GET()
    const body = await response.json() as PluginSurfacesResult
    expect(response.status).toBe(200)
    expect(body.palette).toEqual(discovered.palette)
    expect(body.palette).toEqual([expect.objectContaining({
      id: 'tools', pluginId: '/plugins/toolbox',
      items: expect.arrayContaining([expect.objectContaining({
        id: 'development', children: expect.arrayContaining([expect.objectContaining({
          id: 'json-formatter', icon: expect.stringMatching(/^data:image\/svg\+xml;base64,/),
          action: { type: 'surface', surfaceId: 'tool', params: { tool: 'json-formatter' } },
        })]),
      })]),
    })])
    expect(f.runtime).not.toHaveBeenCalled()
  })
  it('停用后 HTTP 清单也撤下模块，而不是保留失效入口', async () => {
    f.plugins = [plugin(false)]
    expect((await (await GET()).json()).palette).toEqual([])
  })
  it('只有 palette RPC 的插件无需 bundle，清单发现不激活插件', async () => {
    const result = await listPluginSurfaces()
    expect(result.palette).toEqual([expect.objectContaining({ id: 'tools', pluginId: '/plugins/toolbox', rpc: 'search', revision: expect.any(String) })])
    expect(f.runtime).not.toHaveBeenCalled()
    f.plugins = [plugin(false)]
    expect((await listPluginSurfaces()).palette).toEqual([])
  })
  it('声明变更会改变修订号，不能复用旧搜索结果', async () => {
    const first = (await listPluginSurfaces()).palette[0].revision
    const updated = plugin()
    updated.manifest.client.palette[0].rpc = 'other'
    f.plugins = [updated]
    expect((await listPluginSurfaces()).palette[0].revision).not.toBe(first)
  })
  it('拒绝未声明的方法、未知 provider 和非法请求，不激活插件', async () => {
    for (const [method, payload] of [['delete', query], ['search', { ...query, providerId: 'missing' }], ['search', { ...query, limit: 51 }]] as const) {
      expect(await invokePluginRpc({ pluginId: '/plugins/toolbox', method, payload, paletteSearch: true })).toMatchObject({ ok: false, status: 400 })
    }
    expect(f.runtime).not.toHaveBeenCalled()
  })
  it('停用后不能继续调用，越界结果也不能进入面板', async () => {
    f.plugins = [plugin(false)]
    expect(await invokePluginRpc({ pluginId: '/plugins/toolbox', method: 'search', payload: query, paletteSearch: true })).toMatchObject({ ok: false, status: 404 })
    expect(f.invoke).not.toHaveBeenCalled()
    f.plugins = [plugin()]
    f.invoke.mockResolvedValue({ items: [{ id: 'json', title: 'JSON', path: ['outside', 'json'], kind: 'page' }] })
    expect(await invokePluginRpc({ pluginId: '/plugins/toolbox', method: 'search', payload: query, paletteSearch: true })).toMatchObject({ ok: false, status: 400 })
  })
  it('搜索返回的 surface 动作不能指向未声明的面', async () => {
    f.invoke.mockResolvedValue({ items: [{ id: 'json', title: 'JSON', path: ['text', 'json'], kind: 'action', action: { type: 'surface', surfaceId: 'other-plugin' } }] })
    expect(await invokePluginRpc({ pluginId: '/plugins/toolbox', method: 'search', payload: query, paletteSearch: true })).toMatchObject({ ok: false })
  })
  it('搜索强制 5s 截止并向处理器 abort，即使插件声明不超时', async () => {
    vi.useFakeTimers()
    let signal: AbortSignal | undefined
    f.invoke.mockImplementation((_method: string, _payload: unknown, context: { signal: AbortSignal }) => { signal = context.signal; return new Promise(() => {}) })
    const pending = invokePluginRpc({ pluginId: '/plugins/toolbox', method: 'search', payload: query, paletteSearch: true })
    await vi.advanceTimersByTimeAsync(5000)
    expect(await pending).toMatchObject({ ok: false, error: expect.stringContaining('超时') })
    expect(signal?.aborted).toBe(true)
  })
  it('普通插件 RPC 不受面板的声明限制和结果协议影响', async () => {
    f.invoke.mockResolvedValue({ arbitrary: 'data' })
    expect(await invokePluginRpc({ pluginId: '/plugins/toolbox', method: 'delete', payload: {} })).toEqual({ ok: true, data: { arbitrary: 'data' } })
  })
})
