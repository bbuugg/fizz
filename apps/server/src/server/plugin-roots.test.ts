/** 防回归：远端会话仍加载已启用的内置时间感知，但不加载本地目录相关或用户/项目插件。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginDescriptor } from '@fizz/plugin'

const mocks = vi.hoisted(() => ({ discover: vi.fn(), settings: vi.fn(), globalSettings: vi.fn() }))
vi.mock('@fizz/plugin/loader', () => ({ discoverPlugins: mocks.discover }))
vi.mock('./builtin-dirs', () => ({ resolveBuiltinPluginsDir: () => '/builtin/plugins' }))
vi.mock('./state', () => ({ domain: {
  getPluginSettings: mocks.settings, getGlobalPluginSettings: mocks.globalSettings,
} }))

import { discoverChatPlugins } from './plugin-roots'

describe('对话插件发现', () => {
  beforeEach(() => { vi.clearAllMocks() })

  it.each([true, false])('远端只选择内置时间感知，并尊重启停设置（enabled=%s）', async (enabled) => {
    mocks.discover.mockResolvedValue([
      { id: 'time-awareness', source: 'builtin', enabled },
      { id: 'context-injection', source: 'builtin', enabled: true },
      { id: 'user-tool', source: 'user', enabled: true },
      { id: 'project-tool', source: 'workspace', enabled: true },
    ] as PluginDescriptor[])
    const plugins = await discoverChatPlugins({ workspaceId: 'remote', workspacePath: '/remote/only', remote: true })
    expect(plugins.map((plugin) => plugin.id)).toEqual(enabled ? ['time-awareness'] : [])
    expect(mocks.discover.mock.calls[0]?.[0].workspacePath).toBeUndefined()
    expect(mocks.settings).not.toHaveBeenCalled()
    expect(mocks.globalSettings).toHaveBeenCalled()
  })

  it('本地会话仍保留所有已启用插件与项目配置', async () => {
    const plugins = [{ id: 'local-tool', source: 'workspace', enabled: true }]
    mocks.discover.mockResolvedValue(plugins)
    expect(await discoverChatPlugins({ workspaceId: 'local', workspacePath: '/local' })).toEqual(plugins)
    expect(mocks.settings).toHaveBeenCalledWith('local')
  })
})
