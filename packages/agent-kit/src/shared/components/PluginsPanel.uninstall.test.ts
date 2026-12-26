/**
 * 防回归：插件详情分支提前 return 了自己的 `<section>`，没挂 ConfirmDeleteDialog，
 * 在详情页点「卸载插件」只写了 pendingUninstall、确认弹窗永远渲染不出来（没有任何提示）。
 * 本仓没有 jsdom，用静态源码约束确保详情与列表两条分支都渲染同一个确认弹窗。
 */
import { describe, expect, it } from 'vitest'
import source from './PluginsPanel.tsx?raw'

describe('插件卸载确认弹窗', () => {
  it('详情分支与列表分支都挂载卸载确认弹窗', () => {
    const detailStart = source.indexOf('if (configPlugin) {')
    const detailEnd = source.indexOf('const openInstallDirectory')
    expect(detailStart).toBeGreaterThan(-1)
    expect(detailEnd).toBeGreaterThan(detailStart)

    const detailBranch = source.slice(detailStart, detailEnd)
    expect(detailBranch).toContain('setPendingUninstall(configPlugin.id)')
    expect(detailBranch).toContain('{uninstallConfirmDialog}')
    expect(detailBranch).toContain("tr('正在卸载…')")
    expect(detailBranch).toContain('animate-spin')

    const listBranch = source.slice(detailEnd)
    expect(listBranch).toContain('{uninstallConfirmDialog}')
    expect(listBranch).toContain('uninstallingIds.includes(plugin.id)')
    expect(listBranch).toContain('animate-spin')
  })
})
