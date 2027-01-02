/**
 * 防回归：在线插件列表手动刷新失败时只 toast，不清空已展示的旧列表；
 * 刷新走 `?refresh=1` 强制拉取，在线条目复用 Git 安装确认流程。
 */
import { describe, expect, it } from 'vitest'
import source from './PluginsPanel.tsx?raw'

describe('在线插件目录交互', () => {
  it('刷新失败只 toast 且保留旧列表，初次加载失败才进入内联错误态', () => {
    const start = source.indexOf('const loadOnlineCatalog =')
    const end = source.indexOf('useEffect(() => {\n    // 连接变化时', start)
    expect(start).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(start)
    const slice = source.slice(start, end)
    expect(slice).toContain('api.listOnlinePluginCatalog(refresh)')
    expect(slice).toContain('setOnlineItems(result.plugins)')
    expect(slice).toContain("toast.error(tr('刷新在线插件列表失败：{error}'")
    expect(slice).toContain('setOnlineError(messageOf(err))')
    expect(slice).not.toContain('setOnlineItems(null)')
  })

  it('手动刷新按钮强制刷新，在线安装复用 Git 确认与后台任务', () => {
    expect(source).toContain('onClick={() => void loadOnlineCatalog(true)}')
    expect(source).toContain('disabled={onlineLoading || onlineRefreshing}')
    expect(source).toContain('const preview: PluginGitPreview = { ...item, revision: \'\', previewId: \'\' }')
    expect(source).toContain('kind: \'git\', url: onlinePluginRepoUrl(item.id), preview')
  })
})
