/** 防回归：刷新插件清单只替换描述符对象时不能拒绝 RPC；真实版本变更仍需拒绝旧挂载。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PluginDescriptor } from '@fizz/plugin'

const mocks = vi.hoisted(() => ({ discover: vi.fn(), revision: vi.fn(), values: vi.fn(), ensure: vi.fn(), generation: vi.fn() }))
vi.mock('./state', () => ({ domain: { pluginValuesFingerprint: mocks.values } }))
vi.mock('./plugin-roots', () => ({ discoverServerPlugins: mocks.discover, serverRevision: mocks.revision,
  invalidatePluginRegistry: vi.fn(), pluginRegistryGeneration: mocks.generation, pluginDataDir: vi.fn(), withRuntimeConfig: vi.fn() }))
vi.mock('./plugin-lifecycle', () => ({ pluginMountBlocked: () => false,
  PluginLifecycle: class { ensure = mocks.ensure; get() { return undefined } } }))
vi.mock('./plugin-diagnostics', () => ({ createPluginDiagnostics: vi.fn() }))
vi.mock('./plugin-sessions-bridge', () => ({ createHostSessionsBridge: vi.fn() }))
vi.mock('./plugin-tasks', () => ({ cancelPluginTasks: vi.fn(), createPluginTasksService: vi.fn() }))
vi.mock('./plugin-turns', () => ({ createPluginTurnsService: vi.fn() }))
vi.mock('./speech/providers', () => ({ invalidateSpeechProviders: vi.fn() }))
vi.mock('./tts/providers', () => ({ invalidateTtsProviders: vi.fn() }))
vi.mock('./plugin-models', () => ({ invalidatePluginModels: vi.fn(), refreshPluginModels: vi.fn(async () => {}) }))
import { getPluginRuntime } from './plugin-runtime'

const descriptor = { id: 'test', dir: '/plugins/test', file: '/plugins/test/index.ts', enabled: true,
  manifest: { id: 'test' } } as PluginDescriptor
beforeEach(() => {
  vi.resetAllMocks()
  mocks.generation.mockReturnValue(0)
  mocks.values.mockReturnValue('settings-v1')
  mocks.revision.mockResolvedValue('source-v1')
  mocks.ensure.mockResolvedValue({ descriptor, activity: {} })
})

describe('插件运行时版本校验', () => {
  it('强制刷新或缓存过期返回等价的新描述符时允许 RPC', async () => {
    mocks.discover.mockResolvedValueOnce([descriptor]).mockResolvedValue([{ ...descriptor }])
    await expect(getPluginRuntime(descriptor)).resolves.toHaveProperty('descriptor', descriptor)
    expect(mocks.ensure).toHaveBeenCalledOnce()
  })

  it('显式失效后即使源码和启用状态恢复原样，也不挂载在途旧版本', async () => {
    mocks.discover.mockResolvedValue([descriptor])
    mocks.generation.mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(1)
    await expect(getPluginRuntime(descriptor)).rejects.toThrow('插件配置已变更')
    expect(mocks.ensure).not.toHaveBeenCalled()
  })

  it.each(['disabled', 'removed', 'source', 'settings', 'directory', 'config'])('指纹读取期间真实变化仍拒绝旧挂载（%s）', async change => {
    const latest = { ...descriptor,
      ...(change === 'directory' ? { dir: '/other', file: '/other/index.ts' } : {}),
      ...(change === 'config' ? { config: { changed: true } } : {}),
    }
    mocks.discover.mockResolvedValueOnce([descriptor]).mockResolvedValue(
      change === 'removed' ? [] : [{ ...latest, enabled: change !== 'disabled' }])
    if (change === 'source') mocks.revision.mockResolvedValueOnce('source-v1').mockResolvedValue('source-v2')
    if (change === 'settings') mocks.values.mockReturnValueOnce('settings-v1').mockReturnValue('settings-v2')
    await expect(getPluginRuntime(descriptor)).rejects.toThrow('插件配置已变更')
    expect(mocks.ensure).not.toHaveBeenCalled()
  })
})
