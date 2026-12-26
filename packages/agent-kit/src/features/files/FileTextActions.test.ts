/** 按类型/模式显示工具但位置仍在切换左侧，预览区不重复显示列表已有的下载。 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8')

describe('文件预览 / 编辑工具位置', () => {
  it('两处文件面板的公共动作在模式切换左侧，并传入文件类型和模式', () => {
    for (const file of ['./FilesPanel.tsx', './FileDocumentTab.tsx']) {
      const text = source(file)
      const actions = text.indexOf('<FileTextActions')
      expect(actions).toBeGreaterThan(0)
      expect(text.indexOf('{viewModeToggle}', actions)).toBeGreaterThan(actions)
      expect(text).not.toMatch(/editable && (?:activeTab\.)?viewMode === 'edit'/)
      expect(text).toMatch(/<FileTextActions\s+kind=/)
      expect(text).toMatch(/viewMode=\{/)
    }
  })

  it('工具组件按能力显示，而不是预览态常驻所有按钮', () => {
    const text = source('./FileTextActions.tsx')
    expect(text).toContain('fileTextActionVisibility(kind, viewMode, editable)')
    expect(text).toContain('{textControls && (')
    expect(text).toContain('{save && (')
  })

  it('文件预览区移除下载，列表仍可下载文件与目录', () => {
    const panel = source('./FilesPanel.tsx')
    const content = panel.slice(panel.indexOf('{/* 右：标签条'))
    expect(content).not.toContain('<Download')
    expect(source('./FileDocumentTab.tsx')).not.toContain('<Download')
    expect(source('../file-manager/FilePreviewDialog.tsx')).not.toContain('<Download')
    expect(panel).toContain('void handleDownload(entry.path, entry.name)')
    expect(panel).toContain('void handleDownloadDir(entry.path, entry.name)')
  })

  it('编辑弹窗将 Monaco 工具输出到外部宿主，所有操作都在切换左侧', () => {
    const text = source('../file-manager/FileEditorDialog.tsx')
    expect(text).toContain('monacoHeaderHost={monacoHeaderHost}')
    expect(text.indexOf('<FileTextActions')).toBeLessThan(text.indexOf('<SegmentedToggle'))
    expect(text).toContain('ref={setMonacoHeaderHost}')
    expect(text).not.toContain("showMonacoHeader={viewMode === 'edit'}")
    expect(source('./MonacoEditor.tsx')).toContain('createPortal(header, headerHost)')
  })
})
