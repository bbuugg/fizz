/** 防回归：插件库不自动安装（只发现用户级根）；远端只挂已安装并启用的 time-awareness。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginDescriptor } from '@fizz/plugin'

const mocks = vi.hoisted(() => ({ discover: vi.fn(), globalSettings: vi.fn(), safeMode: vi.fn(() => false) }))
vi.mock('@fizz/plugin/loader', () => ({
  discoverPlugins: mocks.discover,
  pluginsSafeMode: mocks.safeMode,
  standardPluginRoots: ({ home }: { home: string }) => [{ source: 'user', dir: `${home}/.fizz/plugins` }]
}))
vi.mock('./builtin-dirs', () => ({ resolvePluginCatalogDir: () => '/builtin/plugins' }))
vi.mock('./state', () => ({
  domain: { getGlobalPluginSettings: mocks.globalSettings },
  store: { dataDir: '/data' }
}))

import { homedir } from 'node:os'
import { join } from 'node:path'
import { discoverChatPlugins, discoverServerPlugins, invalidatePluginRegistry, serverPiExtensionDir } from './plugin-roots'

describe('对话插件发现', () => {
  beforeEach(() => {
    invalidatePluginRegistry()
    vi.clearAllMocks()
    mocks.safeMode.mockReturnValue(false)
    mocks.globalSettings.mockReturnValue({ disabled: [], hiddenActivities: [] })
  })

  it('discoverServerPlugins 只扫用户级根，不把 plugins/ 候选目录当已安装插件传入', async () => {
    mocks.discover.mockResolvedValue([{ id: 'user-tool', source: 'user', enabled: true }] as PluginDescriptor[])
    const plugins = await discoverServerPlugins()
    expect(plugins.map((p) => p.id)).toEqual(['user-tool'])
    expect(mocks.discover).toHaveBeenCalledWith(expect.objectContaining({ settings: mocks.globalSettings.mock.results[0]?.value }))
    expect(mocks.discover.mock.calls[0]?.[0]).not.toHaveProperty('builtinDir')
  })

  it.each([true, false])('远端只选择声明 supportsRemote 的已启用插件（enabled=%s），不认具体插件 id', async (enabled) => {
    mocks.discover.mockResolvedValue([
      { id: 'any-remote-safe', source: 'user', enabled, manifest: { supportsRemote: true } },
      { id: 'time-awareness', source: 'user', enabled: true, manifest: {} },
      { id: 'context-injection', source: 'user', enabled: true },
    ] as unknown as PluginDescriptor[])
    const plugins = await discoverChatPlugins({ remote: true })
    expect(plugins.map((plugin) => plugin.id)).toEqual(enabled ? ['any-remote-safe'] : [])
  })

  it('保留版本不兼容的插件以便管理，但不允许加载', async () => {
    mocks.discover.mockResolvedValue([
      { id: 'future', enabled: true, manifest: { engines: { fizz: '>=999.0.0' } } },
      { id: 'compatible', enabled: true, manifest: { engines: { fizz: '>=0.0.1 || >=1' } } }
    ])
    expect(await discoverServerPlugins()).toMatchObject([
      { id: 'future', enabled: false }, { id: 'compatible', enabled: true }
    ])
    expect((await discoverChatPlugins()).map(item => item.id)).toEqual(['compatible'])
  })

  it('合并发现并缓存快照，按需插件不参与对话，手动刷新失效', async () => {
    mocks.discover.mockResolvedValue([{ id: 'ui', enabled: true, manifest: { activationEvents: ['onRpc'] } }])
    await Promise.all([discoverServerPlugins(), discoverServerPlugins()])
    expect(await discoverChatPlugins()).toEqual([])
    expect(mocks.discover).toHaveBeenCalledTimes(1)
    await discoverServerPlugins({ refresh: true })
    expect(mocks.discover).toHaveBeenCalledTimes(2)
  })

  it('Pi 原生扩展只读宿主固定的用户级目录', () => {
    expect(serverPiExtensionDir()).toBe(join(homedir(), '.fizz', 'pi-extensions'))
  })

  it('本地会话保留所有已启用插件', async () => {
    const plugins = [{ id: 'user-tool', source: 'user', enabled: true }]
    mocks.discover.mockResolvedValue(plugins)
    expect(await discoverChatPlugins()).toEqual(plugins)
  })
  it('安全启动不加载任何插件，但仍保留可管理的发现结果', async () => {
    mocks.safeMode.mockReturnValue(true)
    mocks.discover.mockResolvedValue([{ id: 'time-awareness', source: 'user', enabled: true }])
    expect(await discoverChatPlugins()).toEqual([])
  })
})
