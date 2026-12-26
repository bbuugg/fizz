/**
 * 防回归：部分接管 replacesSettings 的字段过滤与跨表单保存同步。
 *
 * 若这里退化，会出现：数组形式的 replacesSettings 把整页自动表单一起隐藏、接管某个字段后
 * 分组项数不变或留下空分组行、或者宿主自动表单改了字段后自定义面里的 Field 停留在旧值。
 */
import { describe, expect, it, vi } from 'vitest'
import {
  groupAutoPluginSettings,
  isSettingTakenOver,
  notifyPluginSettingsSaved,
  resolveSettingsReplacement,
  subscribePluginSettingsSaved
} from './plugin-settings-replace'

describe('resolveSettingsReplacement / groupAutoPluginSettings', () => {
  it('区分整页接管与按字段接管，只收集本插件 settings 面', () => {
    const surfaces = [
      { pluginId: 'p1', placement: 'settings', replacesSettings: ['a', 'b'] },
      { pluginId: 'p1', placement: 'settings', replacesSettings: ['b', 'c'] },
      { pluginId: 'p1', placement: 'tab', replacesSettings: ['d'] },
      { pluginId: 'p2', placement: 'settings', replacesSettings: ['x'] }
    ]
    const partial = resolveSettingsReplacement(surfaces, 'p1')
    expect(partial.full).toBe(false)
    expect([...partial.fieldIds].sort()).toEqual(['a', 'b', 'c'])

    const full = resolveSettingsReplacement(
      [...surfaces, { pluginId: 'p1', placement: 'settings', replacesSettings: true }],
      'p1'
    )
    expect(full.full).toBe(true)
    expect(isSettingTakenOver('untouched', full)).toBe(true)
  })

  it('部分接管只从分组里剔除接管字段，分空的分组不再出现，其它分组保留项数', () => {
    const items = [
      { id: 'interval', section: '通用' },
      { id: 'accounts', section: '账号' },
      { id: 'tokens', section: '账号' },
      { id: 'relay', section: '中转站' }
    ]
    const replacement = resolveSettingsReplacement(
      [{ pluginId: 'p1', placement: 'settings', replacesSettings: ['accounts', 'tokens', 'relay'] }],
      'p1'
    )
    // 「账号」「中转站」全被接管时不留空分组；「通用」只显示剩下的 1 项
    const sections = groupAutoPluginSettings(items, '常规设置', replacement)
    expect(sections).toHaveLength(1)
    expect(sections[0]?.[0]).toBe('通用')
    expect(sections[0]?.[1].map((item) => item.id)).toEqual(['interval'])

    const partialOnly = groupAutoPluginSettings(
      items,
      '常规设置',
      resolveSettingsReplacement([{ pluginId: 'p1', placement: 'settings', replacesSettings: ['accounts'] }], 'p1')
    )
    expect(partialOnly.map(([key, list]) => [key, list.length])).toEqual([
      ['通用', 1],
      ['账号', 1],
      ['中转站', 1]
    ])
  })
})

describe('插件设置保存通知', () => {
  it('按插件隔离通知、支持跳过来源自身，退订后不再触发', () => {
    const listenerA = vi.fn()
    const tokenA = {}
    const listenerOther = vi.fn()
    const unsubA = subscribePluginSettingsSaved('notify-p1', listenerA, tokenA)
    const unsubOther = subscribePluginSettingsSaved('notify-p2', listenerOther)

    notifyPluginSettingsSaved('notify-p1', tokenA)
    expect(listenerA).not.toHaveBeenCalled()
    expect(listenerOther).not.toHaveBeenCalled()

    notifyPluginSettingsSaved('notify-p1', {})
    expect(listenerA).toHaveBeenCalledTimes(1)
    expect(listenerOther).not.toHaveBeenCalled()

    unsubA()
    notifyPluginSettingsSaved('notify-p1')
    expect(listenerA).toHaveBeenCalledTimes(1)
    unsubOther()
  })
})
