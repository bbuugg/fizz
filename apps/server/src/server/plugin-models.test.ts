/** 防回归：插件刷新模型快照后必须通知前端；刷新途中失效必须按新指纹再跑一轮。 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const f = vi.hoisted(() => ({
  discover: vi.fn(),
  fingerprint: vi.fn(),
  getRuntime: vi.fn(),
  setExternalModels: vi.fn(),
  markDirty: vi.fn(),
  warn: vi.fn()
}))

vi.mock('./plugin-roots', () => ({
  activates: () => true,
  discoverServerPlugins: f.discover,
  pluginFingerprint: f.fingerprint
}))
vi.mock('./state', () => ({
  domain: { setExternalModels: f.setExternalModels },
  markDirty: f.markDirty
}))
vi.mock('@fizz/workspace', () => ({ appLog: { warn: f.warn } }))
vi.mock('./plugin-runtime', () => ({ getPluginRuntime: f.getRuntime }))

import { invalidatePluginModels, refreshPluginModels } from './plugin-models'

const descriptor = { id: 'p1', name: 'Plugin', enabled: true, manifest: {} } as any
const runtimeWith = (id: string) => ({
  models: {
    list: () => [{ id, name: id, kind: 'openai-compatible', models: [{ id: 'm' }] }]
  }
})

beforeEach(() => {
  vi.resetAllMocks()
  invalidatePluginModels()
  f.discover.mockResolvedValue([descriptor])
})

describe('refreshPluginModels', () => {
  it('重建外部模型后标脏 models / health，让前端立即收到新快照', async () => {
    f.fingerprint.mockResolvedValue('fp-1')
    f.getRuntime.mockResolvedValue(runtimeWith('gw'))
    await refreshPluginModels()
    expect(f.setExternalModels).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'plugin:p1:gw', pluginId: 'p1', sourceName: 'Plugin' })
    ])
    expect(f.markDirty).toHaveBeenCalledWith(['models', 'health'])
  })

  it('刷新途中被失效时按新指纹重跑，不把旧清单当作最终结果', async () => {
    let started!: () => void
    const firstStarted = new Promise<void>(resolve => { started = resolve })
    let finishFirst!: (value: unknown) => void
    f.fingerprint.mockResolvedValueOnce('fp-1').mockResolvedValue('fp-2')
    f.getRuntime
      .mockImplementationOnce(() => {
        started()
        return new Promise(resolve => { finishFirst = resolve })
      })
      .mockResolvedValueOnce(runtimeWith('gw-2'))

    const task = refreshPluginModels()
    await firstStarted
    invalidatePluginModels()
    finishFirst(runtimeWith('gw-1'))
    await task

    expect(f.fingerprint).toHaveBeenCalledTimes(2)
    expect(f.getRuntime).toHaveBeenCalledTimes(2)
    expect(f.setExternalModels).toHaveBeenLastCalledWith([
      expect.objectContaining({ id: 'plugin:p1:gw-2' })
    ])
  })
})
