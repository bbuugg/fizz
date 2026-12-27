/** 防回归：插件面板操作按「标签 + 视图栈条目」分别登记，清理不误删别的页面，卸载自动清掉。 */
import { describe, expect, it, beforeEach } from 'vitest'
import {
  clearPluginPanelActions,
  getPluginPanelActions,
  pluginPanelActionsKey,
  resetPluginPanelActions,
  setPluginPanelActions
} from './plugin-panel-actions'

describe('plugin-panel-actions', () => {
  beforeEach(() => resetPluginPanelActions())

  it('按标签与视图栈条目隔离', () => {
    const desktop = pluginPanelActionsKey('tab:1')
    const root = pluginPanelActionsKey('tab:1', 1)
    const top = pluginPanelActionsKey('tab:1', 2)
    const rootItems = [{ id: 'a', label: 'A' }]
    const topItems = [{ id: 'b', label: 'B' }]
    setPluginPanelActions(root, rootItems)
    setPluginPanelActions(top, topItems)

    expect(getPluginPanelActions(desktop)).toEqual([])
    expect(getPluginPanelActions(root)).toBe(rootItems)
    expect(getPluginPanelActions(top)).toBe(topItems)
  })

  it('只在登记引用一致时清理，空数组等同于清除', () => {
    const key = pluginPanelActionsKey('tab:2')
    const first = [{ id: 'a', label: 'A' }]
    const second = [{ id: 'b', label: 'B' }]
    setPluginPanelActions(key, first)
    setPluginPanelActions(key, second)
    clearPluginPanelActions(key, first)
    expect(getPluginPanelActions(key)).toBe(second)
    clearPluginPanelActions(key, second)
    expect(getPluginPanelActions(key)).toEqual([])
    setPluginPanelActions(key, second)
    setPluginPanelActions(key, [])
    expect(getPluginPanelActions(key)).toEqual([])
  })
})
