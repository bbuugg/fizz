/**
 * 防回归：插件标签「设置」入口默认走 web 设置标签跳转，手机可覆盖并在卸载后恢复默认；
 * 有设置项判定支持 `ui` / `manifest.settings` 两种来源且同一 api 只拉一次清单。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const openPluginSettingsTabMock = vi.fn()
vi.mock('@fizz/agent-kit/shared/lib/tool-tabs', () => ({
  openPluginSettingsTab: (...args: unknown[]) => openPluginSettingsTabMock(...args)
}))

import {
  fetchPluginSettingsEntryMeta,
  invalidatePluginSettingsEntryMetaCache,
  openPluginSettingsPage,
  registerPluginSettingsOpener,
  resetPluginSettingsOpenerForTest
} from './plugin-settings-opener'

afterEach(() => {
  resetPluginSettingsOpenerForTest()
  openPluginSettingsTabMock.mockReset()
})

describe('plugin-settings-opener', () => {
  it('默认走 web 标签跳转；宿主注册覆盖后走宿主实现，卸载后恢复默认', () => {
    openPluginSettingsPage('meet', '视频会议')
    expect(openPluginSettingsTabMock).toHaveBeenCalledWith('meet', '视频会议')

    const custom = vi.fn()
    const off = registerPluginSettingsOpener(custom)
    openPluginSettingsPage('meet', '视频会议')
    expect(custom).toHaveBeenCalledWith({ pluginId: 'meet', title: '视频会议' })
    expect(openPluginSettingsTabMock).toHaveBeenCalledTimes(1)

    off()
    openPluginSettingsPage('other', 'Other')
    expect(openPluginSettingsTabMock).toHaveBeenLastCalledWith('other', 'Other')
  })

  it('有设置项判定读取 ui 与 manifest.settings，并按 api 缓存清单只拉一次', async () => {
    const listGlobalPlugins = vi.fn(async () => ({
      plugins: [
        { id: 'with-settings', name: 'Meet', manifest: { settings: [] } },
        { id: 'fallback-manifest', name: 'Fallback', manifest: { settings: [{ id: 'a' }] } },
        { id: 'custom', name: 'Custom', manifest: { client: { surfaces: [{ placement: 'settings' }] } } },
        { id: 'none', name: 'None', manifest: { settings: [] } }
      ],
      ui: { 'with-settings': { settings: [{ id: 'x' }] }, none: { settings: [] } }
    }))
    const api = { listGlobalPlugins } as unknown as Parameters<typeof fetchPluginSettingsEntryMeta>[0]

    const a = await fetchPluginSettingsEntryMeta(api, 'with-settings')
    const b = await fetchPluginSettingsEntryMeta(api, 'fallback-manifest')
    expect((await fetchPluginSettingsEntryMeta(api, 'custom'))?.hasSettings).toBe(true)
    const c = await fetchPluginSettingsEntryMeta(api, 'none')
    const missing = await fetchPluginSettingsEntryMeta(api, 'missing')
    expect(a?.hasSettings).toBe(true)
    expect(b?.hasSettings).toBe(true)
    expect(c?.hasSettings).toBe(false)
    expect(missing).toBeNull()
    expect(listGlobalPlugins).toHaveBeenCalledTimes(1)
    expect(await fetchPluginSettingsEntryMeta(null, 'none')).toBeNull()
  })

  it('首次读取失败不写入缓存，下次调用会重新拉取', async () => {
    const listGlobalPlugins = vi
      .fn()
      .mockRejectedValueOnce(new Error('plugin runtime not ready'))
      .mockResolvedValueOnce({
        plugins: [{ id: 'meet', name: 'Meet', manifest: { settings: [{ id: 'a' }] } }],
        ui: {}
      })
    const api = { listGlobalPlugins } as unknown as Parameters<typeof fetchPluginSettingsEntryMeta>[0]

    expect(await fetchPluginSettingsEntryMeta(api, 'meet')).toBeNull()
    const meta = await fetchPluginSettingsEntryMeta(api, 'meet')
    expect(meta?.hasSettings).toBe(true)
    expect(listGlobalPlugins).toHaveBeenCalledTimes(2)
  })

  it('显式失效后重新拉取插件清单', async () => {
    const listGlobalPlugins = vi.fn(async () => ({
      plugins: [{ id: 'meet', name: 'Meet', manifest: { settings: [{ id: 'a' }] } }],
      ui: {}
    }))
    const api = { listGlobalPlugins } as unknown as Parameters<typeof fetchPluginSettingsEntryMeta>[0]

    await fetchPluginSettingsEntryMeta(api, 'meet')
    invalidatePluginSettingsEntryMetaCache()
    await fetchPluginSettingsEntryMeta(api, 'meet')
    expect(listGlobalPlugins).toHaveBeenCalledTimes(2)
  })
})
