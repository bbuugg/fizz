/**
 * 防回归：从「从插件库安装」弹窗点安装时，不能把插件库列表弹窗一起关掉；
 * 安装过程弹窗要叠在它上面，关闭后刷新已安装插件清单与插件库的「已安装」状态。
 */
import { describe, expect, it } from 'vitest'
import source from './PluginsPanel.tsx?raw'

describe('插件安装流程', () => {
  it('插件库和已安装列表共用更新入口，提交 update 标记并展示版本及保留说明', () => {
    expect(source).toContain('update: item.updateAvailable === true')
    expect(source).toContain('item.installed && !item.updateAvailable')
    expect(source).toContain('const renderUpdateAction')
    expect(source.match(/renderUpdateAction\(plugin.id\)/g)?.length).toBe(2)
    expect(source).toContain('renderUpdateAction(configPlugin.id)')
    expect(source).toContain("tr('确认更新')")
    expect(source).toContain("tr('更新会替换插件代码并保留设置、密钥、存储数据和启停状态；本地代码修改会被覆盖。失败或取消时恢复原版本。')")
    expect(source).toContain('void loadCatalog()')
  })

  it('本地与 Git 包在确认前判断版本，显示更新并携带确认 ID 及更新意图', () => {
    expect(source).toContain('pluginUpdateVersion(installPreview, plugins)')
    expect(source).toContain('pluginUpdateVersion(pending.preview, dataRef.current?.plugins ?? [])')
    expect(source).toContain('pluginUpdateVersion(preview, dataRef.current?.plugins ?? [])')
    expect(source).toContain('updating ? pending.preview.id : undefined, updating')
    expect(source).toContain('updating ? preview?.id : undefined, updating')
    expect(source).toContain('pending.preview\n    )')
    expect(source).toContain('pending.preview.name), pending.preview)')
    expect(source).toContain('v${installedPreviewVersion} → ')
  })

  it('启动安装任务时保留插件选择弹窗', () => {
    const start = source.indexOf('const launchInstallTask = async')
    const end = source.indexOf('const refreshAfterInstallRef')
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const launchSlice = source.slice(start, end)
    expect(launchSlice).not.toContain('setCatalogOpen(false)')
    expect(launchSlice).toContain('setInstallTask({')
  })

  it('所有安装入口都先进入二次确认，确认后才启动安装任务', () => {
    expect(source).toContain("setPendingInstall({ kind: 'catalog', item })")
    expect(source).toContain("setPendingInstall({ kind: 'git', url, preview, revision: preview.revision, previewId: preview.previewId })")
    expect(source).toContain("kind: 'directory'")
    expect(source).toMatch(/setPendingInstall\(\{\s*kind: 'zip',\s*archive/)
    const start = source.indexOf('const confirmPendingInstall')
    const end = source.indexOf('const installConfirmDialog', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const confirmSlice = source.slice(start, end)
    expect(confirmSlice).toContain('void installCatalog(pending.item)')
    expect(confirmSlice).toContain('void installDirectory(pending)')
    expect(confirmSlice).toMatch(/void installZip\(pending\.archive/)
    expect(confirmSlice).toContain("source: 'git'")
    // 安装任务只在确认回调里启动，卡片 / 表单 / 文件选择不直接触发
    expect(source.match(/void installCatalog\(/g)?.length).toBe(1)
    expect(source.match(/void installDirectory\(/g)?.length).toBe(1)
    expect(source.match(/void installZip\(/g)?.length).toBe(1)
    expect(source).toContain("tr('确认安装')")
  })

  it('Git 先检测再确认，按钮显示 loading，确认卡片与本地来源共用', () => {
    const check = source.slice(source.indexOf('const checkGitPlugin'), source.indexOf('const closeGitDialog'))
    expect(check).toContain('api.startPluginGitPreview(check.id, url)')
    expect(check).toContain("detail.task.status === 'done'")
    expect(check).not.toContain('launchInstallTask(')
    expect(source).toContain('loading={gitChecking}')
    expect(source).toContain("gitChecking ? tr('检测中…') : tr('检测插件')")
    expect(source).toContain('disabled={gitChecking}')
    expect(source).toContain("installItem?.kind === 'zip' || installItem?.kind === 'git'")
    expect(source).toContain('revision: pending.revision')
    expect(source).toContain('previewId: pending.previewId')
    expect(source).toContain('api?.discardPluginGitPreview(pendingInstall.previewId)')
    expect(source).toContain('await api.cancelBackgroundTask(check.id)')
    expect(source).toContain('role="status"')
    expect(source).toContain('role="alert"')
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

  it('安装二次确认弹窗根节点常驻，关闭时只切 open 并保留退场内容', () => {
    const start = source.indexOf('if (pendingInstall) lastPendingInstallRef.current = pendingInstall')
    const end = source.indexOf('// 列表与详情两条分支都会触发卸载', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const confirmDialogSlice = source.slice(start, end)
    expect(confirmDialogSlice).not.toMatch(/installConfirmDialog\s*=\s*pendingInstall\s*\?/)
    expect(confirmDialogSlice).toContain('open={pendingInstall !== null}')
    expect(confirmDialogSlice).toContain('pendingInstall ?? lastPendingInstallRef.current')
  })
})
