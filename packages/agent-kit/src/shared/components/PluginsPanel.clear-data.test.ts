/** 防回归：插件详情入口只能打开选择框，确认后走后台清理（不能误走卸载）；完成 / 失败后刷新设置与能力清单。 */
import { describe, expect, it } from 'vitest'
import source from './PluginsPanel.tsx?raw'
describe('插件详情清除数据接入', () => {
  it('存储与卸载分组中的入口只开确认框，绑定当前插件，弹窗常驻', () => {
    const details = source.slice(source.indexOf("<SettingsGroup title={tr('存储与卸载')}>"), source.indexOf('const openInstallDirectory'))
    expect(details).toContain("title={tr('清除数据')}")
    expect(details).toContain('onClick={() => setClearDataOpen(true)}')
    expect(details).toContain('<PluginClearDataDialog')
    expect(details).toContain('open={clearDataOpen}')
    expect(details).toContain('onConfirm={(categories, report) => clearData(configPlugin.id, categories, report)}')
  })
  it('确认走后台任务、显示日志，成功才提示；最终刷新清单，断连不取消', () => {
    const handler = source.slice(source.indexOf('const clearData = async'), source.indexOf('// 只在挂载时清空'))
    expect(handler).toContain('api.clearPluginData({ pluginId: id, taskId, categories })')
    expect(handler).toContain('api.getBackgroundTask(started.taskId)')
    expect(handler).toContain('report(logs.map(line => line.text))')
    expect(handler).toContain("if (task.status !== 'done') throw")
    expect(handler).toContain('await load()')
    expect(handler).toContain('refreshSurfaces()')
    expect(handler).not.toContain('uninstallPlugin')
    expect(handler).not.toContain('cancelBackgroundTask')
  })
  it('连接切换 / 卸载后停止本地轮询与旧响应发布，提交有同步重复保护', () => {
    expect(source).toContain('return () => { context.active = false }')
    const handler = source.slice(source.indexOf('const clearData = async'), source.indexOf('// 只在挂载时清空'))
    expect(handler).toContain('clearDataRunningRef.current = true')
    expect(handler).toContain('while (current())')
    expect(handler).toContain('if (!current()) return false')
    expect(handler).toContain('if (current()) toast.error')
  })
})
