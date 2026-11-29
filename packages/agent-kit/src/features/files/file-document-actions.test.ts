/**
 * 防回归：diff 刷新不能读源码；提交快照不可刷新；SSH 文件不能交给本机管理器，下载须保留。
 * 只测工具栏的纯决策，不引入 DOM 环境。
 */
import { describe, expect, it } from 'vitest'
import { documentReloadTarget, fileTransferActions } from './file-document-actions'

describe('文件标签工具栏动作', () => {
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
