/**
 * 防回归：共享文件浏览器（文件管理 / SFTP）的列表底部必须留一截空白，
 * 长目录滚到底也有地方右键出目录级菜单（与 `FilesPanel` 文件树同一套做法）。
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const source = readFileSync(new URL('./browser-content.tsx', import.meta.url), 'utf8')
const selectionBar = readFileSync(new URL('./browser-selection-bar.tsx', import.meta.url), 'utf8')
const fileBrowser = readFileSync(new URL('./file-browser.tsx', import.meta.url), 'utf8')

describe('文件浏览器底部留白', () => {
  it('列表 / 网格外包 min-h-full 容器并带 flex-1 留白', () => {
    expect(source).toContain('<div className="flex min-h-full flex-col">')
    expect(source).toContain('data-fb-blank')
    expect(source).toContain('className="min-h-16 flex-1"')
  })
})

describe('框选不顶出横向滚动条', () => {
  it('按在原生滚动条上不起框选，框选层用 ring 描边并夹在内容盒内', () => {
    expect(source).toContain('event.clientX >= rect.left + container.clientWidth')
    expect(source).toContain('event.clientY >= rect.top + container.clientHeight')
    expect(source).toContain('ring-1 ring-primary')
    expect(source).not.toContain('border border-primary bg-primary/10')
    expect(source).toMatch(/Math\.min\(\s*container\.clientWidth/)
  })
})

describe('选择操作栏空白处右键菜单', () => {
  it('FileBrowser 把内容区同一份空白菜单挂到「已选 N 项」操作栏', () => {
    expect(selectionBar).toContain('blankMenu?: React.ReactNode')
    expect(selectionBar).toContain('<ContextMenuTrigger asChild>')
    expect(selectionBar).toContain('<ContextMenuContent className="w-56">{blankMenu}</ContextMenuContent>')
    expect(fileBrowser).toContain('blankMenu={renderBlankMenu()}')
  })
})
