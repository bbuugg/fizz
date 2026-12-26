/**
 * 防回归：diff 刷新不能读源码；提交快照不可刷新；SSH 文件不能交给本机管理器，下载须保留。
 * 只测工具栏的纯决策，不引入 DOM 环境。
 */
import { describe, expect, it } from 'vitest'
import { documentReloadTarget, fileTransferActions, fileTextActionVisibility } from './file-document-actions'

describe('文件标签工具栏动作', () => {
  it('普通文本预览只有行号与折行，保存只在编辑态出现', () => {
    expect(fileTextActionVisibility(null, 'preview', true)).toEqual({ textControls: true, save: false })
    expect(fileTextActionVisibility(null, 'edit', true)).toEqual({ textControls: true, save: true })
  })

  it.each(['markdown', 'html', 'svg'] as const)('%s 渲染态没有源码操作，编辑态才显示', (kind) => {
    expect(fileTextActionVisibility(kind, 'preview', true)).toEqual({ textControls: false, save: false })
    expect(fileTextActionVisibility(kind, 'edit', true)).toEqual({ textControls: true, save: true })
  })

  it.each(['image', 'video', 'audio', 'binary'] as const)('%s 不误显示文本操作，空标签也不显示', (kind) => {
    expect(fileTextActionVisibility(kind, 'edit', true)).toEqual({ textControls: false, save: false })
    expect(fileTextActionVisibility(kind, 'preview', true)).toEqual({ textControls: false, save: false })
    expect(fileTextActionVisibility(undefined, 'preview', false)).toEqual({ textControls: false, save: false })
  })

  it('只读来源没有保存入口', () => {
    expect(fileTextActionVisibility(null, 'edit', false)).toEqual({ textControls: true, save: false })
  })
  it('普通文件重读文件，工作区 diff 重拉 diff，历史快照不刷新', () => {
    expect(documentReloadTarget(undefined)).toBe('file')
    expect(documentReloadTarget({})).toBe('diff')
    expect(documentReloadTarget({ commit: { hash: 'abc' } })).toBeNull()
  })

  it('本机桌面优先定位，SSH 工作区始终提供下载', () => {
    const available = { reveal: true, download: true, hostReveal: true }
    expect(fileTransferActions(available, false)).toEqual({ reveal: true, download: false })
    expect(fileTransferActions(available, true)).toEqual({ reveal: false, download: true })
  })

  it('浏览器或容器来源没有定位能力时提供下载', () => {
    expect(fileTransferActions({ reveal: true, download: true, hostReveal: false }, false))
      .toEqual({ reveal: false, download: true })
    expect(fileTransferActions({ reveal: false, download: true, hostReveal: true }, false))
      .toEqual({ reveal: false, download: true })
  })
})
