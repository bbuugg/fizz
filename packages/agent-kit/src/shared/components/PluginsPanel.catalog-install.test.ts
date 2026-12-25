/**
 * 防回归：从「从插件库安装」弹窗点安装时，不能把插件库列表弹窗一起关掉；
 * 安装过程弹窗要叠在它上面，关闭后刷新已安装插件清单与插件库的「已安装」状态。
 */
import { describe, expect, it } from 'vitest'
import source from './PluginsPanel.tsx?raw'

describe('插件安装流程', () => {
  it('启动安装任务时保留插件选择弹窗', () => {
    const start = source.indexOf('const launchInstallTask = async')
    const end = source.indexOf('const refreshAfterInstallRef')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const launchSlice = source.slice(start, end)
    expect(launchSlice).not.toContain('setCatalogOpen(false)')
    expect(launchSlice).toContain('setInstallTask({')
  })

  it('安装过程弹窗嵌在插件选择弹窗内，关闭时同步安装状态到列表', () => {
    const start = source.indexOf('const closeInstallTaskDialog')
    const end = source.indexOf('const installTaskDialog =', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const closeSlice = source.slice(start, end)
    expect(closeSlice).toContain('void load()')
    expect(closeSlice).toContain('refreshAfterInstallRef.current()')

    expect(source).toContain('{catalogOpen ? installTaskDialog : null}')
    expect(source).toContain('{catalogOpen ? null : installTaskDialog}')
  })
})
