/**
 * 防回归：`openPluginSettingsTab` 能带插件子页直达「设置 → 插件详情」，连点同一插件也递增序号；
 * 显式切去别的设置分组时清掉旧子页指令，且一次性子页指令不写进持久化数据。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getToolTab,
  openPluginSettingsTab,
  openSettingsTab,
  pruneToolTabs
} from './tool-tabs'
import { sanitizeToolTabForStorage } from './panel-persistence'

vi.mock('./panel-store', () => ({ openTab: vi.fn(), ensureTab: vi.fn() }))

afterEach(() => {
  pruneToolTabs([])
})

describe('插件设置直达标签指令', () => {
  it('写入 plugins 分组与子页参数，重复点击递增 settingsRequestSeq', () => {
    openPluginSettingsTab('meet', '视频会议')
    const key = openPluginSettingsTab('meet', '视频会议')
    const t = getToolTab(key)!
    expect(t.kind).toBe('settings')
    expect(t.settingsTab).toBe('plugins')
    expect(t.settingsSubpage).toEqual({
      id: 'plugin',
      title: '视频会议',
      params: { pluginId: 'meet' }
    })
    const seq = t.settingsRequestSeq!
    openPluginSettingsTab('meet', '视频会议')
    expect(getToolTab(key)!.settingsRequestSeq).toBe(seq + 1)
  })

  it('openSettingsTab 显式切分组清掉旧子页指令；持久化不保存 settingsSubpage', () => {
    openPluginSettingsTab('meet', '视频会议')
    openSettingsTab('models')
    const key = openSettingsTab('models')
    const t = getToolTab(key)!
    expect(t.settingsTab).toBe('models')
    expect(t.settingsSubpage).toBeUndefined()

    openPluginSettingsTab('meet', '视频会议')
    const stored = sanitizeToolTabForStorage(getToolTab(key)!)
    expect(stored?.settingsSubpage).toBeUndefined()
    expect(stored?.settingsTab).toBe('plugins')
  })
})
