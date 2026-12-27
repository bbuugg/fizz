/** 防止用户确认“包含忽略项”后中间适配丢参数，以及菜单/多选下载绕过隐藏内容提醒。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('目录压缩下载确认链路', () => {
  it('文件树取消不下载，两种打包模式显式传递到下载适配', () => {
    const panel = read('./FilesPanel.tsx')
    expect(panel).toContain("const mode = await choose({")
    expect(panel).toContain("if (mode === 'cancel') return")
    expect(panel).toContain("fsSource.downloadDir(path, fileName, mode === 'all')")
    expect(read('./files-source.ts')).toContain('download(path, fileName, true, includeIgnored)')
    expect(read('./files-source.ts')).toContain('downloadWorkspaceFile(workspaceId, path, fileName, isDir, includeIgnored, options)')
    expect(read('../../shared/lib/stores/slices/server-lists.ts')).toContain('api.downloadWorkspaceFile(workspaceId, path, fileName, isDir, includeIgnored, options)')
    expect(read('../../../../agent-client/src/api.ts')).toContain("${includeIgnored ? '&includeIgnored=1' : ''}")
  })
  it('文件管理器右键与多选目录均经确认，压缩表单也明确包含隐藏内容', () => {
    const browser = read('../file-browser/file-browser.tsx')
    expect(browser).toContain('requestDownload(entriesOf(targets))')
    expect(browser).toContain('requestDownload(selectedEntries)')
    expect(browser).toContain('items.some((item) => item.isDir)')
    expect(browser).toContain('if (!accepted) return')
    // 安全接线检查：包含隐藏文件的确认提示属于压缩弹窗，拆分后仍必须保留。
    expect(read('../file-browser/archive-dialogs.tsx')).toContain('压缩会包含所选目录中的隐藏文件')
  })
})
