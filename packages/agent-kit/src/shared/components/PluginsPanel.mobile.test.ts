/**
 * 防回归：手机版（`navigation.stacked`）插件列表要像技能列表那样把搜索和列表放进同一组卡片，
 * 刷新 / 安装挂到公共顶栏右侧（刷新在左、安装在右），并移除「打开文件位置」入口；
 * 桌面非页面栈分支保持原有组内按钮与栅格卡片不变。
 */
import { describe, expect, it } from 'vitest'
import source from './PluginsPanel.tsx?raw'

describe('PluginsPanel mobile stacked layout', () => {
  it('挂刷新在左、安装在右到公共顶栏右侧，仅手机分支渲染', () => {
    const start = source.indexOf('<SettingsPageHeaderPortal side="right">')
    const end = source.indexOf('</SettingsPageHeaderPortal>', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const slice = source.slice(start, end)
    expect(source.slice(Math.max(0, start - 80), start)).toContain('{stacked && (')
    const refreshIdx = slice.indexOf("aria-label={tr('刷新')}")
    const installIdx = slice.indexOf("aria-label={tr('安装插件')}")
    expect(refreshIdx).toBeGreaterThan(-1)
    expect(installIdx).toBeGreaterThan(refreshIdx)
    expect(slice).toContain('{installMenuContent}')
  })

  it('手机端把搜索框和列表行一起放进 SettingsGroup，并收起非手机内联工具栏', () => {
    const groupStart = source.indexOf('{stacked ? (')
    const closeIdx = source.indexOf('</SettingsGroup>', groupStart)
    expect(groupStart).toBeGreaterThan(-1)
    expect(closeIdx).toBeGreaterThan(groupStart)
    const mobileSlice = source.slice(groupStart, closeIdx)
    const settingsGroupIdx = mobileSlice.indexOf('<SettingsGroup')
    const searchIdx = mobileSlice.indexOf('{searchField}')
    expect(settingsGroupIdx).toBeGreaterThan(-1)
    expect(searchIdx).toBeGreaterThan(settingsGroupIdx)
    expect(mobileSlice.slice(0, settingsGroupIdx)).not.toContain('{searchField}')
    expect(source.slice(closeIdx, closeIdx + 200)).toContain(') : (')

    const desktopSlice = source.slice(closeIdx, source.indexOf('<Dialog open={gitOpen}', closeIdx))
    expect(desktopSlice).toContain('{searchField}')
    expect(desktopSlice).toContain('grid-cols-[repeat(auto-fill')

    const inlineHeaderStart = source.indexOf('{!stacked && (', source.indexOf('SettingsPageHeaderPortal'))
    const inlineHeader = source.slice(inlineHeaderStart, groupStart)
    expect(inlineHeader).toContain('{!stacked && (')
    expect(inlineHeader).toContain('{installMenu}')
    expect(inlineHeader).toContain("tr('打开安装位置')")
  })

  it('手机端不渲染打开文件位置按钮（列表「打开安装位置」与详情「打开插件目录」）', () => {
    const detailBtn = source.indexOf("title={tr('打开插件目录')}")
    expect(detailBtn).toBeGreaterThan(-1)
    const detailGuard = source.lastIndexOf('{!stacked && (', detailBtn)
    expect(detailGuard).toBeGreaterThan(source.indexOf('title={tr(\'插件目录\')}'))

    const installLoc = source.indexOf("aria-label={tr('打开安装位置')}")
    expect(installLoc).toBeGreaterThan(-1)
    const guardStart = source.lastIndexOf('{!stacked && (', installLoc)
    const headerStart = source.indexOf('const refreshPlugins')
    expect(guardStart).toBeGreaterThan(headerStart)
  })
})
